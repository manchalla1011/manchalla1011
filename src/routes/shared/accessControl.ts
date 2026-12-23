import { prepareFormulaBindings } from '../../services/integrationInstances.service.ts';
import { HTTPException } from 'hono/http-exception';
import workflowCore from '../../core/workflow.core.js';
import type { Context } from 'hono';
import { getValue } from '../../services/tmp/utils/input.js';
import { canCallTarget, projectKeyInAuthorization, readBearerProjectKey, readProjectKey, verifyProjectKey, type ProjectKeyAuth } from '../../core/projectKeys.core.ts';

type SecurityConfig = {
    accessRule?: string;
    accessRoles?: string[];
    accessRolesCondition?: string;
    accessMiddlewares?: Array<{ workflowId?: string; parameters?: unknown }>;
};

type AuthContext = {
    user?: { roles?: string[] } | null;
    isAuthenticated?: boolean;
    key?: { name: string } | null;
};

type AccessOptions = {
    skip?: boolean;
    detailedErrors?: boolean;
    // `endpoint:<id>` or `view:<id>`: what a Restricted key must list.
    target?: string;
};

type MiddlewareExecutionContext = Record<string, unknown> & {
    workflowResponse?: WorkflowResponse | null;
};

type WorkflowResponse = {
    metadata: Record<string, unknown>;
    httpResponse?: Response;
};

type AccessMiddlewareTermination = {
    actionResult: unknown;
    httpResponse?: Response;
};

type ParameterDefinition = {
    key?: string;
    name?: string;
    value?: unknown;
    type: 'text' | 'number' | 'boolean' | 'number|string' | 'object';
};

function throwUnauthenticated(detailedErrors: boolean): never {
    if (detailedErrors) {
        throw new HTTPException(401, { message: 'Unauthenticated access', cause: 'User is not authenticated' });
    }
    throw new HTTPException(401);
}

function throwUnauthorized(detailedErrors: boolean, cause = 'Invalid roles') {
    if (detailedErrors) {
        throw new HTTPException(403, { message: 'Unauthorized access', cause });
    }
    throw new HTTPException(403);
}

const userAuth = (c: Context) => ({ user: c.get('user'), session: c.get('session'), isAuthenticated: !!c.get('user') });
// A workflow sees the key that calls it by its name only: its access stays here, for assertAccessRules.
const keyAccess = new WeakMap<object, ProjectKeyAuth>();

export function exposedKey(key: ProjectKeyAuth | null) {
    if (!key) return null;
    const exposed = { name: key.name };
    keyAccess.set(exposed, key);
    return exposed;
}

const keyAuth = (key: ProjectKeyAuth | null) => ({ user: null, session: null, isAuthenticated: false, key: exposedKey(key) });

/**
 * Who calls: a project key for a Project key endpoint or view, never the session; the session otherwise, never a key.
 * An invalid key is a 401 at once.
 */
export async function getRequestAuth(
    c: Context,
    security: SecurityConfig | undefined,
    { headers }: { headers?: Headers | null } = {}
) {
    if (security?.accessRule !== 'projectKey') {
        // Already set: a gate let the request through for its key, toward what turns out not to be a Project key
        // endpoint or view (another route matching the same path)
        if (c.get('projectKey')) throw new HTTPException(401, { message: 'Unauthenticated access', cause: 'Only Project key endpoints accept a key' });
        return userAuth(c);
    }
    if (c.get('projectKey')) return keyAuth(c.get('projectKey'));
    const rawKey = readProjectKey(c, headers);
    if (!rawKey && readBearerProjectKey(c, headers)) projectKeyInAuthorization();
    const key = rawKey ? await verifyProjectKey(rawKey) : null;
    // Read again by the logs, which name the key.
    c.set('projectKey', key);
    return keyAuth(key);
}

