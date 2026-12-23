import { Hono, type Context, type Next } from 'hono';
import { getCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import {
    createProjectKey,
    listProjectKeys,
    isWellFormedProjectKey,
    projectKeyInAuthorization,
    readBearerProjectKey,
    readProjectKey,
    revokeProjectKey,
    verifyProjectKey,
    ACCESS_TARGET,
    RESTRICTED_ACCESS,
    updateProjectKey,
    type ProjectKeyEnv,
} from '../../core/projectKeys.core.ts';
import { loadEditorRuntime } from '../../middlewares/editorRuntime.middlewares.ts';
import { executeProjectKeyEditorWorkflow } from '../workflows/workflows.controllers.js';
import { fetchProjectKeyEditorTableView } from '../tableViews/tableViews.controllers.js';
import wewebService from '../../services/weweb.service.js';

const ENVS: ProjectKeyEnv[] = ['editor', 'staging', 'production'];

function getEnvParam(c: Context): ProjectKeyEnv {
    const env = c.req.param('env') as ProjectKeyEnv;
    if (!ENVS.includes(env)) throw new HTTPException(404);
    return env;
}

function parseName(name: unknown) {
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (!trimmedName || trimmedName.length > 100) throw new HTTPException(400, { message: 'A key needs a name.' });
    return trimmedName;
}

function parseScopes(scopes: unknown) {
    if (Array.isArray(scopes) && !scopes.length) return [];
    const targets = Array.isArray(scopes) ? [...new Set(scopes.filter(scope => scope !== RESTRICTED_ACCESS))] : [];
    if (
        !Array.isArray(scopes) ||
        !scopes.includes(RESTRICTED_ACCESS) ||
        !targets.length ||
        !targets.every(target => typeof target === 'string' && ACCESS_TARGET.test(target))
    ) {
        throw new HTTPException(400, { message: 'A Restricted key lists at least one endpoint or view.' });
    }
    return [RESTRICTED_ACCESS, ...(targets as string[])];
}

function parseNewKey(body: unknown) {
    const { name, scopes = [], expiresAt = null } = (body ?? {}) as Record<string, unknown>;
    if (expiresAt !== null && (typeof expiresAt !== 'string' || !(Date.parse(expiresAt) > Date.now()))) {
        throw new HTTPException(400, { message: 'The expiry must be a date in the future.' });
    }
    return { name: parseName(name), scopes: parseScopes(scopes), expiresAt: expiresAt as string | null };
}

function parseKeyChanges(body: unknown) {
    const { name, scopes } = (body ?? {}) as Record<string, unknown>;
    return {
        ...(name !== undefined ? { name: parseName(name) } : {}),
        ...(scopes !== undefined ? { scopes: parseScopes(scopes) } : {}),
    };
}

const PUBLISH_PERMISSIONS: Partial<Record<ProjectKeyEnv, string>> = { staging: 'publish.staging', production: 'publish.production' };

// A staging or production key opens that environment's data, so changing one takes its publish permission, as copying
// data from it does in weweb-back (environmentMigration.controllers.js). The editor authentication doesn't tell who
// calls, so weweb-back is asked. WeWeb's own calls, with the project secret, are checked there.
async function ensureEnvPermission(c: Context, next: Next) {
    const permission = PUBLISH_PERMISSIONS[getEnvParam(c)];
    const secret = process.env.WEWEB_PROJECT_SECRET;
    if (!permission || (secret && c.req.header('ww-project-secret') === secret)) return next();
    // The embed token first, as in ensureWWAuth
    const userToken = c.req.header('ww-access-token') || getCookie(c, 'ww-access-token');
    const granted: string[] = userToken
        ? await wewebService.getProjectPermissions(process.env.WEWEB_PROJECT_ID, userToken).catch(() => [])
        : [];
    if (!granted.includes('all') && !granted.includes(permission) && !granted.includes('publish')) {
        throw new HTTPException(403, { message: `Managing these keys takes the ${permission} permission on the project.` });
    }
    return next();
}

// The editor manages the keys of every environment, in its database: behind the editor authentication. Every editor
// may list them, as only their start is shown.
const app = new Hono();
app.get('/:env', async c => c.json(await listProjectKeys(getEnvParam(c))));
app.post('/:env', ensureEnvPermission, async c => {
    const env = getEnvParam(c);
    const body = await c.req.json().catch(() => null);
    return c.json(await createProjectKey(env, parseNewKey(body)), 201);
});
app.patch('/:env/:id', ensureEnvPermission, async c => {
    const env = getEnvParam(c);
    const body = await c.req.json().catch(() => null);
    return c.json(await updateProjectKey(env, c.req.param('id'), parseKeyChanges(body)));
});
app.delete('/:env/:id', ensureEnvPermission, async c => {
    await revokeProjectKey(getEnvParam(c), c.req.param('id'));
    return c.body(null, 204);
});
export default app;

// A request with a project key never goes through the editor authentication: it is answered here, by the Project key
// endpoints and views only, or not at all. Without one, the request goes on to the editor's routes.
// The key is checked before any endpoint or view is looked up: a request without a valid key tells nothing of the
// paths that exist. Its form is checked first, before the runtime its database lookup needs is loaded.
const withProjectKey = (handler: (c: Context) => Promise<Response> | Response) => async (c: Context, next: Next) => {
    const rawKey = readProjectKey(c);
    if (!rawKey && readBearerProjectKey(c)) projectKeyInAuthorization();
    if (!rawKey) return next();
    if (!isWellFormedProjectKey(rawKey)) throw new HTTPException(401, { message: 'Unauthenticated access', cause: 'Invalid project key' });
    let response: Response | undefined;
    await loadEditorRuntime(c, async () => {
        c.set('projectKey', await verifyProjectKey(rawKey));
        response = await handler(c);
    });
    return response;
};

export const projectKeyEditorCalls = new Hono();
projectKeyEditorCalls.get('/ww/table-views/:tableViewId', withProjectKey(fetchProjectKeyEditorTableView));
projectKeyEditorCalls.all('*', withProjectKey(executeProjectKeyEditorWorkflow));
