import type { Context } from 'hono';
import { truncateData, removeSensitiveData } from '../utils/truncateData.ts';
import { isInternal } from './appAccess.core.ts';
import { redactDeep } from '../services/workflowDiagnostics/logRedaction.ts';

export type EndpointLogEnv = {
    Variables: {
        _requestId: string;
        _startTime: number;
        omitProjectRequestLog?: boolean;
        canvasAccessToken?: string;
        workflow?: { id: string };
        tableView?: { id: string };
        projectKey?: { name: string } | null;
    };
};

const PROJECT_KEYS_PATH = /\/ww\/project-keys(\/|$)/;

export const logEndpoint = async (c: Context<EndpointLogEnv>) => {
    if (c.get('omitProjectRequestLog')) return;
    // Clone the response before any other await: the Lambda adapter consumes it as soon as the route returns.
    const responseData = await getResponseBody(c);
    const logMessage = {
        type: 'request',
        executionId: c.get('_requestId'),
        projectLogsSecret: process.env.WEWEB_PROJECT_LOGS_SECRET,
        env: process.env.ENV,
        data: {
            endpointId: c.get('workflow')?.id,
            tableViewId: c.get('tableView')?.id,
            projectKeyName: c.get('projectKey')?.name,
            request: {
                method: c.req.method,
                path: c.req.path,
                body: await getRequestBody(c),
                params: c.req.param(),
                query: c.req.queries(),
                headers: c.req.header(),
            },
            response: {
                data: responseData,
                status: c.res.status,
                headers: Object.fromEntries(c.res.headers.entries()),
            },
        },
        executionTimeMs: Date.now() - c.get('_startTime'),
    };
    removeSensitiveData(logMessage);
    if (isInternal()) removeCredentials(logMessage.data);
    // A new project key is in the answer that creates it: shown once to its creator, never kept in the logs
    if (PROJECT_KEYS_PATH.test(c.req.path)) logMessage.data.response.data = '[removed]';

    // Mask copies in response bodies and headers before truncation can split the token.
    const accessToken = c.get('canvasAccessToken');
    const entry = accessToken
        ? { ...logMessage, data: redactDeep(logMessage.data, { secretValues: [accessToken] }) }
        : logMessage;
    console.log(`WW-SERVER-JSON:${JSON.stringify(truncateData(entry))}`);
};

// Hono caches the body, so re-reading after the route is safe. It throws when the route consumed c.req.raw directly (e.g. better-auth).
async function getRequestBody(c: Context<EndpointLogEnv>) {
    // Honor the routing layer's size rejection without reading the rejected stream.
    // Table-view searches can carry caller-provided embeddings and need only request metadata in logs.
    if (c.res.status === 413 || (c.req.method === 'POST' && /^\/api(?:\/stream)?\/ww\/(?:canvas\/data\/)?table-views\//.test(c.req.path))) {
        return undefined;
    }
    const type = c.req.header('content-type') || '';
    try {
        switch (type.split(';')[0]) {
            case 'application/json':
                return await c.req.json();
            case 'multipart/form-data':
            case 'application/x-www-form-urlencoded':
                return await c.req.parseBody({ all: true });
            default:
                return await c.req.text();
        }
    } catch {
        return null;
    }
}

async function getResponseBody(c: Context<EndpointLogEnv>) {
    const type = c.res.headers.get('content-type') || '';
    switch (type.split(';')[0]) {
        case 'application/json':
            try {
                return await c.res.clone().json();
            } catch {
                return null;
            }
        default:
            return await c.res.clone().text();
    }
}

// An internal app's logs, which its editors read, never hold what would let them act as one of its people: a session, or
// a sign-in code on its way to this app or, through the workspace's shared callback, to another of its apps.
// Known gap, tracked in WW-7276 (high, to be fixed apart from this code): the session the published app posts to
// `/api/ww/auth/session` (Supabase, Xano, Auth0, OpenID, custom auth), the answer of a successful `/api/auth/*` sign-in
// and the token in `/api/auth/reset-password/<token>` are still logged, for every app, and shown in the Logs panel.
// The AI's reading of these logs is already filtered in weweb-back (`serverLogForAi`).
const CREDENTIAL_HEADERS = ['cookie', 'authorization', 'ww-project-secret'];
const SIGN_IN_PARAMS = ['code', 'state', 'id_token', 'access_token', 'refresh_token', 'client_info'];

function removeCredentials(data: { request: Record<string, any>; response: Record<string, any> }) {
    for (const name of CREDENTIAL_HEADERS) delete data.request.headers?.[name];
    delete data.response.headers?.['set-cookie'];
    if (!String(data.request.path).startsWith('/api/auth/')) return;
    for (const name of SIGN_IN_PARAMS) if (data.request.query?.[name]) data.request.query[name] = ['[removed]'];
    // A provider answering with a form post sends them in the body.
    data.request.body = '[removed]';
}