export function assertAccessRules(
    security: SecurityConfig | undefined,
    auth: AuthContext | undefined,
    options: AccessOptions = {}
) {
    if (security?.accessRule === 'projectKey') {
        const key = auth?.key && keyAccess.get(auth.key);
        if (!key) throwUnauthenticated(!!options.detailedErrors);
        if (!canCallTarget(key, options.target)) {
            throw new HTTPException(403, { message: 'This project key cannot call this endpoint or view' });
        }
        return;
    }
    if (security?.accessRule !== 'authenticated') return;
    if (!auth?.isAuthenticated) {
        throwUnauthenticated(!!options.detailedErrors);
    }

    if (!security?.accessRoles?.length) return;
    const condition = security.accessRolesCondition === 'AND' ? 'every' : 'some';
    const hasAccess = security.accessRoles[condition](role => auth?.user?.roles?.includes(role));
    if (hasAccess) return;
    throwUnauthorized(!!options.detailedErrors);
}

export async function executeAccessMiddlewares(
    security: SecurityConfig | undefined,
    workflows: Array<{ id?: string }> | undefined,
    context: Record<string, unknown>,
    socketId: string | null = null
) {
    const middlewares = security?.accessMiddlewares || [];
    if (middlewares.length) await prepareFormulaBindings(middlewares.map(middleware => middleware.parameters), context);
    for (const middleware of middlewares) {
        const workflow = workflows?.find(currentWorkflow => currentWorkflow.id === middleware.workflowId);
        if (!workflow) throw new HTTPException(403);

        const middlewareContext: MiddlewareExecutionContext = {
            ...context,
            parameters: getValue(middleware.parameters, context),
            workflowResponse: null,
        };

        if (socketId) {
            middlewareContext.socketId = socketId;
        }

        const result = await workflowCore.execute(workflow, middlewareContext);
        if (middlewareContext.workflowResponse) {
            // The parent context owns late-response serialization after middleware execution completes.
            context.workflowResponse = middlewareContext.workflowResponse;
            return {
                actionResult: result,
                ...(middlewareContext.workflowResponse.httpResponse
                    ? { httpResponse: middlewareContext.workflowResponse.httpResponse }
                    : {}),
            } satisfies AccessMiddlewareTermination;
        }

        if (result instanceof Response) return { actionResult: result, httpResponse: result };
    }

    return null;
}

export function getAccessMiddlewareResult(termination: AccessMiddlewareTermination) {
    return termination.httpResponse ?? termination.actionResult;
}

const PAGINATION_NAMES = new Set(['limit', 'offset']);

const DEFAULT_TABLE_VIEW_PARAMETERS: ParameterDefinition[] = [
    { name: 'offset', type: 'number|string' },
    { name: 'limit', type: 'number' },
];

function parseObjectParameter(definition: ParameterDefinition, value: string) {
    const label = definition.name || definition.key || 'object';
    try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected an object');
        return parsed;
    } catch {
        throw new HTTPException(400, { message: `Invalid object parameter "${label}".` });
    }
}

export function parseTableViewQuery(definitions: ParameterDefinition[] = [], values: Record<string, string> = {}) {
    const result: Record<string, unknown> = {};
    for (const definition of [definitions, DEFAULT_TABLE_VIEW_PARAMETERS].flat()) {
        const parameterKey = definition?.key || definition?.name;
        if (!parameterKey) continue;
        // Documented by name: a caller may send either, except the pagination names, taken by limit and offset.
        const valueKey =
            !Object.hasOwn(values, parameterKey) &&
            definition.name &&
            !PAGINATION_NAMES.has(definition.name) &&
            Object.hasOwn(values, definition.name)
                ? definition.name
                : parameterKey;

        if (Object.hasOwn(values, valueKey)) {
            switch (definition.type) {
                case 'number|string':
                    if (values[valueKey].match(/^\d+$/)) {
                        result[parameterKey] = parseFloat(values[valueKey]);
                    } else {
                        result[parameterKey] = values[valueKey];
                    }
                    break;
                case 'number':
                    result[parameterKey] = parseFloat(values[valueKey]);
                    break;
                case 'boolean':
                    result[parameterKey] =
                        values[valueKey] === 'true' ||
                        values[valueKey] === 'TRUE' ||
                        values[valueKey] === '1';
                    break;
                case 'object':
                    result[parameterKey] = parseObjectParameter(definition, values[valueKey]);
                    break;
                default:
                    result[parameterKey] = values[valueKey];
            }
        } else {
            result[parameterKey] = definition.value;
        }
    }
    return result;
}
