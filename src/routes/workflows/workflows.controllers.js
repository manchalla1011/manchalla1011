import { readCanvasWorkflowHeaders } from '../canvas/session.js';
import { HTTPException } from 'hono/http-exception';
import { prepareWorkflowExecution } from '../../services/workflowExecution.service.ts';
import { getConnections } from '../../services/connection.service.js';
import workflowCore from '../../core/workflow.core.js';
import wewebService from '../../services/weweb.service.js';
import { getWorkflowLogRedaction } from '../../services/workflowLogRedaction.ts';
import { getCookie } from 'hono/cookie';
import { inflateSync } from 'node:zlib';
import {
    assertAccessRules,
    executeAccessMiddlewares,
    getAccessMiddlewareResult,
    getRequestAuth,
} from '../shared/accessControl.ts';
import hooksCore from '../../core/hooks.core.js';
import { applyDebugAuth } from '../../middlewares/auth.middlewares.js';
import { executeWithLateResponse, normalizeWorkflowPath } from './lateResponse.ts';
import { executeWithWorkflowStream, isWorkflowStreamMode } from './workflowStream.ts';

function executeWorkflowUntilResponse(workflow, context, { socketId = null, debug = false } = {}) {
    return new Promise((resolve, reject) => {
        if (!debug) context.sendResponse = resolve;
        context.throwError = reject;
        // Execution can outlive an early response. Handle its rejection even after the response settles.
        workflowCore.execute(workflow, context, socketId).then(resolve, reject);
    });
}

function decodePreviousResults(encodedPreviousResults) {
    if (!encodedPreviousResults) return null;

    try {
        const compressedValue = Buffer.from(encodedPreviousResults, 'base64');
        const serializedValue = inflateSync(compressedValue).toString('utf-8');
        const parsedValue = JSON.parse(serializedValue);
        if (!parsedValue || typeof parsedValue !== 'object') return null;
        return parsedValue;
    } catch (error) {
        return null;
    }
}

export const executeEditorWorkflow = c => runEditorWorkflow(c);

// Called from outside WeWeb with an Editor key: the saved workflows, none of the editor's test or debug behavior.
export const executeProjectKeyEditorWorkflow = c => runEditorWorkflow(c, { projectKey: true });

