import { tryGetContext } from 'hono/context-storage';
import SECURE_ENVIRONMENT_NAMES from '../data/secureEnvironmentNames.json' with { type: 'json' };
import { getEditorRuntime } from './editorRuntime.service.ts';
import { parseStoredEnvs } from './env.service.ts';
import {
    getActionRedactions,
    isSensitiveKey,
    type ActionRedaction,
    type RedactionOptions,
} from './workflowDiagnostics/logRedaction.ts';

const ENVIRONMENTS = ['editor', 'staging', 'production'] as const;
const actionRulesCache = new WeakMap<object, Record<string, ActionRedaction>>();
const eventSecretsCache = new WeakMap<object, string[]>();
// Trigger events are small ({ email, otp, type }, { user, session }): a few levels and nodes are enough.
const EVENT_SECRET_LIMITS = Object.freeze({ maxDepth: 4, maxNodes: 200 });

/**
 * Values of the project's secure environment variables, in every environment. The editor server reads them from its
 * editor runtime (`/runtime-config` sends the secure names, WW-6128). A published server, which has none, reads the
 * names packaged at publish (`secureEnvironmentNames.json`) and the values of its env files, read once: they only
 * change with a new package (WW-7350). Empty when neither knows the names (a package from an older publish).
 */
export function getSecureEnvValues(): string[] {
    const runtime = getEditorRuntime();
    if (!runtime) return (packagedSecureEnvValues ??= getPackagedSecureEnvValues());
    const names = runtime.secureEnvVariables;
    if (!Array.isArray(names) || !names.length) return [];
    return secureValues(
        names,
        ENVIRONMENTS.map(env => runtime.envVariables[env])
    );
}

let packagedSecureEnvValues: string[] | undefined;

function getPackagedSecureEnvValues(): string[] {
    const names: unknown = SECURE_ENVIRONMENT_NAMES;
    if (!Array.isArray(names) || !names.length) return [];
    const stored = parseStoredEnvs();
    return [...new Set(secureValues(names, [process.env, ...ENVIRONMENTS.map(env => stored[env])]))];
}

function secureValues(names: unknown[], environments: (Record<string, string | undefined> | undefined)[]): string[] {
    const values: string[] = [];
    for (const environment of environments) {
        if (!environment) continue;
        for (const name of names) {
            if (typeof name !== 'string') continue;
            const value = Object.hasOwn(environment, name) ? environment[name] : undefined;
            if (typeof value === 'string' && value) values.push(value);
        }
    }
    return values;
}

/**
 * Values under secret keys of the trigger event (the OTP and token of WeWeb Auth `request-otp`,
 * `request-password-reset`…, session tokens of `auth-refresh`). Actions copy them into other text, such as the
 * body of a send-email action, where no key name points at them: they are masked there by value.
 */
export function getEventSecretValues(event: unknown): string[] {
    if (!event || typeof event !== 'object') return [];
    const cached = eventSecretsCache.get(event);
    if (cached) return cached;
    const values: string[] = [];
    let nodes = 0;
    const visit = (current: unknown, depth: number) => {
        if (!current || typeof current !== 'object' || depth > EVENT_SECRET_LIMITS.maxDepth) return;
        let keys: string[];
        try {
            keys = Object.keys(current);
        } catch {
            return;
        }
        for (const key of keys) {
            if (++nodes > EVENT_SECRET_LIMITS.maxNodes) return;
            let child: unknown;
            try {
                child = (current as Record<string, unknown>)[key];
            } catch {
                continue;
            }
            if (isSensitiveKey(key) && (typeof child === 'string' || typeof child === 'number')) values.push(String(child));
            else visit(child, depth + 1);
        }
    };
    visit(event, 0);
    eventSecretsCache.set(event, values);
    return values;
}

/**
 * What to mask in a workflow's logs and debug results: secure env values, the secret values of the trigger event,
 * plus rules from its action types.
 */
export function getWorkflowLogRedaction(workflow?: { actions?: unknown } | null, event?: unknown): RedactionOptions {
    const actions = workflow?.actions;
    let rules: Record<string, ActionRedaction> = {};
    if (actions && typeof actions === 'object') {
        rules = actionRulesCache.get(actions) ?? getActionRedactions(actions);
        actionRulesCache.set(actions, rules);
    }
    const secretValues = [...getSecureEnvValues(), ...getEventSecretValues(event)];
    // A workflow can copy the app token into arbitrary action inputs or results.
    // Include it only for this request, outside the cached action and event rules.
    const accessToken = tryGetContext<{ Variables: { canvasAccessToken?: string } }>()?.get('canvasAccessToken');
    if (accessToken) secretValues.push(accessToken);
    return { secretValues, actions: rules };
}
