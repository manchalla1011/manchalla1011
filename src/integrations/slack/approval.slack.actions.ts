import { WebClient } from '@slack/web-api';
import type { Context as HonoContext } from 'hono';
import { addApprovalDelivery, approvalDeadline, getApproval, type AgentApproval } from '../../agents/storage.ts';
import {
    answerOutsideApproval,
    approvalToSend,
    approvalOutcome,
    approvalValues,
} from '../../agents/approvals.ts';
import { runInBackground } from '../../services/backgroundWork.service.ts';
import { getConnections, resolveConnectionConfig } from '../../services/connection.service.js';
import { signingConnection } from './slack.signature.ts';
import { answerFromThread } from './agent.slack.ts';

const ACTION_ID = /^ww_agent_approval:(approve|deny|changes)$/;
// The window "Request changes" opens, where the approver writes the changes.
const CHANGES_VIEW = 'ww_agent_approval_changes';

const escapeMrkdwn = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type ButtonOptions = { pageUrl?: string | null; allowChanges?: boolean };

/** The request, with its buttons until an outcome replaces them, and the link to the approval page of the app if any. */
function approvalBlocks(approval: AgentApproval, { outcome, ...buttons }: ButtonOptions & { outcome?: string } = {}) {
    const values = approvalValues(approval)
        .map(({ name, value }) => `*${escapeMrkdwn(name)}*  ${escapeMrkdwn(value)}`)
        .join('\n');
    const deadline = approvalDeadline(approval);
    return [
        {
            type: 'section',
            text: {
                type: 'mrkdwn',
                text: `*Approval needed* · ${escapeMrkdwn(approval.tool_title || approval.tool_name)}\n${escapeMrkdwn(approval.why || '')}`,
            },
        },
        {
            type: 'section',
            fields: [
                {
                    type: 'mrkdwn',
                    text: `*Asked by*\n${escapeMrkdwn(approval.requester?.email || approval.requester?.id || 'An anonymous user')}`,
                },
                ...(deadline ? [{ type: 'mrkdwn', text: `*Expires*\n${new Date(deadline).toUTCString()}` }] : []),
            ],
        },
        // A section holds 3000 characters at most.
        ...(values
            ? [
                  {
                      type: 'section',
                      text: { type: 'mrkdwn', text: values.length > 2900 ? `${values.slice(0, 2900)}…` : values },
                  },
              ]
            : []),
        ...(outcome
            ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: escapeMrkdwn(outcome) }] }]
            : buttonBlocks(approval, buttons)),
    ];
}

function buttonBlocks(approval: AgentApproval, { pageUrl, allowChanges }: ButtonOptions) {
    return [
        {
            type: 'actions',
            elements: [
                {
                    type: 'button',
                    style: 'primary',
                    text: { type: 'plain_text', text: 'Approve' },
                    action_id: 'ww_agent_approval:approve',
                    value: approval.id,
                },
                ...(allowChanges
                    ? [
                          {
                              type: 'button',
                              text: { type: 'plain_text', text: 'Request changes' },
                              action_id: 'ww_agent_approval:changes',
                              value: approval.id,
                          },
                      ]
                    : []),
                {
                    type: 'button',
                    style: 'danger',
                    text: { type: 'plain_text', text: 'Deny' },
                    action_id: 'ww_agent_approval:deny',
                    value: approval.id,
                },
            ],
        },
        // Without interactivity set up in the Slack app, the buttons do nothing: the page still answers.
        ...(pageUrl
            ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: `<${pageUrl}|Open the approval page>` }] }]
            : []),
    ];
}

export const approvalUpdates = Object.freeze({
    slack: (delivery, approval) => {
        const outcome = approvalOutcome(approval);
        return new WebClient(
            resolveConnectionConfig(getConnections()[delivery.connectionId]?.config)?.botToken
        ).chat.update({
            channel: delivery.channel as string,
            ts: delivery.ts as string,
            text: outcome,
            blocks: approvalBlocks(approval, { outcome }),
        });
    },
});

