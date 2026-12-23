import { MissingIntegrationHookError } from '../core/errors.core.js';
import { integrationRuntimeScope } from './scope.ts';
import type { IntegrationDefinition, Loader, HookHandler, ApprovalUpdate, ChatAppAnswer } from './definition.ts';

/** Code is shared by the process; invocation context and resolved credentials never enter this cache. */
export function createIntegrationRuntime(definitions: readonly IntegrationDefinition[]) {
    definitions = Object.freeze([...definitions]);
    const byId = new Map<string, IntegrationDefinition>();
    const actions = new Map<string, Loader<ActionHandler>>();
    const tables = new Map<string, Loader<TableViewHandler>>();
    const drivers = new Map<string, NonNullable<IntegrationDefinition['storageDrivers']>[string]>();
    const chatAppAnswers = new Map<string, Loader<ChatAppAnswer>>();
    const approvalUpdates = new Map<string, Loader<ApprovalUpdate>>();
    const hooks = new Map<string, Array<Loader<HookHandler>>>();
    const loaded = new Map<Function, Promise<unknown>>();

    function add<T>(target: Map<string, Loader<T>>, entries?: Record<string, Loader<T>>) {
        for (const [id, load] of Object.entries(entries || {})) {
            if (target.has(id)) throw new Error(`Duplicate integration capability: ${id}`);
            target.set(id, load);
        }
    }
    for (const definition of definitions) {
        if (byId.has(definition.id)) throw new Error(`Duplicate integration: ${definition.id}`);
        byId.set(definition.id, definition);
        add(actions, definition.actions);
        add(tables, definition.tableViews);
        add(drivers, definition.storageDrivers);
        add(approvalUpdates, definition.approvalUpdates);
        add(chatAppAnswers, definition.chatAppAnswers);
        for (const [id, load] of Object.entries(definition.hooks || {})) {
            const subscribers = hooks.get(id) || [];
            subscribers.push(load);
            hooks.set(id, subscribers);
        }
    }

    async function load<T>(loader: Loader<T>): Promise<T> {
        let pending = loaded.get(loader);
        if (!pending) {
            pending = Promise.resolve()
                .then(loader)
                .then(value => {
                    if (typeof value !== 'function')
                        throw new Error('Integration capability does not export a handler');
                    return value;
                });
            loaded.set(loader, pending);
            pending.catch(() => {
                if (loaded.get(loader) === pending) loaded.delete(loader);
            });
        }
        return pending as Promise<T>;
    }
    async function resolve<T>(entries: Map<string, Loader<T>>, id: string): Promise<T> {
        const loader = entries.get(id);
        if (!loader) throw new Error(`Integration capability "${id}" is not available in this server`);
        return load(loader);
    }

    const runtime = {
        definitions,
        load,
        describe: () =>
            definitions.map(definition => ({
                id: definition.id,
                actions: Object.keys(definition.actions || {}),
                hooks: Object.keys(definition.hooks || {}),
                tableViews: Object.keys(definition.tableViews || {}),
                storageDrivers: Object.keys(definition.storageDrivers || {}),
                binding: !!definition.binding,
            })),
        hasAction: (id: string) => actions.has(id),
        resolveAction: (id: string) => resolve(actions, id),
        resolveTableView: (id: string) => resolve(tables, id),
        resolveStorageDriver: (id: string) => resolve(drivers, id),
        hasBinding: (id: string) => !!byId.get(id)?.binding,
        async resolveAuth(id: string) {
            const loader = byId.get(id)?.auth;
            if (!loader) return null;
            const getAuth = await load(loader);
            return getAuth();
        },
        hasChatAppAnswer: (kind: string) => chatAppAnswers.has(kind),
        resolveChatAppAnswer: (kind: string) => resolve(chatAppAnswers, kind),
        async resolveApprovalUpdate(kind: string) {
            const loader = approvalUpdates.get(kind);
            return loader && load(loader);
        },
        async resolveBinding(id: string) {
            const loader = byId.get(id)?.binding;
            if (!loader) throw new Error(`Integration "${id}" has no formula client`);
            return load(loader);
        },
        async callHook(type: string, context: any, event: unknown) {
            const separator = type.indexOf('/');
            const selected =
                separator < 0
                    ? [...hooks].filter(([id]) => id.startsWith(type + '/')).flatMap(([, handlers]) => handlers)
                    : hooks.get(type) || [];
            if (!selected.length && separator >= 0 && /^(auth-refresh|auth-mock)\//.test(type)) {
                throw new MissingIntegrationHookError(type);
            }
            const handlers = await Promise.all(selected.map(loader => load(loader)));
            await Promise.all(handlers.map(handler => handler(context, event)));
        },
        open(context: ActionContext) {
            Object.defineProperty(context, integrationRuntimeScope, {
                value: runtime,
                enumerable: true,
                configurable: true,
                writable: true,
            });
            return {
                actions: {
                    async execute(id: string, action: ActionParams, helpers?: any) {
                        const handler = await runtime.resolveAction(id);
                        return handler(action, context, helpers);
                    },
                },
            };
        },
    };
    return runtime;
}

export type IntegrationRuntime = ReturnType<typeof createIntegrationRuntime>;