async function runEditorWorkflow(c, { projectKey = false } = {}) {
    const method = c.req.method;
    const rawPath = c.req.path;
    const path = normalizeWorkflowPath(rawPath);
    const editorHeader = name => (projectKey ? undefined : c.req.header(name));
    const socketId = editorHeader('ww-socket-id');
    const debug = editorHeader('ww-debug') === 'true';
    const testActionId = editorHeader('ww-editor-action-id');
    const previousResults = decodePreviousResults(editorHeader('ww-editor-previous-results'));
    const env = editorHeader('ww-editor-env') || 'editor';

    const editorUserId = editorHeader('ww-editor-user-id');
    // The workflow the editor's Test or Preview runs: two endpoints saved as "status" and "/status" are both
    // called at /api/status, so the path alone can't tell them apart. Never read on a project-key call.
    const workflowId = editorHeader('ww-editor-workflow-id') || undefined;
    const options = { socketId, editorUserId, workflowId, projectKeyScopes: projectKey ? c.get('projectKey').scopes : undefined };
    const matchResult = c.get('editorWorkflowMatch') || await wewebService.matchWorkflowByPath(method, path, options);

    if (!matchResult) {
        throw new HTTPException(404);
    }

    const { workflow, subWorkflows, pathParams } = matchResult;
    if (!workflow) {
        throw new HTTPException(404);
    }

    c.set('workflow', workflow);

    const security = workflow.meta?.security;
    if (projectKey && security?.accessRule !== 'projectKey') {
        throw new HTTPException(401, { message: 'Unauthenticated access', cause: 'Only Project key endpoints accept a key' });
    }
    const headers = projectKey ? c.req.raw.headers : editorWorkflowInputHeaders(c);
    const auth = await getRequestAuth(c, security, { headers });
    const isTest = editorHeader('ww-editor-test') === 'true';

    if (testActionId && workflow.actions?.[testActionId]) {
        workflow.firstAction = testActionId;
        workflow.actions[testActionId].next = null;
        workflow.actions[testActionId].branches = [];
    }

    const workflowContext = await prepareEditorContext(
        c,
        { ...matchResult, workflows: Object.values(subWorkflows || {}) },
        { headers, pathParams, previousResults, env, auth, traceId: editorHeader('ww-editor-trace-id') }
    );
    // ensureWWAuth checked the builder's session; a Project key call is an application request.
    if (!projectKey) wewebService.markBuilderRequest(workflowContext);

    const executeAccess = async () => {
        if (isTest) return null;

        assertAccessRules(workflow.meta?.security, workflowContext.auth, { detailedErrors: true, target: `endpoint:${workflow.id}` });
        return await executeAccessMiddlewares(
            workflow.meta?.security,
            workflowContext.workflows,
            workflowContext,
            socketId
        );
    };

    const executeWorkflow = async () => {
        try {
            const result = await executeWorkflowUntilResponse(workflow, workflowContext, { socketId, debug });

            if (debug) {
                const body = { debug: wewebService.sanitizeWorkflowDebugResults(workflowContext.workflow, undefined, getWorkflowLogRedaction(workflow, workflowContext.event)) };
                if (workflowContext.lateResponseStarted) return body;
                return c.json(body);
            }
            if (workflowContext.lateResponseStarted) return result;
            else if (result instanceof Response) return result;
            else if (c.res) return c.res;
            else return c.json(result);
        } catch (err) {
            if (debug) {
                const status = err?.status || err?.statusCode || 500;
                const body = {
                    debug: { results: wewebService.sanitizeWorkflowDebugResults(workflowContext.workflow, undefined, getWorkflowLogRedaction(workflow, workflowContext.event)) },
                };
                if (workflowContext.lateResponseStarted) {
                    workflowContext.workflowResponse = {
                        metadata: { status, contentType: 'application/json', body, headers: {} },
                    };
                    return body;
                }
                return c.json(body, { status });
            }
            throw err instanceof Error ? err : Object.assign(new Error(err?.message || 'Internal Server Error'), err);
        }
    };

    if (!debug && isWorkflowStreamMode(workflow, workflowContext.workflows)) {
        const middlewareTermination = await executeAccess();
        if (middlewareTermination) return getAccessMiddlewareResult(middlewareTermination);

        return executeWithWorkflowStream(c, workflowContext, executeWorkflow);
    }

    return executeWithLateResponse(c, workflowContext, async () => {
        const middlewareTermination = await executeAccess();
        if (middlewareTermination) return getAccessMiddlewareResult(middlewareTermination);

        return await executeWorkflow();
    });
}

export const executeWorkflow = async c => {
    const workflow = c.get('workflow');
    return runAppWorkflow(c, workflow, await prepareContext(c, await getRequestAuth(c, workflow.meta?.security)));
};

export async function executeCanvasWorkflow(c) {
    const id = c.req.param('workflowId');
    const result = await wewebService.matchWorkflowByPath(null, null, { previewWorkflowId: id });
    const workflow = result?.workflow;
    if (!workflow || workflow.id !== id || workflow.trigger !== 'ww-api') throw new HTTPException(404);
    if ((workflow.meta?.method || 'POST').toUpperCase() !== c.req.method) throw new HTTPException(405);
    c.set('workflow', workflow);
    const execution = { ...result, workflows: Object.values(result.subWorkflows || {}) };
    const headers = readCanvasWorkflowHeaders(c.req.header('x-canvas-workflow-headers'));
    const auth = await getRequestAuth(c, workflow.meta?.security, { headers });
    // Supabase workflows use the app user's token for downstream calls. Project-key
    // workflows have a separate principal and must never inherit that session.
    const accessToken = c.get('canvasAccessToken');
    if (accessToken && auth.isAuthenticated) auth.session = { access_token: accessToken };
    const context = await prepareEditorContext(c, execution, { headers, auth });
    wewebService.markBuilderRequest(context);
    const template = workflow.meta?.path || '/ww/workflows/' + id;
    context.http.pathParams = Object.create(null);
    context.http.path = template.replace(/\{(\w+)\}/g, (placeholder, name) => {
        const value = context.parameters[name];
        if (typeof value !== 'string' && typeof value !== 'number') return placeholder;
        context.http.pathParams[name] = value;
        return encodeURIComponent(value);
    });
    return runAppWorkflow(c, workflow, context, false);
}

