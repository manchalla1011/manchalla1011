import { streamSSE } from 'hono/streaming';
import { HTTPException } from 'hono/http-exception';
import { getCookie } from 'hono/cookie';
import wewebService from '../../services/weweb.service.js';
import { applyDebugAuth } from '../../middlewares/auth.middlewares.js';
import { getConversation, listConversations } from '../../agents/storage.ts';

// Loaded on first use: the agent runtime and its AI SDK would otherwise weigh on the cold start of every project server.
const loadAgentRuntime = () => import('../../agents/agent.ts');

// Debug endpoint: runs an agent from the editor (MCP runAgent, Test tab) and returns its answer and trace.
export const runDebugAgent = async c => {
    const { runAgent } = await loadAgentRuntime();
    const {
        agentId,
        conversationId,
        message,
        files,
        approvals,
        auth,
        socketId = null,
        editorUserId = null,
    } = await c.req.json().catch(() => ({}));
    if (!agentId) return c.json({ error: { status: 400, message: 'agentId is required' } });

    // Run as a user: same `auth` input as the workflow debug run.
    if (auth && Object.keys(auth).length) {
        try {
            await applyDebugAuth(c, auth);
        } catch (err) {
            return c.json({
                error: { name: 'MockAuthError', message: err?.message || 'Failed to run as the requested user.' },
            });
        }
    }

    try {
        const result = await runAgent({
            agentId,
            conversationId,
            message,
            files,
            approvals,
            auth: { user: c.get('user'), session: c.get('session'), isAuthenticated: !!c.get('user') },
            env: c.req.header('ww-editor-env') || 'editor',
            socketId,
            editorUserId,
            signal: c.req.raw.signal,
            honoContext: c,
            source: 'test',
        });
        return c.json(result);
    } catch (err) {
        // Like the workflow debug run: a refusal or a failure is part of the answer, so the caller reads why.
        const status = err instanceof HTTPException ? err.status : undefined;
        return c.json({
            error: {
                name: err?.name,
                ...(status ? { status } : {}),
                ...(err?.code ? { code: err.code } : {}),
                message: err?.message,
            },
        });
    }
};

// The app's pages call their agents here (front action "Call agent"), as the signed-in user, in every environment.
// The trace and the approval links stay on the server: the user sees the answer, not what the tools returned.
export const runAppAgent = async c => {
    const { runAgent } = await loadAgentRuntime();
    const { conversationId, message, files, approvals, __wwstream } = await c.req.json().catch(() => ({}));
    const input = {
        agentId: c.req.param('agentId'),
        conversationId,
        message,
        files,
        approvals,
        auth: { user: c.get('user'), session: c.get('session'), isAuthenticated: !!c.get('user') },
        env: process.env.ENV,
        socketId: c.req.header('ww-socket-id'),
        editorUserId: c.req.header('ww-editor-user-id'),
        signal: c.req.raw.signal,
        honoContext: c,
        source: 'chat',
    };
    const answerOf = ({ steps, approvalsOutside, ...result }) => ({
        ...result,
        approvalsOutside: approvalsOutside.map(({ url, ...waiting }) => waiting),
    });
    // The page shows the message to its user: only the ones written for it, never a database's or a library's.
    const errorOf = err => {
        if (!(err instanceof HTTPException)) {
            console.error(err);
            return { status: 500, message: 'Internal Server Error' };
        }
        return { status: err.status, ...(err.code ? { code: err.code } : {}), message: err.message };
    };

    // Streamed, the answer's text comes as `text` events while it is written, with a `tool-result` event for each
    // result of a shown tool, then the same answer as without stream in a `result` event, or an `error` event: the loop
    // of the front action runs on each of them.
    if (__wwstream) {
        return streamSSE(c, async stream => {
            try {
                const result = await runAgent({
                    ...input,
                    onText: text => stream.writeSSE({ event: 'text', data: JSON.stringify(text) }),
                    onToolResult: toolResult =>
                        stream.writeSSE({ event: 'tool-result', data: JSON.stringify(toolResult) }),
                });
                await stream.writeSSE({ event: 'result', data: JSON.stringify(answerOf(result)) });
            } catch (err) {
                await stream.writeSSE({ event: 'error', data: JSON.stringify(errorOf(err)) });
            }
        });
    }
    try {
        return c.json(answerOf(await runAgent(input)));
    } catch (err) {
        const error = errorOf(err);
        return c.json({ error }, error.status);
    }
};