export const actions = Object.freeze({
    'slack/send-approval-request': async ({ args = {}, connectionId }: ActionParams & { connectionId?: string }, context: ActionContext) => {
            // In a workflow on "On AI agent external approval requested", the request of the trigger.
            const event = (context as any).event;
            const approvalId = args.approvalId || event?.approvalId;
            const approval = await approvalToSend(approvalId);
            const pageUrl = approvalId === event?.approvalId ? event?.url : null;

            const client = new WebClient(context.connection?.botToken);
            if (['dm', 'mpim'].includes(args._destination_type)) {
                const openResponse = await client.conversations.open({ users: args.users.join(',') });
                args.channel = openResponse.channel.id;
            }
            const posted = await client.chat.postMessage({
                channel: args.channel,
                text: `Approval needed: ${approval.tool_title || approval.tool_name} (${approval.why})`,
                blocks: approvalBlocks(approval, { pageUrl, allowChanges: args.allowChanges === true }),
                unfurl_links: false,
            });
            // Rewritten with the outcome when the approval is answered from elsewhere.
            await addApprovalDelivery(approval.id, {
                kind: 'slack',
                connectionId,
                channel: posted.channel,
                ts: posted.ts,
            }).catch(error => console.error(error));
            return posted;
        },
});

/** The window where the approver writes the changes; submitting it answers the approval. */
function changesView(approvalId: string) {
    return {
        type: 'modal' as const,
        callback_id: CHANGES_VIEW,
        private_metadata: approvalId,
        title: { type: 'plain_text' as const, text: 'Request changes' },
        submit: { type: 'plain_text' as const, text: 'Send to the agent' },
        close: { type: 'plain_text' as const, text: 'Cancel' },
        blocks: [
            {
                type: 'input',
                block_id: 'note',
                label: { type: 'plain_text', text: 'What should change?' },
                element: { type: 'plain_text_input', action_id: 'note', multiline: true, max_length: 1000 },
            },
        ],
    };
}

// The Request URL of the Slack app's Interactivity: a click on Approve or Deny answers the approval, and the message
// shows who answered; Request changes opens a window for the changes. Slack waits 3 seconds at most: the call and the
// agent's turn go on in the background.
export const http = [{ audience: 'public', methods: ['POST'], path: '/ww/slack/interactivity', handler: async (c: HonoContext) => {
    const body = await c.req.text();
    const connection = signingConnection(c, body);
    if (!connection) return c.text('', 401);

    const payload = JSON.parse(new URLSearchParams(body).get('payload') || '{}');
    const who = payload.user?.name || payload.user?.username || 'someone';
    if (payload.type === 'view_submission' && payload.view?.callback_id === CHANGES_VIEW) {
        // Every message that asked, this one included, is rewritten with the outcome.
        const answered = await answerOutsideApproval(payload.view.private_metadata, {
            approved: false,
            changes: true,
            approver: { name: who, slackUserId: payload.user?.id },
            note: payload.view.state?.values?.note?.note?.value || '',
        });
        if (answered?.answered) return c.body(null, 200);
        const error = answered
            ? `Already answered: ${answered.status}.`
            : 'This approval is not available here: it was deleted, or asked in another environment.';
        return c.json({ response_action: 'errors', errors: { note: error } });
    }

    const action = payload.actions?.[0];
    if (answerFromThread(payload, connection)) return c.body(null, 200);
    const match = action?.action_id?.match(ACTION_ID);
    if (payload.type !== 'block_actions' || !match) return c.body(null, 200);
    const fromThisMessage = delivery =>
        delivery.kind === 'slack' &&
        delivery.channel === payload.container?.channel_id &&
        delivery.ts === payload.container?.message_ts;
    if (match[1] === 'changes') {
        // The window answers without the message: it only opens from one the request was sent to.
        const asked = await getApproval(action.value);
        if (!(asked?.deliveries || []).some(fromThisMessage)) return c.body(null, 200);
        await new WebClient(connection.config.botToken).views.open({
            trigger_id: payload.trigger_id,
            view: changesView(action.value),
        });
        return c.body(null, 200);
    }

    const approved = match[1] === 'approve';
    const answered = await answerOutsideApproval(
        action.value,
        { approved, approver: { name: who, slackUserId: payload.user?.id }, note: null },
        fromThisMessage
    );
    const outcome = !answered
        ? 'This approval is not available here: it was deleted, or asked in another environment.'
        : !answered.answered
          ? `Already answered: ${answered.status}.`
          : answered.status === 'expired'
            ? 'Too late: the approval expired, the call did not run.'
            : `${approved ? ':white_check_mark: Approved' : ':x: Denied'} by <@${payload.user?.id}>`;
    const blocks = (payload.message?.blocks || []).filter(
        block => block.type !== 'actions' && block.type !== 'context'
    );
    runInBackground(
        fetch(payload.response_url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                replace_original: true,
                text: outcome,
                blocks: [...blocks, { type: 'context', elements: [{ type: 'mrkdwn', text: outcome }] }],
            }),
        })
    );
    return c.body(null, 200);
} }];
