import { Hono } from 'hono';
import { ensureWWAuth } from '../../middlewares/weweb.middlewares.js';
import { sessionMiddleware } from '../../middlewares/auth.middlewares.js';
import { executeWorkflow, executeEditorWorkflow, executeDebugWorkflow } from './workflows.controllers.js';
import workflows from '../../data/workflows.json' with { type: 'json' };
import { isInternal, RESERVED_PATH } from '../../core/appAccess.core.ts';
import { loadEditorWorkflowRuntime } from '../../middlewares/editorRuntime.middlewares.ts';

const app = new Hono();

if (process.env.ENV === 'editor') {
    app.use('*', ensureWWAuth, loadEditorWorkflowRuntime, sessionMiddleware);
    app.post('/debug/run', ensureWWAuth, executeDebugWorkflow);
    app.all('*', ensureWWAuth, executeEditorWorkflow);
} else {
    app.use('*', sessionMiddleware);
    for (const workflow of workflows.filter(workflow => workflow.trigger === 'ww-api')) {
        if (isInternal() && RESERVED_PATH.test(workflow.meta?.path || '')) {
            console.warn(`[app-access] The endpoint ${workflow.meta.path} is reserved for signing in: not served.`);
            continue;
        }
        app.on(
            workflow.meta?.method || 'POST',
            workflow.meta?.path || `/ww/workflows/${workflow.id}`,
            (c, next) => {
                c.set('workflow', workflow);
                return next();
            },
            executeWorkflow
        );
    }
}

export default app;