// What the AI reads of a Test tab conversation: who said what and every tool call, without provider metadata.
const toConversation = messages =>
    messages.map(message => ({
        role: message.role,
        text: message.parts
            .filter(part => part.type === 'text')
            .map(part => part.text)
            .join('\n\n'),
        toolCalls: message.parts
            .filter(part => part.type.startsWith('tool-'))
            .map(part => ({
                tool: part.title || part.type.slice('tool-'.length),
                input: part.input,
                ...(part.state === 'output-error' ? { error: part.errorText } : { output: part.output }),
            })),
    }));

// Debug chat for the Test tab: same run, streamed as an AI SDK UI message stream.
export const chatDebugAgent = async c => {
    const { streamAgent } = await loadAgentRuntime();
    const {
        agentId,
        conversationId,
        message,
        files,
        approvals,
        auth,
        socketId = null,
        editorUserId = null,
    } = await c.req.json().catch(() => ({}));
    if (!agentId) return c.json({ error: { status: 400, message: 'agentId is required' } }, 400);

    if (auth && Object.keys(auth).length) {
        try {
            await applyDebugAuth(c, auth);
        } catch (err) {
            return c.json(
                { error: { name: 'MockAuthError', message: err?.message || 'Failed to run as the requested user.' } },
                400
            );
        }
    }

    const caller = { user: c.get('user'), session: c.get('session'), isAuthenticated: !!c.get('user') };
    try {
        return await streamAgent({
            agentId,
            conversationId,
            message,
            files,
            approvals,
            auth: caller,
            env: c.req.header('ww-editor-env') || 'editor',
            socketId,
            editorUserId,
            signal: c.req.raw.signal,
            honoContext: c,
            source: 'test',
            onFinish: ({ runId, messages }) =>
                wewebService.saveAgentTestLog(
                    { agentId, runId, auth: { user: caller.user }, conversation: toConversation(messages) },
                    getCookie(c, 'ww-access-token')
                ),
        });
    } catch (err) {
        const status = err instanceof HTTPException ? err.status : 500;
        return c.json(
            { error: { name: err?.name, status, ...(err?.code ? { code: err.code } : {}), message: err?.message } },
            status
        );
    }
};

const ENVS = ['editor', 'staging', 'production'];
const envOf = c => (ENVS.includes(c.req.query('env')) ? c.req.query('env') : 'editor');

const storageErrorResponse = (c, err) => {
    const status = err instanceof HTTPException ? err.status : 500;
    return c.json({ error: { status, ...(err?.code ? { code: err.code } : {}), message: err?.message } }, status);
};

// The conversations of an agent in one environment, newest first, for the editor's explorer.
export const listDebugConversations = async c => {
    try {
        const conversations = await listConversations(
            {
                agentId: c.req.query('agentId') || null,
                userId: c.req.query('userId') || null,
                before: c.req.query('before') || null,
                limit: Math.min(Number(c.req.query('limit')) || 50, 200),
            },
            envOf(c)
        );
        return c.json(conversations);
    } catch (err) {
        return storageErrorResponse(c, err);
    }
};

// A stored conversation with its runs and approvals: the Test tab reads what the agent said after an approval.
export const getDebugConversation = async c => {
    try {
        const conversation = await getConversation(c.req.param('id'), envOf(c));
        if (!conversation) return c.json({ error: { status: 404, message: 'This conversation does not exist.' } }, 404);
        return c.json(conversation);
    } catch (err) {
        return storageErrorResponse(c, err);
    }
};
