import { addApprovalDelivery, approvalDeadline, type AgentApproval } from '../../agents/storage.ts';
import {
    answerOutsideApproval,
    approvalToSend,
    approvalOutcome,
    approvalValues,
} from '../../agents/approvals.ts';
import { getConnections, resolveConnectionConfig } from '../../services/connection.service.js';
import AGENTS from '../../data/agents.json' with { type: 'json' };
import { callTelegram } from './telegram.utils.ts';

// Within the 64 bytes Telegram allows a button: the approval and the answer.
const CALLBACK_DATA = /^ww_approval:([0-9a-f-]{36}):(approve|deny|changes)$/;
// The bot's message the approver replies to with the changes: it names the request. Anchored on its whole text, so a
// message of the app's own bot that mentions a request stays the app's.
const CHANGES_PROMPT = /^What should change\?[\s\S]*\nRequest ([0-9a-f-]{36})$/;

const escapeHtml = (text: unknown) =>
    String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

function approvalText(approval: AgentApproval) {
    const deadline = approvalDeadline(approval);
    const head = [
        `<b>Approval needed</b> · ${escapeHtml(approval.tool_title || approval.tool_name)}`,
        escapeHtml(approval.why || ''),
        `<b>Asked by</b> ${escapeHtml(approval.requester?.email || approval.requester?.id || 'An anonymous user')}`,
        ...(deadline ? [`<b>Expires</b> ${new Date(deadline).toUTCString()}`] : []),
    ];
    // Telegram refuses a message past 4096 characters: the values that do not fit are cut, whole.
    const values: string[] = [];
    let length = 0;
    for (const { name, value } of approvalValues(approval)) {
        const line = `<b>${escapeHtml(name)}</b> ${escapeHtml(value)}`;
        length += line.length + 1;
        if (length > 3000) {
            values.push('…');
            break;
        }
        values.push(line);
    }
    return [head.join('\n'), ...(values.length ? [values.join('\n')] : [])].join('\n\n');
}

export const approvalUpdates = Object.freeze({
    telegram: (delivery, approval) =>
        callTelegram(
            resolveConnectionConfig(getConnections()[delivery.connectionId]?.config)?.botToken,
            'editMessageText',
            {
                chat_id: delivery.chatId,
                message_id: delivery.messageId,
                text: `${approvalText(approval)}\n\n${escapeHtml(approvalOutcome(approval))}`,
                parse_mode: 'HTML',
            }
        ),
});

export const actions = Object.freeze({
    'telegram/send-approval-request': async ({ args = {}, connectionId }: ActionParams & { connectionId?: string }, context: ActionContext) => {
            // In a workflow on "On AI agent external approval requested", the request of the trigger.
            const event = (context as any).event;
            const approvalId = args.approvalId || event?.approvalId;
            const approval = await approvalToSend(approvalId);
            const pageUrl = approvalId === event?.approvalId ? event?.url : null;

            // Anyone in the chat answers, by the buttons or the approval page.
            const botToken = context.connection?.botToken;
            const footer = pageUrl ? `<a href="${escapeHtml(pageUrl)}">Open the approval page</a>` : '';
            const message = await callTelegram(botToken, 'sendMessage', {
                chat_id: args.chat_id,
                text: [approvalText(approval), footer].filter(Boolean).join('\n\n'),
                parse_mode: 'HTML',
                link_preview_options: { is_disabled: true },
                reply_markup: {
                    inline_keyboard: [
                        [
                            { text: 'Approve', callback_data: `ww_approval:${approval.id}:approve` },
                            { text: 'Deny', callback_data: `ww_approval:${approval.id}:deny` },
                        ],
                        ...(args.allowChanges === true
                            ? [[{ text: 'Request changes', callback_data: `ww_approval:${approval.id}:changes` }]]
                            : []),
                    ],
                },
            });

            // Rewritten with the outcome when the approval is answered from elsewhere.
            await addApprovalDelivery(approval.id, {
                kind: 'telegram',
                connectionId,
                chatId: message.chat.id,
                messageId: message.message_id,
            }).catch(error => console.error(error));
            return message;
        },
});

