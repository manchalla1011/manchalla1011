import type { Context } from 'hono';
import { publicApp } from '../../integrations/registry.ts';
import { approvalDeadline, getApproval, type AgentApproval } from '../../agents/storage.ts';
import { answerOutsideApproval } from '../../agents/approvals.ts';
import { isApprovalToken } from '../../agents/approvalLink.ts';
import { sessionMiddleware } from '../../middlewares/auth.middlewares.js';

// What the approval page of the app reads and answers, through the "Agent approval" front actions, or another system
// with the token: the token is the credential.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Set by the session middleware when the caller is signed in to the app: then they are the approver.
type Env = { Variables: { user?: { id: string; email?: string; name?: string; roles?: string[] } } };

async function loadFromLink(c: Context<Env>, token: unknown) {
    const id = c.req.param('id');
    if (!UUID.test(id) || !isApprovalToken(id, token)) return null;
    return getApproval(id);
}

const isExpired = (approval: AgentApproval) =>
    approval.status === 'pending' && new Date(approval.expires_at) <= new Date();

const toJson = (approval: AgentApproval) => ({
    id: approval.id,
    status: isExpired(approval) ? 'expired' : approval.status,
    tool: approval.tool_title || approval.tool_name,
    why: approval.why,
    input: approval.input,
    requester: approval.requester ? { id: approval.requester.id, email: approval.requester.email } : null,
    expiresAt: approvalDeadline(approval),
    approver: approval.approver,
    note: approval.note,
});

const invalid = (c: Context) =>
    c.json({ error: { code: 'AGENTS_APPROVAL_LINK_INVALID', message: 'This approval link is not valid.' } }, 404);

export async function readApprovalLink(c: Context<Env>) {
    const approval = await loadFromLink(c, c.req.query('token'));
    if (!approval) return invalid(c);
    return c.json(toJson(approval));
}

export async function answerApprovalLink(c: Context<Env>) {
    const body: Record<string, unknown> = await c.req.json().catch(() => ({}));
    const approval = await loadFromLink(c, body.token);
    if (!approval) return invalid(c);

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
    const changes = body.changes === true;
    if (changes && !note) {
        const message = 'Say what should change in the note to request changes.';
        return c.json({ error: { code: 'AGENTS_APPROVAL_NOTE_REQUIRED', message } }, 400);
    }
    // Signed in, the approver is the user; the name given is kept as they wrote it.
    const user = c.get('user');
    const answered = await answerOutsideApproval(approval.id, {
        approved: body.approved === true,
        changes,
        approver: user
            ? { id: user.id, email: user.email ?? null, name: name || user.name || user.email || user.id }
            : name
              ? { name }
              : null,
        note: note || null,
    });
    if (!answered) return invalid(c);
    return c.json({ ...toJson(answered), answered: !!answered.answered });
}

publicApp.get('/ww/agent-approvals/:id', sessionMiddleware, readApprovalLink);
publicApp.post('/ww/agent-approvals/:id', sessionMiddleware, answerApprovalLink);