async function runAppWorkflow(c, workflow, workflowContext, detailedErrors = true) {
    const executeAccess = async () => {
        assertAccessRules(workflow.meta?.security, workflowContext.auth, { detailedErrors, target: `endpoint:${workflow.id}` });
        return await executeAccessMiddlewares(workflow.meta?.security, workflowContext.workflows, workflowContext);
    };

    const executeWorkflow = async () => {
        try {
            const result = await executeWorkflowUntilResponse(workflow, workflowContext);

            if (workflowContext.lateResponseStarted) return result;
            if (result instanceof Response) return result;
            else if (c.res) return c.res;
            else return c.json(result);
        } catch (err) {
            throw err instanceof Error ? err : Object.assign(new Error(err?.message || 'Internal Server Error'), err);
        }
    };

    if (isWorkflowStreamMode(workflow, workflowContext.workflows)) {
        const middlewareTermination = await executeAccess();
        if (middlewareTermination) return getAccessMiddlewareResult(middlewareTermination);

        return executeWithWorkflowStream(c, workflowContext, executeWorkflow);
    }

    return executeWithLateResponse(c, workflowContext, async () => {
        const middlewareTermination = await executeAccess();
        if (middlewareTermination) return getAccessMiddlewareResult(middlewareTermination);

        return await executeWorkflow();
    });
}

// Debug endpoint: runs a workflow to inspect it and returns { workflowResult, actionsResults }.
// It never delivers the workflow's HTTP response, so it stays isolated from the real request path.
export const executeDebugWorkflow = async c => {
    const {
        path,
        method = 'POST',
        parameters = {},
        headers = {},
        auth,
        event,
        actionId,
        previousResults = null,
        socketId = null,
        editorUserId = null,
    } = await c.req.json().catch(() => ({}));

    // Path-based: matchWorkflowByPath also resolves the dependent subWorkflows, and ww-api workflows are
    // only registered under their meta.path.
    const matchResult = c.get('editorWorkflowMatch') || await wewebService.matchWorkflowByPath(method, path, { socketId, editorUserId });
    if (!matchResult?.workflow) {
        throw new HTTPException(404);
    }

    const { workflow, subWorkflows, pathParams } = matchResult;

    if (actionId != null) {
        if (typeof actionId !== 'string' || !actionId || !Object.hasOwn(workflow.actions ?? {}, actionId)) {
            return c.json({
                workflowResult: null,
                error: { name: 'ActionNotFound', message: 'The requested action was not found in this workflow. Use getBackendWorkflow to get its current action IDs.' },
                actionsResults: {},
            });
        }
        const action = workflow.actions[actionId];
        workflow.firstAction = actionId;
        action.next = null;
        action.branches = [];
    }

    // Run as a user: `session` (integration session object) or `userId` (WeWeb Auth or Supabase).
    if (auth && Object.keys(auth).length) {
        try {
            await applyDebugAuth(c, auth);
        } catch (err) {
            return c.json({
                workflowResult: null,
                error: { name: 'MockAuthError', message: err?.message || 'Failed to run as the requested user.' },
                actionsResults: {},
            });
        }
    }

    const workflowContext = prepareDebugContext(c, {
        path,
        method,
        parameters,
        headers,
        event,
        pathParams,
        previousResults,
        executionData: { ...matchResult, workflows: Object.values(subWorkflows || {}) },
    });

    let result = null;
    let error;
    try {
        result = await workflowCore.execute(workflow, workflowContext, socketId);
    } catch (err) {
        error = { name: err?.name, message: err?.message };
        // An action run alone has no results from the actions before it: say so instead of leaving a bare undefined
        if (actionId && !previousResults && err?.name === 'ConfigurationError') {
            error.message += `. This action was selected with actionId. It started without earlier action results, so bindings to them (context.workflow['<action id>'].result) are undefined. If its configuration uses them, run the whole workflow.`;
        }
        const selectedActionType = actionId ? workflow.actions[actionId].type : undefined;
        if (
            actionId && !previousResults && err?.name === 'CodeEvalError' && err.details?.originalError?.name === 'TypeError' &&
            typeof selectedActionType === 'string' && selectedActionType.split(':')[0] === 'custom-js'
        ) {
            error.hint = "This Custom JavaScript action ran in isolation with actionId. If the code reads an earlier action result (context.workflow['<action id>'].result), test the whole workflow to make that result available.";
        }
    }

    const workflowResult = workflowContext.response ?? (result instanceof Response ? null : result);
    const body = JSON.stringify({
        workflowResult,
        ...(error ? { error } : {}),
        actionsResults: wewebService.sanitizeWorkflowDebugResults(workflowContext.workflow, undefined, getWorkflowLogRedaction(workflow, workflowContext.event)),
    });
    // A return-response action may have finalized c.res; discard it and return the debug payload.
    c.res = new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    return c.res;
};

