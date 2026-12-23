import { setTimeout as sleep } from 'node:timers/promises';
import { integrationRuntime } from '../integrations/catalog.ts';
import { runInBackground } from '../services/backgroundWork.service.ts';
import { answerApproval, finishApproval, getApproval, requestChanges, type AgentApproval } from './storage.ts';

// The user may be talking to the agent when the answer comes: it waits for their turn to end.
const BUSY_RETRY_MS = 60000;

type ApprovalDelivery = NonNullable<AgentApproval['deliveries']>[number];

/** What became of an approval, in words, for the messages that asked for it. */
export function approvalOutcome(approval: AgentApproval) {
    if (approval.status === 'expired') return 'Too late: the approval expired, the call did not run.';
    const { approver } = approval;
    const by = typeof approver?.name === 'string' ? ` by ${approver.name}` : '';
    const via = approver?.slackUserId
        ? ' via Slack'
        : approver?.telegramUserId
          ? ' via Telegram'
          : approver?.whatsappNumber
            ? ' via WhatsApp'
            : '';
    // The note can be long: the messages it rewrites have a size limit (4096 characters on Telegram).
    const note = approval.note?.length > 300 ? `${approval.note.slice(0, 300)}…` : approval.note;
    if (approval.status === 'changes_requested') return `✏️ Changes requested${by}${via}: "${note}"`;
    return `${approval.status === 'denied' ? '❌ Denied' : '✅ Approved'}${by}${via}`;
}

/** Runs the approved call, then tells the agent how it went in the conversation it was asked from, as the app. */
async function carryOn(approval: AgentApproval) {
    // Loaded on use, like the routes: the agent runtime and its AI SDK stay out of the server's cold start.
    const { requesterAuth, runAgent, runApprovedCall } = await import('./agent.ts');
    const call = `The call to ${approval.tool_title || approval.tool_name} that waited for an approval (${approval.why})`;
    const by = typeof approval.approver?.name === 'string' ? ` by ${approval.approver.name}` : '';
    const note = approval.note ? ` Their note: "${approval.note}".` : '';
    let event: string;
    if (approval.status === 'approved') {
        let result: unknown;
        let failure: string | null = null;
        // Only the call itself: an error once it has run must not record it as failed.
        try {
            result = (await runApprovedCall(approval)) ?? null;
        } catch (error) {
            failure = error instanceof Error ? error.message : String(error);
        }
        if (failure === null) {
            await finishApproval(approval.id, { status: 'executed', result, error: null });
            event = `${call} was approved${by} and has run.${note} Its result: ${JSON.stringify(result)}. Carry on with what depended on it, and tell the user.`;
        } else {
            await finishApproval(approval.id, { status: 'failed', result: null, error: failure });
            event = `${call} was approved${by}, but it failed: ${failure}. Tell the user.`;
        }
    } else if (approval.status === 'denied') {
        event = `${call} was denied${by}.${note} It did not run: tell the user, and do not try it again.`;
    } else if (approval.status === 'changes_requested') {
        event = `${call} was not approved yet${by}: they asked for these changes: "${approval.note}". It did not run. Make the call again with these changes now: it will be asked for approval again. If you cannot make them, say why instead of making the call.`;
    } else {
        event = `${call} got no answer before its deadline and did not run. Tell the user.`;
    }

    const deadline = Date.now() + BUSY_RETRY_MS;
    for (;;) {
        try {
            return await runAgent({
                agentId: approval.agent_id,
                conversationId: approval.conversation_id,
                appEvent: { text: event, approvalId: approval.id },
                auth: requesterAuth(approval.requester),
                chatApp: approval.requester?.chatApp,
                env: approval.env ?? undefined,
                source: approval.source as 'chat' | 'workflow' | 'test' | 'slack',
            });
        } catch (error) {
            if (error?.code !== 'AGENTS_CONVERSATION_BUSY' || Date.now() > deadline) throw error;
            await sleep(3000);
        }
    }
}

/**
 * Records an answer to an approval asked outside the conversation. Only the first one counts: it runs the call, if approved,
 * and resumes the agent in the background. Returns the approval as it now stands.
 */
export async function answerOutsideApproval(
    approvalId: string,
    answer: { approved: boolean; changes?: boolean; approver?: Record<string, unknown> | null; note?: string | null },
    /** The message answered from: the request must have been sent there, and its channel rewrites it itself. */
    answeredFrom?: (delivery: ApprovalDelivery) => boolean
) {
    // The third answer: not approved yet, the agent makes the call again with the changes in the note.
    if (answer.changes && !answer.note?.trim()) throw new Error('Say what should change');
    // A Supabase keeps the approvals of every environment in one schema: a request asked in another environment (a test
    // in the editor, answered from a bot also wired to production) is not this server's to run, the editor's included,
    // which would run it with the agent as it is in the editor.
    const asked = await getApproval(approvalId);
    if (!asked || (asked.env && asked.env !== process.env.ENV)) return null;
    // An answer from a channel counts from a message the request was sent to: a bot's text can be repeated anywhere.
    if (answeredFrom && !(asked.deliveries || []).some(answeredFrom)) return null;
    const approval = answer.changes
        ? await requestChanges(approvalId, { approver: answer.approver ?? null, note: answer.note.trim() })
        : await answerApproval(approvalId, {
              approved: answer.approved,
              approver: answer.approver ?? null,
              note: answer.note || null,
          });
    if (approval?.answered) {
        runInBackground(carryOn(approval));
        // The other messages that asked for it stop offering to answer.
        const others = (approval.deliveries || []).filter(delivery => !answeredFrom?.(delivery));
        runInBackground(
            Promise.all(
                others.map(async delivery => {
                    try {
                        const update = await integrationRuntime.resolveApprovalUpdate(delivery.kind);
                        await update?.(delivery, approval);
                    } catch (error) {
                        console.error(error);
                    }
                })
            )
        );
    }
    return approval;
}

/** The request a "Send approval request" action posts: the trigger's, or the one it is given. */
export async function approvalToSend(approvalId: unknown) {
    if (!approvalId) {
        throw new Error(
            'No approval request to send: run this action on "On AI agent external approval requested", or give it an approvalId.'
        );
    }
    const approval = await getApproval(String(approvalId));
    if (!approval) {
        throw new Error(
            `No approval request ${approvalId}: test this action with a real request, such as one runAgent lists in approvalsOutside.`
        );
    }
    return approval;
}

/** The values of a held call, one per line for whoever is asked: text as is, anything nested as JSON. */
export const approvalValues = (approval: AgentApproval) =>
    Object.entries(approval.input || {}).map(([name, value]) => {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        return { name, value: text.length > 500 ? `${text.slice(0, 500)}…` : text };
    });
