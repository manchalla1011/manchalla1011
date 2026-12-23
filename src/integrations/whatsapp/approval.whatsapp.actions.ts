import {
    addApprovalDelivery,
    approvalDeadline,
    findApprovalByDelivery,
    getApproval,
    type AgentApproval,
} from '../../agents/storage.ts';
import {
    answerOutsideApproval,
    approvalToSend,
    approvalOutcome,
    approvalValues,
} from '../../agents/approvals.ts';
import { getConnections, resolveConnectionConfig } from '../../services/connection.service.js';
import AGENTS from '../../data/agents.json' with { type: 'json' };
import { postMessage } from './whatsapp.utils.ts';

// Within the 256 characters of a reply button: the approval and the answer.
const BUTTON_ID = /^ww_approval:([0-9a-f-]{36}):(approve|deny|changes)$/;

// WhatsApp names numbers in digits only; builders write them with "+", spaces or dashes.
const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

function approvalText(approval: AgentApproval) {
    const deadline = approvalDeadline(approval);
    const head = [
        `*${approval.tool_title || approval.tool_name}*`,
        approval.why || '',
        `*Asked by* ${approval.requester?.email || approval.requester?.id || 'An anonymous user'}`,
        ...(deadline ? [`*Expires* ${new Date(deadline).toUTCString()}`] : []),
    ];
    const values = approvalValues(approval).map(({ name, value }) => `*${name}* ${value}`);
    const text = [head.join('\n'), ...(values.length ? [values.join('\n')] : [])].join('\n\n');
    // The body of an interactive message holds 1024 characters at most.
    return text.length > 1024 ? `${text.slice(0, 1023)}…` : text;
}

const reply = (connection: ConnectionConfig, to: string, messageId: string, body: string) =>
    postMessage(connection, { to, type: 'text', text: { body }, context: { message_id: messageId } });

// A message of the bot cannot be edited: the outcome is sent in reply to each request it answers.
export const approvalUpdates = Object.freeze({
    whatsapp: (delivery, approval) =>
        reply(
            resolveConnectionConfig(getConnections()[delivery.connectionId]?.config),
            delivery.to as string,
            delivery.messageId as string,
            approvalOutcome(approval)
        ),
});

export const actions = Object.freeze({
    'whatsapp/send-approval-request': async ({ args = {}, connectionId }: ActionParams & { connectionId?: string }, context: ActionContext) => {
            // In a workflow on "On AI agent external approval requested", the request of the trigger.
            const approvalId = args.approvalId || (context as any).event?.approvalId;
            const approval = await approvalToSend(approvalId);
            const approvers = (Array.isArray(args.approvers) ? args.approvers : String(args.approvers ?? '').split(','))
                .map(digits)
                .filter(Boolean);
            if (!approvers.length) throw new Error('Give the phone number of at least one approver.');

            const buttons = [
                ['approve', 'Approve'],
                ['deny', 'Deny'],
                ...(args.allowChanges === true ? [['changes', 'Request changes']] : []),
            ];
            // One message per approver: only the number a request was sent to answers it.
            const sent = await Promise.allSettled(
                approvers.map(async to => {
                    const message = await postMessage(context.connection, {
                        to,
                        type: 'interactive',
                        interactive: {
                            type: 'button',
                            header: { type: 'text', text: 'Approval needed' },
                            body: { text: approvalText(approval) },
                            action: {
                                buttons: buttons.map(([answer, title]) => ({
                                    type: 'reply',
                                    reply: { id: `ww_approval:${approval.id}:${answer}`, title },
                                })),
                            },
                        },
                    });
                    await addApprovalDelivery(approval.id, {
                        kind: 'whatsapp',
                        connectionId,
                        to,
                        messageId: message.messages?.[0]?.id,
                    }).catch(error => console.error(error));
                    return message;
                })
            );
            const failed = sent.filter(result => result.status === 'rejected');
            if (failed.length === sent.length) throw (failed[0] as PromiseRejectedResult).reason;
            return sent.map((result, index) =>
                result.status === 'fulfilled'
                    ? { to: approvers[index], message: result.value }
                    : { to: approvers[index], error: result.reason }
            );
        },
});

const outcomeOf = (answered: (AgentApproval & { answered?: boolean }) | null, done: string) =>
    !answered
        ? 'This approval is not available here: it was deleted, or asked in another environment.'
        : !answered.answered
          ? `Already answered: ${answered.status}.`
          : answered.status === 'expired'
            ? 'Too late: the approval expired, the call did not run.'
            : done;

/**
 * A tap on a button of a request, or a reply to "What should change?", answers the approval. False for a message that
 * is neither: it goes on to the workflows.
 */
export async function answerFromWhatsApp(
    message: any,
    {
        connectionId,
        connection,
        senderName,
    }: { connectionId: string; connection: ConnectionConfig; senderName?: string }
) {
    const from = digits(message?.from);
    const who = senderName || from;
    const approver = { name: who, whatsappNumber: from };
    const sentTo = (to: unknown) => digits(to) === from;

    const tap = message?.type === 'interactive' ? message.interactive?.button_reply?.id?.match(BUTTON_ID) : null;
    if (tap) {
        const [, approvalId, answer] = tap;
        const tapped = message.context?.id;
        const approval = await getApproval(approvalId);
        const delivery = approval?.deliveries?.find(item => item.kind === 'whatsapp' && item.messageId === tapped);
        if (!approval || !delivery || !sentTo(delivery.to)) {
            await reply(connection, from, tapped, 'You cannot answer this request.');
            return true;
        }
        if (answer === 'changes') {
            // WhatsApp has no form: the approver replies to a message of the bot, found back from its id.
            const prompt = await reply(
                connection,
                from,
                tapped,
                '*What should change?* Reply to this message with the changes for the agent.'
            );
            await addApprovalDelivery(approvalId, {
                kind: 'whatsapp-changes',
                connectionId,
                to: from,
                messageId: prompt.messages?.[0]?.id,
            });
            return true;
        }
        const approved = answer === 'approve';
        const answered = await answerOutsideApproval(
            approvalId,
            { approved, approver, note: null },
            item => item.kind === 'whatsapp' && item.messageId === tapped
        );
        await reply(
            connection,
            from,
            tapped,
            outcomeOf(answered, `${approved ? '✅ Approved' : '❌ Denied'} by ${who}`)
        );
        return true;
    }

    const quoted = message?.type === 'text' ? message.context?.id : null;
    // A published app without agents has no approval to look for: no query, so the database stays asleep.
    if (!quoted || (process.env.ENV !== 'editor' && !Object.keys(AGENTS).length)) return false;
    // Any reply to the number goes through here: without the agents set up, it is not one of theirs.
    const approval = await findApprovalByDelivery({ kind: 'whatsapp-changes', messageId: quoted }).catch(() => null);
    const prompt = approval?.deliveries?.find(item => item.kind === 'whatsapp-changes' && item.messageId === quoted);
    if (!prompt) return false;
    if (!sentTo(prompt.to)) {
        await reply(connection, from, message.id, 'You cannot answer this request.');
        return true;
    }
    const note = String(message.text?.body || '')
        .trim()
        .slice(0, 1000);
    if (!note) return true;
    // The other approvers get the outcome; this one, the acknowledgment.
    const answered = await answerOutsideApproval(
        approval.id,
        { approved: false, changes: true, approver, note },
        item => item.kind === 'whatsapp' && sentTo(item.to)
    );
    await reply(connection, from, message.id, outcomeOf(answered, '✏️ Sent to the agent.'));
    return true;
}
