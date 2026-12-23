import { Hono, type Context as HonoContext, type Next } from 'hono';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { integrationRuntime } from '../integrations/catalog.ts';
import { publicApp } from '../integrations/registry.ts';
import { sessionMiddleware } from '../middlewares/auth.middlewares.js';
import { getAuthRequestHeaders } from '../core/authRequest.core.ts';
import { getAppUrls, isDevelopment } from '../core/config.core.js';
import { readBearerProjectKey, verifyProjectKey, type ProjectKeyAuth } from '../core/projectKeys.core.ts';
import { addProjectKeyRoute } from '../core/projectKeyRoutes.core.ts';
import PAGES from '../data/pages.json' with { type: 'json' };
import MCP_SERVER from '../data/mcp.json' with { type: 'json' };
import { MCP_SERVER_AVAILABLE, MCP_SERVER_PATH, mcpResources } from './oauth.ts';
import type { McpConnection } from './server.ts';
import { exposedKey } from '../routes/shared/accessControl.ts';

type Context = HonoContext<any>;
// Loaded on demand, as the app access gate does: projects without WeWeb Auth never load better-auth.
const loadAuth = async () => (await integrationRuntime.resolveAuth('weweb-auth')) as any;
// better-auth's plugins are chosen at run time: its API type doesn't list theirs.
const authApi = async () => (await loadAuth()).api as any;

// Loaded on first use, like the agents: the MCP SDK would otherwise weigh on the cold start of every project server.
const loadMcpRuntime = () => Promise.all([import('./server.ts'), import('@modelcontextprotocol/server')]);

const PROTECTED_RESOURCE_PATH = `${MCP_SERVER_PATH}/.well-known/oauth-protected-resource`;

/** The app's address the client used: one of its addresses, as better-auth's baseURL resolves it. */
function getOrigin(c: Context) {
    const host = c.req.header('x-tenant-host') || new URL(c.req.url).host;
    if (isDevelopment()) return `${new URL(c.req.url).protocol}//${host}`;
    const appUrls = getAppUrls();
    return new URL(appUrls.find(url => new URL(url).host === host) || appUrls[0]).origin;
}

/** Users sign in through WeWeb Auth. Without it the server is anonymous and only lists its Public tools. */
const usesSignIn = async () => process.env.AUTH_INTEGRATION === 'weweb-auth' && !!(await loadAuth());

const anonymous = { user: null, session: null, isAuthenticated: false };

/**
 * The user behind an access token: a JWT the app issued for its MCP Server, whose session still exists. Signing out or
 * revoking the session ends the assistant's access at once: it gets a 401 and asks the user to sign in again.
 */
async function verifyAccessToken(c: Context) {
    const token = c.req.header('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return null;
    try {
        const { payload } = await jwtVerify(token, createLocalJWKSet(await (await authApi()).getJwks()), {
            issuer: getAppUrls()
                .map(url => `${new URL(url).origin}/api/auth`)
                .concat(`${getOrigin(c)}/api/auth`),
            audience: [...mcpResources(), `${getOrigin(c)}${MCP_SERVER_PATH}`],
            typ: 'at+jwt',
        });
        if (typeof payload.sid !== 'string' || typeof payload.sub !== 'string') return null;
        const context = await (await loadAuth()).$context;
        const session: { token: string; userId: string; expiresAt: Date } | null = await context.adapter.findOne({
            model: 'session',
            where: [{ field: 'id', value: payload.sid }],
        });
        if (!session || session.userId !== payload.sub || new Date(session.expiresAt) <= new Date()) return null;
        // Used through an assistant, the session lives on as it does in the app, where each read of it extends it.
        const { expiresIn, updateAge } = context.sessionConfig;
        if (
            !context.options.session?.disableSessionRefresh &&
            new Date(session.expiresAt).valueOf() - expiresIn * 1e3 + updateAge * 1e3 <= Date.now()
        ) {
            await context.internalAdapter.updateSession(session.token, {
                expiresAt: new Date(Date.now() + expiresIn * 1e3),
                updatedAt: new Date(),
            });
        }
        const user = await context.internalAdapter.findUserById(payload.sub);
        return user ? { user, session, isAuthenticated: true } : null;
    } catch {
        return null;
    }
}

function unauthorized(c: Context) {
    const hasToken = !!c.req.header('authorization');
    c.header(
        'WWW-Authenticate',
        `Bearer resource_metadata="${getOrigin(c)}${PROTECTED_RESOURCE_PATH}"${hasToken ? ', error="invalid_token"' : ''}`
    );
    return c.json({ jsonrpc: '2.0', error: { code: -32001, message: 'Sign in to use this server' }, id: null }, 401);
}

// Project keys are sent as `Authorization: Bearer ww_live_…`, `ww_test_…` or `ww_dev_…`; OAuth tokens are JWTs.
const sendsProjectKey = (c: Context) => /^Bearer ww_/i.test(c.req.header('authorization') || '');

// An internal app requires a session of every request: the published server opens to project keys when it takes them.
const publishedServer = MCP_SERVER as { enabled?: boolean; config?: { connections?: { keys?: boolean } } };
addProjectKeyRoute(
    (_method, apiPath) =>
        MCP_SERVER_AVAILABLE &&
        apiPath === '/mcp' &&
        !!publishedServer.enabled &&
        publishedServer.config?.connections?.keys === true
);

function keyRefused(c: Context, message: string) {
    c.header('WWW-Authenticate', 'Bearer');
    return c.json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }, 401);
}

