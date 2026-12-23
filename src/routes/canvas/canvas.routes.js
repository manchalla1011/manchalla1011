import { Hono } from 'hono';
import { ensureWWAuth } from '../../middlewares/weweb.middlewares.js';
import { sessionMiddleware } from '../../middlewares/auth.middlewares.js';
import { loadEditorRuntime } from '../../middlewares/editorRuntime.middlewares.ts';
import { executeCanvasWorkflow } from '../workflows/workflows.controllers.js';
import { fetchCanvasTableView } from '../tableViews/tableViews.controllers.js';
import { similarityBodyLimit } from '../tableViews/tableViews.routes.js';
import { issueCanvasSession, requireCanvasSession, loadCanvasIdentity, readCanvasProfile } from './session.js';
import { runAppAgent } from '../agents/agents.controllers.js';
import { answerApprovalLink, readApprovalLink } from '../agents/approvals.routes.ts';
import { confirmSignedUploadUrl } from '../storage/storage.controllers.ts';

export const canvasSessions = new Hono().post('/', ensureWWAuth, loadEditorRuntime, sessionMiddleware, issueCanvasSession);
export const canvasData = new Hono();
canvasData.use('*', requireCanvasSession, loadEditorRuntime, loadCanvasIdentity);
canvasData.get('/profile', readCanvasProfile);
canvasData.get('/table-views/:tableViewId', fetchCanvasTableView);
canvasData.post('/table-views/:tableViewId', similarityBodyLimit, fetchCanvasTableView);
canvasData.on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/workflows/:workflowId', executeCanvasWorkflow);
// The app's front actions that call its editor server, as before isolation, with the selected app user.
canvasData.post('/agents/:agentId/run', runAppAgent);
canvasData.get('/agent-approvals/:id', readApprovalLink);
canvasData.post('/agent-approvals/:id', answerApprovalLink);
canvasData.patch('/storage/files/signed-url/upload/confirm', confirmSignedUploadUrl);
canvasData.all('*', c => c.notFound());
