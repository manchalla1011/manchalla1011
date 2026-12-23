import { isFormulaBinding } from './tmp/formulas/utils.js';
import { integrationRuntimeScope } from '../integrations/scope.ts';
import type { IntegrationRuntime } from '../integrations/runtime.ts';
import { integrationRuntime } from '../integrations/catalog.ts';

type ResolvedConnection = { name?: string | null; integration: string; config: ConnectionConfig };
type ConnectionsContext = {
    [integrationRuntimeScope]?: IntegrationRuntime;
    connections?: Record<string, ResolvedConnection>;
    [key: string]: unknown;
};
type IntegrationBindingSource = {
    id: string;
    name?: string | null;
    integration: string;
    getInstance: () => unknown;
};

const CLIENT_FACTORIES = new WeakMap<IntegrationRuntime, Map<string, (connection: ConnectionConfig) => unknown>>();

function getBindingScope(context: ConnectionsContext) {
    const runtime = context?.[integrationRuntimeScope] || integrationRuntime;
    let factories = CLIENT_FACTORIES.get(runtime);
    if (!factories) {
        factories = new Map();
        CLIENT_FACTORIES.set(runtime, factories);
    }
    return { runtime, factories };
}

/** Await code loading before entering the synchronous formula evaluator. No clients or credentials are cached here. */
export async function prepareIntegrationBindings(context: ConnectionsContext) {
    const { runtime, factories } = getBindingScope(context);
    const integrations = new Set(Object.values(context?.connections || {}).map(connection => connection?.integration));
    await Promise.all(
        [...integrations]
            .filter(id => runtime.hasBinding(id))
            .map(async id => {
                factories.set(id, await runtime.resolveBinding(id));
            })
    );
}

/** Plain configurations do not need the formula SDKs even when their connections exist. */
export async function prepareFormulaBindings(value: unknown, context: ConnectionsContext) {
    const seen = new WeakSet<object>();
    function containsFormula(current: unknown): boolean {
        if (!current || typeof current !== 'object' || seen.has(current)) return false;
        seen.add(current);
        // Native row mappings persist `type` and normalize it to `__wwtype` at evaluation.
        const mapping = current as { type?: unknown; code?: unknown };
        return (
            isFormulaBinding(current) ||
            ((mapping.type === 'f' || mapping.type === 'js') && typeof mapping.code === 'string') ||
            Object.values(current).some(containsFormula)
        );
    }
    if (containsFormula(value)) await prepareIntegrationBindings(context);
}

function defineLazyInstance(target: Record<string, unknown>, key: string, getInstance: () => unknown) {
    Object.defineProperty(target, key, { get: getInstance, enumerable: true, configurable: true });
}

export function buildIntegrationBindings(context: ConnectionsContext) {
    const { runtime, factories } = getBindingScope(context);
    const bindings: Record<string, unknown> = {};
    const connections = context?.connections || {};
    const sources: IntegrationBindingSource[] = [];

    for (const connectionId in connections) {
        const connection = connections[connectionId];
        if (!runtime.hasBinding(connection?.integration)) continue;

        let instance: unknown;
        const getInstance = () => {
            const factory = factories.get(connection.integration);
            if (!factory) throw new Error(`Formula client "${connection.integration}" was not prepared`);
            if (!instance) instance = factory(connection.config);
            return instance;
        };

        sources.push({
            id: connectionId,
            name: connection.name,
            integration: connection.integration,
            getInstance,
        });
    }

    const connectionIds = new Set(sources.map(source => source.id));
    // Persisted formula namespaces stay reserved even when the publisher excludes their SDKs.
    const reservedAliases = new Set([
        'supabase',
        'xano',
        ...runtime.definitions.filter(definition => definition.binding).map(definition => definition.id),
    ]);
    const nameCounts = new Map<string, number>();
    const byIntegration = new Map<string, IntegrationBindingSource[]>();

    for (const source of sources) {
        defineLazyInstance(bindings, source.id, source.getInstance);

        if (source.name) {
            nameCounts.set(source.name, (nameCounts.get(source.name) || 0) + 1);
        }

        const integrationSources = byIntegration.get(source.integration) || [];
        integrationSources.push(source);
        byIntegration.set(source.integration, integrationSources);
    }

    for (const source of sources) {
        if (!source.name) continue;
        if (nameCounts.get(source.name) !== 1) continue;
        if (connectionIds.has(source.name) || reservedAliases.has(source.name)) continue;
        defineLazyInstance(bindings, source.name, source.getInstance);
    }

    for (const [integration, integrationSources] of byIntegration) {
        if (integrationSources.length !== 1 || connectionIds.has(integration)) continue;
        defineLazyInstance(bindings, integration, integrationSources[0].getInstance);
    }

    return bindings;
}