function prepareDebugContext(
    c,
    {
        path,
        method = 'POST',
        parameters = {},
        headers = {},
        event,
        pathParams = {},
        previousResults = null,
        executionData,
    }
) {
    const isGetOrDelete = ['GET', 'DELETE'].includes(method.toUpperCase());

    return {
        env: c.req.header('ww-editor-env') || 'editor',
        http: {
            method,
            query: isGetOrDelete ? parameters : {},
            body: isGetOrDelete ? {} : parameters,
            // Only the mocked headers — never the internal request's (they carry the project secret).
            headers: new Headers(headers),
            cookies: {},
            path,
            pathParams,
        },
        auth: {
            user: c.get('user'),
            session: c.get('session'),
            isAuthenticated: !!c.get('user'),
        },
        // Credentials changed in the editor apply at once, over those the workflow match carries.
        ...prepareWorkflowExecution({ ...executionData, connections: getConnections(executionData.connections) }),
        parameters: { ...pathParams, ...parameters },
        event,
        previousResults,
        honoContext: c,
        response: null,
    };
}

async function prepareContext(c, auth) {
    const method = c.req.method;
    const isGetOrDelete = ['GET', 'DELETE'].includes(method.toUpperCase());
    const query = c.req.query();
    const body = await parseRequestBody(c, isGetOrDelete);
    const headers = c.req.raw.headers;
    const cookies = getCookie(c);
    const path = c.req.path;

    return {
        http: { method, query, body, headers, cookies, path },
        auth,
        ...prepareWorkflowExecution(),
        parameters: isGetOrDelete ? query : body,
        previousResults: null,
        honoContext: c,
        workflowResponse: null,
    };
}

function editorWorkflowInputHeaders(c) {
    const envelope = c.req.header('x-canvas-workflow-headers');
    if (envelope !== undefined) return readCanvasWorkflowHeaders(envelope);
    // Earlier management editors sent their application headers directly. The canvas
    // transport uses Authorization for its grant and must never use this projection.
    const headers = new Headers();
    for (const name of ['authorization', 'x-api-key', 'content-type', 'accept', 'accept-language', 'content-language']) {
        const value = c.req.header(name);
        if (value !== undefined) headers.set(name, value);
    }
    return headers;
}

async function prepareEditorContext(c, executionData, { headers, pathParams = {}, previousResults = null, env = 'editor', auth, traceId }) {
    const method = c.req.method;
    const isGetOrDelete = ['GET', 'DELETE'].includes(method.toUpperCase());
    const query = c.req.query();
    const cookies = {};
    const path = c.req.path;
    const body = await parseRequestBody(c, isGetOrDelete);

    const parameters = { ...pathParams, ...(isGetOrDelete ? query : body) };

    return {
        env,
        http: { method, query, body, headers, cookies, path, pathParams },
        auth,
        // Credentials changed in the editor apply at once, over those the workflow match carries.
        ...prepareWorkflowExecution({ ...executionData, connections: getConnections(executionData.connections) }),
        parameters,
        previousResults,
        honoContext: c,
        traceId: traceId || crypto.randomUUID(),
        callstack: [],
        workflowResponse: null,
    };
}

async function parseRequestBody(c, isGetOrDelete) {
    if (isGetOrDelete) return null;
    const contentType = c.req.header('content-type') || '';
    if (!contentType.includes('multipart/form-data') && !contentType.includes('application/x-www-form-urlencoded')) {
        return await c.req.json().catch(() => ({}));
    }

    const formData = await c.req.formData().catch(() => null);
    if (!formData) return {};

    return parseFormDataBody(formData);
}

function parseFormDataBody(formData) {
    const formDataEntries = Object.fromEntries(formData.entries());
    const body = {};
    const filesSet = [];

    for (const key in formDataEntries) {
        if (!Object.hasOwn(formDataEntries, key)) continue;
        if (key.startsWith('fileParam[')) {
            const keyParam = key.replace(/fileParam\[[^\]]*\]-/, '');
            const file = formData.get(key);
            if (!filesSet.includes(keyParam)) {
                filesSet.push(keyParam);
                body[keyParam] = [];
            }
            body[keyParam].push(file);
            continue;
        }

        if (key.startsWith('fileParam-')) {
            const keyParam = key.replace(/fileParam-/, '');
            const file = formData.get(key);
            if (!filesSet.includes(keyParam)) {
                filesSet.push(keyParam);
            }
            body[keyParam] = file;
            continue;
        }

        body[key] = parseFormField(formDataEntries[key]);
    }

    return body;
}

function parseFormField(value) {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}
