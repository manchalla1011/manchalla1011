import { Hono } from 'hono';
import { ensureWWAuth } from '../../middlewares/weweb.middlewares.js';
import { sessionMiddleware } from '../../middlewares/auth.middlewares.js';
import {
    chatDebugAgent,
    getDebugConversation,
    listDebugConversations,
    runAppAgent,
    runDebugAgent,
} from './agents.controllers.js';

const app = new Hono();

app.use('*', sessionMiddleware);
if (process.env.ENV === 'editor') {
    app.post('/debug/run', ensureWWAuth, runDebugAgent);
    app.post('/debug/chat', ensureWWAuth, chatDebugAgent);
    app.get('/debug/conversations', ensureWWAuth, listDebugConversations);
    app.get('/debug/conversations/:id', ensureWWAuth, getDebugConversation);
    // Like the backend workflows, the editor's server only answers the editor.
    app.post('/:agentId/run', ensureWWAuth, runAppAgent);
} else {
    app.post('/:agentId/run', runAppAgent);
}

export default app;