/** The key's name and access; null when it is not a valid key of this environment. */
async function verifyKey(c: Context): Promise<ProjectKeyAuth | null> {
    // The app access gate of an internal app already checked it.
    if (c.get('projectKey')) return c.get('projectKey');
    try {
        const key = await verifyProjectKey(readBearerProjectKey(c));
        // Read again by the logs, which name the key.
        c.set('projectKey', key);
        return key;
    } catch {
        return null;
    }
}

async function serveMcp(c: Context, next: Next) {
    const [{ loadMcpServer, buildMcpTools, buildMcpServer, getMcpConnections }, { createMcpHandler }] =
        await loadMcpRuntime();
    const loaded = await loadMcpServer();
    // Off: an API Endpoint of the app may answer this path.
    if (!loaded?.mcpServer.enabled) return next();
    // Also on the editor's server, where the app access gate is off: what the published app will do.
    const connections = getMcpConnections(loaded.mcpServer, { internalApp: process.env.APP_ACCESS === 'internal' });
    if (!connections.users && !connections.keys) return next();

    let connection: McpConnection = { kind: 'user', auth: anonymous };
    if (sendsProjectKey(c)) {
        if (!connections.keys) return keyRefused(c, 'This server does not accept project keys');
        const key = await verifyKey(c);
        if (!key) return keyRefused(c, 'Send a valid project key');
        connection = { kind: 'key', auth: { ...anonymous, key: exposedKey(key) } };
    } else if (!connections.users) {
        return keyRefused(c, 'Send a project key');
    } else if (await usesSignIn()) {
        const auth = await verifyAccessToken(c);
        if (!auth) return unauthorized(c);
        connection = { kind: 'user', auth };
    } else if (process.env.ENV === 'editor') {
        // Only builders reach the editor's server: through sign-in, which needs WeWeb Auth.
        return c.json(
            {
                jsonrpc: '2.0',
                error: { code: -32001, message: 'Publish to connect: the Editor needs WeWeb Auth to sign in' },
                id: null,
            },
            403
        );
    }

    const tools = await buildMcpTools(loaded.mcpServer.config?.tools || [], {
        connection,
        env: process.env.ENV,
        executionData: loaded.executionData,
        traceId: crypto.randomUUID(),
    });
    const handler = createMcpHandler(() => buildMcpServer(loaded.mcpServer, tools), { legacy: 'stateless' });
    return handler.fetch(c.req.raw);
}

