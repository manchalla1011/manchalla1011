import type { MiddlewareHandler } from 'hono';
import { PublicHTTPException } from '../core/http.errors.ts';
import wewebService from '../services/weweb.service.js';
import { isEditorRuntimeEnabled, validateEditorRuntime } from '../services/editorRuntime.service.ts';
import { readBearerProjectKey, readProjectKey } from '../core/projectKeys.core.ts';
import { HTTPException } from 'hono/http-exception';
import { normalizeWorkflowPath } from '../routes/workflows/lateResponse.ts';
import { SecurityCheckError } from '../core/errors.core.js';

function unavailableRuntime() {
    return new PublicHTTPException(503, 'Unable to load current editor environment variables and connections. Please retry.', {
        code: 'EDITOR_RUNTIME_UNAVAILABLE',
    });
}

export const loadEditorRuntime: MiddlewareHandler = async (c, next) => {
    if (!isEditorRuntimeEnabled()) {
        return next();
    }
    if (c.get('editorRuntime')) return next();

    try {
        // A call with a project key comes from outside the editor: never the live runtime of an editor session
        const runtime = await wewebService.getEditorRuntime(
            readProjectKey(c) || readBearerProjectKey(c)
                ? {}
                : { socketId: c.req.header('ww-socket-id'), editorUserId: c.req.header('ww-editor-user-id') }
        );
        c.set('editorRuntime', runtime);
    } catch {
        throw unavailableRuntime();
    }

    return next();
};

/** A fresh workflow and its credentials in one authenticated server-to-server request. */
export const loadEditorWorkflowRuntime: MiddlewareHandler = async (c, next) => {
    if (!isEditorRuntimeEnabled()) return next();
    const path = normalizeWorkflowPath(c.req.path);
    const isDebugRun = path === '/debug/run' && c.req.method === 'POST';
    const target = isDebugRun ? await c.req.json().catch(() => ({})) : { method: c.req.method, path };
    const options = {
        socketId: c.req.header('ww-socket-id'),
        editorUserId: c.req.header('ww-editor-user-id'),
        // Same selector as executeEditorWorkflow: "status" and "/status" are both called at /api/status.
        workflowId: isDebugRun ? undefined : c.req.header('ww-editor-workflow-id') || undefined,
        includeEditorRuntime: true,
        env: c.req.header('ww-editor-env') || 'editor',
    };
    let match;
    try {
        match = await wewebService.matchWorkflowByPath(target.method || 'POST', target.path, options);
    } catch (error) {
        if (error instanceof SecurityCheckError) throw error;
        throw unavailableRuntime();
    }
    if (!match?.workflow) throw new HTTPException(404);
    try {
        // During rollout, older backends still answer the match without the
        // runtime. Fetch it freshly rather than falling back to bundled secrets.
        const runtime = match.editorRuntime === undefined
            ? await wewebService.getEditorRuntime(options)
            : match.editorRuntime;
        validateEditorRuntime(runtime);
        c.set('editorRuntime', runtime);
    } catch {
        throw unavailableRuntime();
    }
    c.set('editorWorkflowMatch', match);
    return next();
};
