import { Hono } from 'hono';
import { contextStorage } from 'hono/context-storage';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { appAccessMiddleware } from '../middlewares/appAccess.middlewares.ts';
import { registerRoutes } from '../routes/index.js';
import { isProjectCanvas } from '../routes/canvas/session.js';
import { getCorsOrigin } from './config.core.js';
import { SecurityCheckError, WorkflowConnectionNotFoundError } from './errors.core.js';
import { serializeHttpError } from './http.errors.ts';
import { StorageInvalidPathError } from './storage.errors.ts';
import { logEndpoint } from './logger.core.ts';
import { logRequestError } from '../utils/logRequestError.ts';
import '../integrations/index.ts';

const app = new Hono();
app.use(contextStorage());

app.onError((err, c) => {
    logRequestError(c, err);

    if (err instanceof SecurityCheckError) {
        return c.json(err.data, err.status);
    }

    if (err instanceof WorkflowConnectionNotFoundError) {
        return c.json(err.publicData, 500);
    }

    if (err instanceof HTTPException) {
        return c.json(serializeHttpError(err), err.status);
    }

    if (err instanceof StorageInvalidPathError) {
        return c.json({ code: err.code, message: err.message }, err.status);
    }

    return c.json({ message: 'Internal Server Error' }, 500);
});

app.use(async (c, next) => {
    c.set('_startTime', Date.now());
    c.set('_requestId', Math.random().toString(36).substring(2, 15));

    await next();

    // A project may return 429 after a write and even forward AWS throttle headers.
    // Mark it after the route has set its own headers, for both canvas and app callers.
    if (c.res.status === 429) {
        c.header('X-WeWeb-Project-Response', '1');
        c.header('Access-Control-Expose-Headers', 'X-WeWeb-Project-Response', { append: true });
    }

    logEndpoint(c).catch(console.error);
});
const canvasCors = cors({
    origin: origin => isProjectCanvas(origin) ? origin : null,
    allowHeaders: ['Content-Type', 'Authorization', 'X-Canvas-Token', 'X-Canvas-Session', 'X-Canvas-Workflow-Headers', 'X-Canvas-App-Auth'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposeHeaders: ['Content-Length', 'X-WeWeb-Late-Response'],
});
const appCors = cors({
        origin: getCorsOrigin,
        allowHeaders: [
            'Content-Type',
            'Authorization',
            'X-API-Key',
            'Cookie',
            'ww-socket-id',
            'ww-editor-user-id',
            'ww-editor-env',
            'ww-debug',
            'ww-editor-test',
            'ww-editor-action-id',
            'ww-editor-workflow-id',
            'ww-editor-previous-results',
            'X-Canvas-Workflow-Headers',
            'ww-editor-trace-id',
            'ww-access-token',
        ],
        allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        exposeHeaders: ['Content-Length', 'X-WeWeb-Late-Response'],
        credentials: true,
});
app.use('*', (c, next) => {
    const isCanvasData = process.env.ENV === 'editor' && /^\/api(?:\/stream)?\/ww\/canvas\/data\//.test(c.req.path);
    return isCanvasData ? canvasCors(c, next) : appCors(c, next);
});
app.use('*', appAccessMiddleware);

function createApiApp() {
    const apiApp = new Hono();
    registerRoutes(apiApp);
    return apiApp;
}

app.route('/api/stream', createApiApp());
app.route('/api', createApiApp());

export default app;