/** Where the OAuth server sends a user to sign in or consent: the app's own pages, chosen by the builder. */
const toAppPage = (page: 'signIn' | 'consent') => async (c: Context) => {
    const { loadMcpServer } = (await loadMcpRuntime())[0];
    const mcpServer = (await loadMcpServer())?.mcpServer;
    const pageId = page === 'consent' ? mcpServer?.config?.consentPageId : mcpServer?.signInPageId;
    if (!pageId)
        return c.text(`This app has no ${page === 'consent' ? 'consent' : 'sign-in'} page for assistants.`, 404);
    const query = new URL(c.req.url).searchParams;
    // On the editor's server the builder signs in and consents in the editor, which opens the page to try it. The
    // editor is at the first address (in local development, not the server's).
    if (process.env.ENV === 'editor') {
        query.set('ww_open', 'preview');
        return c.redirect(`${new URL(getAppUrls()[0]).origin}/${pageId}?${query}`);
    }
    const path = (PAGES[pageId] as { paths?: Record<string, string> } | undefined)?.paths?.default ?? '';
    return c.redirect(`/${path}?${query}`);
};

const handleAuth = async (c: Context) =>
    (await loadAuth()).handler(new Request(c.req.raw, { headers: getAuthRequestHeaders(c) }));

// Public routes, also on the editor's server: assistants call them without any WeWeb session.
if (MCP_SERVER_AVAILABLE) {
    publicApp.on(['GET', 'POST', 'DELETE'], '/mcp', serveMcp);
    publicApp.get('/mcp/.well-known/oauth-protected-resource', c =>
        c.json({
            resource: `${getOrigin(c)}${MCP_SERVER_PATH}`,
            authorization_servers: [`${getOrigin(c)}/api/auth`],
            bearer_methods_supported: ['header'],
            scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
        })
    );
    publicApp.get('/ww/mcp/sign-in', toAppPage('signIn'));
    publicApp.get('/ww/mcp/consent', toAppPage('consent'));
    if (process.env.ENV === 'editor' && process.env.AUTH_SECRET) {
        // The editor's server keeps WeWeb Auth to the editor (ensureWWAuth), but for these OAuth routes: they only send the
        // browser on to the editor, or answer an assistant with tokens it proves it may get. Reading a request and
        // consenting stay in the editor.
        for (const path of [
            '/auth/oauth2/authorize',
            '/auth/oauth2/token',
            '/auth/oauth2/register',
            '/auth/oauth2/revoke',
            '/auth/oauth2/userinfo',
            '/auth/jwks',
            '/auth/.well-known/*',
        ]) {
            publicApp.on(['GET', 'POST'], path, handleAuth);
        }
    }
}

// The app's consent page reads the request it shows, as the signed-in user.
const app = new Hono<any>();
app.use('*', sessionMiddleware);
app.get('/consent-request', async c => {
    const user = c.get('user');
    if (!user) return c.json({ error: { status: 401, message: 'Sign in first' } }, 401);
    const clientId = new URLSearchParams(c.req.query('oauth_query') || '').get('client_id');
    if (!clientId) return c.json({ error: { status: 400, message: 'No sign-in request in this page' } }, 400);

    const [{ loadMcpServer, buildMcpTools }] = await loadMcpRuntime();
    const loaded = await loadMcpServer({
        socketId: c.req.header('ww-socket-id'),
        editorUserId: c.req.header('ww-editor-user-id'),
    });
    const api = await authApi();
    const client = await api.getOAuthClientPublic({
        query: { client_id: clientId },
        headers: getAuthRequestHeaders(c),
    });
    const tools = loaded
        ? await buildMcpTools(loaded.mcpServer.config?.tools || [], {
              connection: { kind: 'user', auth: { user, session: c.get('session'), isAuthenticated: true } },
              env: process.env.ENV,
              executionData: loaded.executionData,
              traceId: crypto.randomUUID(),
          })
        : [];
    return c.json({
        client: {
            name: client?.client_name || clientId,
            icon: client?.logo_uri || null,
            uri: client?.client_uri || null,
        },
        user: { id: user.id, name: user.name, email: user.email, image: user.image || null },
        tools: tools.map(tool => ({
            name: tool.title,
            effect: tool.annotations.destructiveHint ? 'delete' : tool.annotations.readOnlyHint ? 'read' : 'change',
        })),
    });
});

export default app;