/** A tap on Approve or Deny answers the approval, and the message shows who did. False for a tap that is not ours. */
export async function answerFromTelegram(callbackQuery: any, botToken: string) {
    const match = callbackQuery?.data?.match(CALLBACK_DATA);
    if (!match) return false;

    const { from, message } = callbackQuery;
    if (match[2] === 'changes') {
        // Telegram has no form: the approver replies to a message of the bot, which names the request.
        await callTelegram(botToken, 'answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: 'Reply with the changes you want.',
        });
        await callTelegram(botToken, 'sendMessage', {
            chat_id: message.chat.id,
            text: `<b>What should change?</b> Reply to this message with the changes for the agent.\nRequest <code>${match[1]}</code>`,
            parse_mode: 'HTML',
            reply_parameters: { message_id: message.message_id },
            reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'The changes you want' },
        });
        return true;
    }

    const approved = match[2] === 'approve';
    const who = nameOf(from);
    const answered = await answerOutsideApproval(
        match[1],
        { approved, approver: { name: who, telegramUserId: from?.id }, note: null },
        delivery =>
            delivery.kind === 'telegram' &&
            String(delivery.chatId) === String(message?.chat?.id) &&
            String(delivery.messageId) === String(message?.message_id)
    );
    const outcome = !answered
        ? 'This approval is not available here: it was deleted, or asked in another environment.'
        : !answered.answered
          ? `Already answered: ${answered.status}.`
          : answered.status === 'expired'
            ? 'Too late: the approval expired, the call did not run.'
            : `${approved ? '✅ Approved' : '❌ Denied'} by ${who}`;
    await callTelegram(botToken, 'answerCallbackQuery', { callback_query_id: callbackQuery.id, text: outcome });
    if (answered && message) {
        await callTelegram(botToken, 'editMessageText', {
            chat_id: message.chat.id,
            message_id: message.message_id,
            text: `${approvalText(answered)}\n\n${escapeHtml(outcome)}`,
            parse_mode: 'HTML',
        }).catch(() => null);
    }
    return true;
}

const nameOf = (from: any) =>
    [from?.first_name, from?.last_name].filter(Boolean).join(' ') || from?.username || 'someone';

/** A reply to the bot's "What should change?" asks for those changes. False for a message that is not one. */
export async function answerChangesFromTelegram(message: any, botToken: string) {
    const prompt = message?.reply_to_message;
    const match = prompt?.from?.is_bot ? prompt.text?.match(CHANGES_PROMPT) : null;
    // A published app without agents has no approval to look for: its replies go on to the workflows.
    if (!match || (process.env.ENV !== 'editor' && !Object.keys(AGENTS).length)) return false;

    const { from } = message;
    const note = String(message.text || '')
        .trim()
        .slice(0, 1000);
    if (!note) return true;

    // Every message that asked is rewritten with the outcome; the prompt says the changes went out.
    // Only in a chat the approval was sent to: the prompt's text alone could be repeated anywhere by the bot.
    const answered = await answerOutsideApproval(
        match[1],
        { approved: false, changes: true, approver: { name: nameOf(from), telegramUserId: from?.id }, note },
        delivery => delivery.kind === 'telegram' && String(delivery.chatId) === String(message.chat.id)
    ).catch(() => null);
    const outcome = !answered
        ? 'This approval is not available here: it was deleted, or asked in another environment.'
        : !answered.answered
          ? `Already answered: ${answered.status}.`
          : answered.status === 'expired'
            ? 'Too late: the approval expired, the call did not run.'
            : '✏️ Sent to the agent.';
    await callTelegram(botToken, 'editMessageText', {
        chat_id: message.chat.id,
        message_id: prompt.message_id,
        text: outcome,
    }).catch(() => null);
    return true;
}
