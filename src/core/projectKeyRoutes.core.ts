import WORKFLOWS from '../data/workflows.json' with { type: 'json' };
import TABLE_VIEWS from '../data/tableViews.json' with { type: 'json' };
import { RESERVED_PATH } from './appAccess.core.ts';

type ProjectKeyRoute = (method: string, apiPath: string) => boolean;
type Workflow = { trigger?: string; meta?: { method?: string; path?: string; security?: { accessRule?: string } } };
type TableView = { security?: { accessRule?: string } };

// As Hono reads an endpoint's path: `:name` is one segment, `*` anything.
function pathPattern(path: string) {
    const source = path
        .split(/(:[A-Za-z0-9_]+|\*)/)
        .map(part => (part === '*' ? '.*' : part.startsWith(':') ? '[^/]+' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
        .join('');
    return new RegExp(`^${source}$`);
}

const endpoints = (WORKFLOWS as Workflow[])
    .filter(workflow => workflow.trigger === 'ww-api' && workflow.meta?.path)
    .map(workflow => ({
        method: (workflow.meta!.method || 'POST').toUpperCase(),
        pattern: pathPattern(workflow.meta!.path!),
        isKey: workflow.meta?.security?.accessRule === 'projectKey',
    }));

// Integration webhooks, served before the endpoints on paths of their own
const matchesWebhook = (method: string, apiPath: string) =>
    ((global as { public?: { routes?: Array<{ method: string; path: string }> } }).public?.routes || []).some(
        route => (route.method === 'ALL' || route.method === method) && route.path !== '/*' && pathPattern(route.path).test(apiPath)
    );

// Fails closed when another endpoint or a webhook matches the same request, or on WeWeb's own routes: the router may
// pick it.
const isProjectKeyEndpoint: ProjectKeyRoute = (method, apiPath) => {
    if (apiPath.startsWith('/ww/') || matchesWebhook(method, apiPath)) return false;
    const matches = endpoints.filter(endpoint => endpoint.method === method && endpoint.pattern.test(apiPath));
    return matches.length > 0 && matches.every(endpoint => endpoint.isKey);
};

const isProjectKeyTableView: ProjectKeyRoute = (method, apiPath) => {
    const id = method === 'GET' ? /^\/ww\/table-views\/([^/]+)$/.exec(apiPath)?.[1] : undefined;
    return !!id && (TABLE_VIEWS as Record<string, TableView>)[id]?.security?.accessRule === 'projectKey';
};

// What a project key opens without the session an internal app requires of every other request: the Project key
// endpoints and views, which check the key's access themselves.
const projectKeyRoutes: ProjectKeyRoute[] = [isProjectKeyEndpoint, isProjectKeyTableView];

export function addProjectKeyRoute(route: ProjectKeyRoute) {
    projectKeyRoutes.push(route);
}

/** `apiPath`: the path under the API mount (/api or /api/stream). */
export function isProjectKeyRoute(method: string, apiPath: string) {
    return !RESERVED_PATH.test(apiPath) && projectKeyRoutes.some(route => route(method.toUpperCase(), apiPath));
}
