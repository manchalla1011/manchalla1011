import { canvasSessions, canvasData } from './canvas/canvas.routes.js';
import accessRoutes from './access/access.routes.js';
import accessEditorRoutes from './access/access.editor.routes.js';
import authRoutes from './auth/auth.routes.js';
import workflowsRoutes from './workflows/workflows.routes.js';
import tablesRoutes from './tables/tables.routes.js';
import tableViewsRoutes from './tableViews/tableViews.routes.js';
import storageRoutes, { publicStorageRoutes } from './storage/storage.routes.js';
import integrationTablesRoutes from './integrationTables/integrationTables.routes.js';
import wewebRoutes from './weweb/weweb.routes.js';
import agentsRoutes from './agents/agents.routes.js';
import projectKeysRoutes, { projectKeyEditorCalls } from './projectKeys/projectKeys.routes.ts';
// Also registers the MCP Server's public routes, which assistants call.
import mcpRoutes from '../mcp/mcp.routes.ts';
import { MCP_SERVER_AVAILABLE } from '../mcp/oauth.ts';
// Approval links of the agents: public, in every environment.
import './agents/approvals.routes.ts';
import { editor as editorRoutes, app as appRoutes, publicApp as publicRoutes } from '../integrations/registry.ts';
import { ensureWWAuth } from '../middlewares/weweb.middlewares.js';
import { loadEditorRuntime } from '../middlewares/editorRuntime.middlewares.ts';
import { appendWebhookFallbacks } from '../services/webhook.service.ts';
import { slackUrlVerification } from './agents/chatApps.routes.ts';
import { Hono } from 'hono';

function withEditorRuntime(routes) {
    const app = new Hono();
    // Attach runtime loading to actual public endpoints, so unmatched requests
    // reach the editor authorization check before loading any project secrets.
    for (const route of routes.routes) {
        // The integration registry's authorization wildcard also matches custom
        // workflows. Leave preparation to their own matched handler.
        if (route.handler === ensureWWAuth) {
            app.on(route.method, route.path, route.handler);
            continue;
        }
        app.on(route.method, route.path, loadEditorRuntime, route.handler);
    }
    return app;
}

export function registerRoutes(app) {
    app.post('/ww/slack/events', slackUrlVerification);
    appendWebhookFallbacks(publicRoutes);
    app.route('/ww', wewebRoutes);
    app.route('/ww/auth', authRoutes);
    app.route('/ww/access', accessRoutes);
    app.route('/ww/storage', publicStorageRoutes);
    app.route('/', withEditorRuntime(publicRoutes));
    if (process.env.ENV === 'editor') {
        app.route('/ww/canvas/session', canvasSessions);
        app.route('/ww/canvas/data', canvasData);
        app.route('/', projectKeyEditorCalls);
        app.use('*', ensureWWAuth);
        app.route('/ww/tables', withEditorRuntime(tablesRoutes));
        app.route('/ww/integrations', withEditorRuntime(editorRoutes));
        app.route('/ww/integration/tables', withEditorRuntime(integrationTablesRoutes));
        app.route('/ww/storage', withEditorRuntime(storageRoutes));
        app.route('/ww/app-access', withEditorRuntime(accessEditorRoutes));
        app.route('/ww/project-keys', withEditorRuntime(projectKeysRoutes));
    }
    app.route('/ww/agents', withEditorRuntime(agentsRoutes));
    if (MCP_SERVER_AVAILABLE) app.route('/ww/mcp', withEditorRuntime(mcpRoutes));
    app.route('/ww/table-views', withEditorRuntime(tableViewsRoutes));
    app.route('/', withEditorRuntime(appRoutes));
    app.route('/', workflowsRoutes);
}
