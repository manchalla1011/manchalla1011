import { WebClient } from '@slack/web-api';
import type { Context as HonoContext } from 'hono';
import AGENTS from '../../data/agents.json' with { type: 'json' };
import wewebService from '../../services/weweb.service.js';
import { runInBackground } from '../../services/backgroundWork.service.ts';
import { getConnections, resolveConnectionConfig } from '../../services/connection.service.js';
import { channelConversation, type AgentChannel } from '../../agents/storage.ts';
import { fileKind } from '../../agents/files.ts';
import { EVERY_CALL } from '../../agents/limits.ts';
import {
    authorLabel,
    chatAppMessage,
    type AgentChatApp,
    type ChatAppAuthor,
    type ThreadAnswer,
} from '../../agents/channels.ts';
import type { AgentDefinition } from '../../agents/agent.ts';
import { signingConnection } from './slack.signature.ts';

// The agent's limit for the files of a message (agents/files.ts): bigger ones are refused before they are downloaded.
const MAX_FILES_BYTES = 3 * 1024 * 1024;
// What the agent reads of a thread: the last messages, within what is left of the agent's message length.
const EARLIER_MESSAGES = 50;
const EARLIER_LENGTH = 20000;
// The agent's default message length (agents/agent.ts), when it sets none.
const MAX_MESSAGE_LENGTH = 32000;
// A markdown block holds 12 000 characters at most.
const MAX_BLOCK_LENGTH = 11000;
const THREAD_ACTION = /^ww_agent_thread:(approve|deny)$/;
const SLACK_FILES = 'https://files.slack.com/';

type SlackConnection = { id: string; config: { botToken?: string } };
type SlackFile = { name?: string; mimetype?: string; size?: number; url_private_download?: string };
type SlackMessage = {
    type?: string;
    subtype?: string;
    bot_id?: string;
    user?: string;
    username?: string;
    bot_profile?: { name?: string };
    text?: string;
    ts: string;
    thread_ts?: string;
    channel: string;
    channel_type?: string;
    files?: SlackFile[];
};

// Loaded on use, like the routes: the agent runtime and its AI SDK stay out of the server's cold start.
const loadAgentRuntime = () => import('../../agents/agent.ts');

/** The agent a Slack connection answers for: one bot, one agent. The editor reads the agents live. */
async function botAgent(connectionId: string): Promise<AgentDefinition | null> {
    if (process.env.ENV === 'editor') return wewebService.getAgentByChannel('slack', connectionId);
    return (
        (Object.values(AGENTS) as AgentDefinition[]).find(agent =>
            agent.config?.channels?.some(channel => channel.kind === 'slack' && channel.connectionId === connectionId)
        ) || null
    );
}

/** The messages the bot answers: a mention in a channel, any message in a direct message. Never a bot's own. */
function messageToAnswer(event: SlackMessage | undefined) {
    if (!event || event.bot_id || (event.subtype && event.subtype !== 'file_share')) return null;
    const direct = event.channel_type === 'im' || event.channel?.startsWith('D');
    if (event.type === 'app_mention' && !direct) return event;
    if (event.type === 'message' && event.channel_type === 'im') return event;
    return null;
}

const botUsers = new Map<string, Promise<string | undefined>>();
const people = new Map<string, Promise<ChatAppAuthor>>();

/** Who a Slack user is: their name, and their email when the app may read it (users:read.email). */
function slackPerson(client: WebClient, userId: string) {
    if (!people.has(userId)) {
        people.set(
            userId,
            client.users
                .info({ user: userId })
                .then(({ user }) => ({
                    id: userId,
                    name: user?.profile?.real_name || user?.profile?.display_name || user?.name || null,
                    email: user?.profile?.email || null,
                }))
                .catch(() => ({ id: userId, name: null, email: null }))
        );
    }
    return people.get(userId);
}

/** The text as people read it: the bot's own mention dropped, the others with names. */
async function readableText(client: WebClient, text: string, botUserId?: string) {
    const ids = [...new Set([...text.matchAll(/<@([A-Z0-9]+)>/g)].map(match => match[1]))];
    const names = new Map(
        await Promise.all(
            ids.map(async id => [id, id === botUserId ? '' : `@${(await slackPerson(client, id)).name || id}`] as const)
        )
    );
    return text.replace(/<@([A-Z0-9]+)>/g, (_, id) => names.get(id)).trim();
}

/**
 * What was said in the thread since the bot last answered there, or since it started when it never did (its first
 * mention, or a first run that failed), oldest first. The bot's own messages are already in the conversation.
 */
async function earlierMessages(client: WebClient, event: SlackMessage, botUserId: string | undefined, budget: number) {
    const { messages = [] } = await client.conversations.replies({
        channel: event.channel,
        ts: event.thread_ts,
        limit: 1000,
    });
    const before = (messages as SlackMessage[]).filter(message => Number(message.ts) < Number(event.ts));
    const isBot = (message: SlackMessage) => !!botUserId && message.user === botUserId;
    const lastAnswer = before.findLastIndex(message => isBot(message) && !message.text?.startsWith(':warning:'));
    const earlier = [];
    let length = 0;
    for (const message of before
        .slice(lastAnswer + 1)
        .filter(message => !isBot(message))
        .slice(-EARLIER_MESSAGES)
        .reverse()) {
        const author = message.user
            ? await slackPerson(client, message.user)
            : {
                  id: message.bot_id || 'bot',
                  name: message.bot_profile?.name || message.username || 'A bot',
                  email: null,
              };
        const text = await readableText(client, message.text || '', botUserId);
        // As the agent reads it: who wrote it, then the text (agents/channels.ts chatAppMessage).
        length += authorLabel(author).length + text.length + 3;
        if (length > budget) break;
        earlier.unshift({ author, text, files: message.files || [] });
    }
    return earlier;
}

/** A file of a message: only Slack's file host gets the bot's key, and it is read up to the agent's limit. */
async function download(token: string, file: SlackFile) {
    if (!file.url_private_download?.startsWith(SLACK_FILES))
        throw new Error(`Could not read the file ${file.name} from Slack`);
    const response = await fetch(file.url_private_download, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok || !response.body) throw new Error(`Could not read the file ${file.name} from Slack`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > MAX_FILES_BYTES) {
            await response.body.cancel().catch(() => null);
            throw new Error('The files of this message are over 3 MB: send smaller ones.');
        }
        chunks.push(chunk);
    }
    return { name: file.name, mimeType: file.mimetype, base64: Buffer.concat(chunks).toString('base64') };
}

/**
 * The files the agent reads: all those of the message, which it accepts or refuses in words; those of the earlier
 * messages only when it reads their kind and they fit.
 */
async function filesToSend(token: string, sent: SlackFile[], earlier: SlackFile[], agent: AgentDefinition) {
    sent = sent.filter(file => file.url_private_download);
    let size = sent.reduce((total, file) => total + (file.size || 0), 0);
    if (size > MAX_FILES_BYTES) throw new Error('The files of this message are over 3 MB: send smaller ones.');
    const settings = agent.config.files;
    const readable = earlier.filter(file => {
        const kind = file.mimetype ? fileKind(file.mimetype) : null;
        if (!file.url_private_download || !kind || !settings?.enabled || !settings.types?.includes(kind)) return false;
        if (size + (file.size || 0) > MAX_FILES_BYTES) {
            return false;
        }
        size += file.size || 0;
        return true;
    });
    return Promise.all([...readable, ...sent].map(file => download(token, file)));
}

/**
 * The bot's message in the thread while the agent works: what it is doing, then its answer in its place. Nothing
 * stays shown once it answered or failed.
 */
async function threadStatus(client: WebClient, thread: AgentChannel) {
    const channel = thread.channel as string;
    const threadTs = thread.threadTs as string;
    const posted = await client.chat.postMessage({ channel, thread_ts: threadTs, text: '_Thinking…_' });
    let shown = '_Thinking…_';
    let last: Promise<unknown> = Promise.resolve();
    return {
        show(text: string) {
            if (text === shown) return;
            shown = text;
            // In order, and a failed update only loses a status.
            last = last.then(() => client.chat.update({ channel, ts: posted.ts, text }).catch(() => null));
        },
        async finish(answer: ThreadAnswer) {
            await last;
            await postAnswer(client, thread, answer, posted.ts);
        },
    };
}

// What the agent writes never notifies a whole channel or user group, even when it repeats a message that did: only a
// workflow's "Send message" may. A zero-width space keeps the text as it reads; an address like support@here.com stays.
const BROADCAST =
    /<!(channel|here|everyone|group)(?:\|[^>]*)?>|<!subteam\^[^|>]*(?:\|@?([^>]*))?>|(^|\s)@(channel|here|everyone)\b/gi;

/** Slack reads standard Markdown in a markdown block; a long answer goes in several messages. */
function answerParts(text: string) {
    const parts = [];
    const quiet = text.replace(BROADCAST, (_, tag, group, before, word) =>
        tag ? `@\u200B${tag}` : word ? `${before}@\u200B${word}` : `@\u200B${group || 'group'}`
    );
    for (let rest = quiet; rest;) {
        const cut = rest.length <= MAX_BLOCK_LENGTH ? rest.length : rest.lastIndexOf('\n', MAX_BLOCK_LENGTH);
        const end = cut > 0 ? cut : MAX_BLOCK_LENGTH;
        parts.push(rest.slice(0, end));
        rest = rest.slice(end).trimStart();
    }
    return parts;
}

const escapeMrkdwn = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The calls the agent waits for in the thread, with Approve and Deny for the person who asked. */
function approvalMessage(answer: ThreadAnswer, conversationId: string, askedBy?: string) {
    const calls = answer.approvals.map(approval => {
        const values = Object.entries((approval.input as Record<string, unknown>) || {})
            .map(
                ([name, value]) =>
                    `*${escapeMrkdwn(name)}*  ${escapeMrkdwn(typeof value === 'string' ? value : JSON.stringify(value))}`
            )
            .join('\n');
        const text = `*Approval needed* · ${escapeMrkdwn(approval.tool)}${approval.why && approval.why !== EVERY_CALL ? `\n${escapeMrkdwn(approval.why)}` : ''}${values ? `\n${values}` : ''}`;
        // A section holds 3000 characters at most.
        return {
            type: 'section',
            text: { type: 'mrkdwn', text: text.length > 2900 ? `${text.slice(0, 2900)}…` : text },
        };
    });
    // Slack gives the value back as is: it says which conversation and calls a click answers, and who may click.
    const value = JSON.stringify({
        c: conversationId,
        a: answer.approvals.map(approval => approval.approvalId),
        u: askedBy,
    });
    return {
        text: `Approval needed: ${answer.approvals.map(approval => approval.tool).join(', ')}`,
        blocks: [
            ...calls,
            {
                type: 'actions',
                elements: [
                    {
                        type: 'button',
                        style: 'primary',
                        text: { type: 'plain_text', text: 'Approve' },
                        action_id: 'ww_agent_thread:approve',
                        value,
                    },
                    {
                        type: 'button',
                        style: 'danger',
                        text: { type: 'plain_text', text: 'Deny' },
                        action_id: 'ww_agent_thread:deny',
                        value,
                    },
                ],
            },
            ...(askedBy
                ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: `Only <@${askedBy}> can answer.` }] }]
                : []),
        ],
    };
}

/** Posts what a run left to say in its thread, in place of the status message when there is one. */
async function postAnswer(client: WebClient, thread: AgentChannel, answer: ThreadAnswer, statusTs?: string) {
    const channel = thread.channel as string;
    const threadTs = thread.threadTs as string;
    const messages = answer.error
        ? [{ text: `:warning: ${answer.error}` }]
        : answerParts(answer.text).map(part => ({ text: part, blocks: [{ type: 'markdown', text: part }] }));
    if (statusTs) {
        const [first, ...rest] = messages;
        if (first) await client.chat.update({ channel, ts: statusTs, ...first });
        else await client.chat.delete({ channel, ts: statusTs });
        messages.splice(0, messages.length, ...rest);
    }
    for (const message of messages) await client.chat.postMessage({ channel, thread_ts: threadTs, ...message });
    if (!answer.error && answer.approvals.length) {
        await client.chat.postMessage({
            channel,
            thread_ts: threadTs,
            ...approvalMessage(answer, answer.conversationId, answer.askedBy),
        });
    }
}

const errorText = (error: any) => {
    if (error?.code === 'AGENTS_CONVERSATION_BUSY') {
        return "I'm still working on your previous message in this thread: send this one again once I've answered.";
    }
    if (error?.data?.error === 'missing_scope') {
        return `This Slack app misses the ${error.data.needed} permission: add it in the app's settings on Slack, or create the app again from the Slack connection in WeWeb.`;
    }
    // Written for whoever reads it (a refused file, a model to set up, a storage to update); any other stays in the logs.
    if (error?.status || error?.message?.startsWith('The files of this message')) return error.message;
    console.error(error);
    return 'Something went wrong: I could not answer.';
};

/** Runs the agent on a thread's message and answers there, with a status while it works. */
async function runInThread(
    client: WebClient,
    agentId: string,
    thread: AgentChannel,
    chatApp: AgentChatApp,
    prepare: () => Promise<{ conversationId: string; message?: string; files?: unknown[]; approvals?: any[] }>
) {
    const status = await threadStatus(client, thread);
    let answer: ThreadAnswer;
    try {
        const { runAgent } = await loadAgentRuntime();
        const input = await prepare();
        const result = await runAgent({
            agentId,
            ...input,
            auth: { user: null, session: null, isAuthenticated: false },
            env: process.env.ENV,
            source: 'slack',
            chatApp,
            onToolCall: ({ title }) => status.show(`_${title}…_`),
        });
        answer = {
            conversationId: result.conversationId,
            text: result.text,
            approvals: result.approvalsInConversation,
            askedBy: chatApp.author.id,
        };
    } catch (error) {
        answer = { conversationId: null, text: '', approvals: [], error: errorText(error) };
    }
    // Out of the try: a post that fails half way must not replace the answer shown with an error.
    await status.finish(answer).catch(error => console.error(error));
}

async function answerMessage(connection: SlackConnection, teamId: string, event: SlackMessage) {
    const agent = await botAgent(connection.id);
    // A bot no agent answers through yet: its events are not this server's to answer.
    if (!agent) return;
    const token = connection.config.botToken;
    const client = new WebClient(token);
    if (!botUsers.has(token))
        botUsers.set(
            token,
            client.auth.test().then(auth => auth.user_id as string)
        );
    const botUserId = await botUsers.get(token).catch(() => undefined);
    const threadTs = event.thread_ts || event.ts;
    const thread: AgentChannel = {
        kind: 'slack',
        connectionId: connection.id,
        key: `${teamId}:${event.channel}:${threadTs}`,
        channel: event.channel,
        threadTs,
    };
    const direct = event.channel_type === 'im' || event.channel.startsWith('D');
    const author = await slackPerson(client, event.user);
    const chatApp: AgentChatApp = { thread, author, label: 'Slack', direct };

    await runInThread(client, agent.id, thread, chatApp, async () => {
        const { conversationId } = await channelConversation({
            agentId: agent.id,
            channel: thread,
            source: 'slack',
        });
        const text = await readableText(client, event.text || '', botUserId);
        // The agent reads what was said in the thread since it last answered, within its message length.
        // The agent's rule (agents/agent.ts): null for no limit, a positive whole number, the default otherwise.
        const setLength = agent.config.run?.maxMessageLength;
        const maxLength =
            setLength === null
                ? Infinity
                : Number.isInteger(setLength) && setLength > 0
                  ? setLength
                  : MAX_MESSAGE_LENGTH;
        const budget = Math.min(EARLIER_LENGTH, maxLength - text.length - 1000);
        const earlier = event.thread_ts && budget > 0 ? await earlierMessages(client, event, botUserId, budget) : [];
        const files = await filesToSend(
            token,
            event.files || [],
            earlier.flatMap(message => message.files),
            agent
        );
        return { conversationId, message: chatAppMessage(author, text, earlier), files };
    });
}

/**
 * Approve or Deny on the calls an agent waits for in a thread: only the person who asked answers, and the agent goes
 * on in the thread. Returns whether the click was one of those.
 */
export function answerFromThread(payload: any, connection: SlackConnection) {
    const action = payload.actions?.[0];
    const match = payload.type === 'block_actions' && action?.action_id?.match(THREAD_ACTION);
    if (!match) return false;
    runInBackground(
        (async () => {
            const { c: conversationId, a: approvalIds, u: askedBy } = JSON.parse(action.value);
            const respond = (body: Record<string, unknown>) =>
                fetch(payload.response_url, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                });
            if (askedBy && payload.user?.id !== askedBy) {
                await respond({
                    response_type: 'ephemeral',
                    replace_original: false,
                    text: `Only <@${askedBy}>, who asked, can answer this.`,
                });
                return;
            }
            const approved = match[1] === 'approve';
            const outcome = `${approved ? ':white_check_mark: Approved' : ':x: Denied'} by <@${payload.user?.id}>`;
            const blocks = (payload.message?.blocks || []).filter(
                block => !['actions', 'context'].includes(block.type)
            );
            await respond({
                replace_original: true,
                text: outcome,
                blocks: [...blocks, { type: 'context', elements: [{ type: 'mrkdwn', text: outcome }] }],
            });

            const agent = await botAgent(connection.id);
            if (!agent) return;
            const client = new WebClient(connection.config.botToken);
            const channel = payload.container?.channel_id || payload.channel?.id;
            const threadTs = payload.message?.thread_ts || payload.container?.message_ts;
            const thread: AgentChannel = {
                kind: 'slack',
                connectionId: connection.id,
                key: `${payload.team?.id}:${channel}:${threadTs}`,
                channel,
                threadTs,
            };
            const chatApp: AgentChatApp = {
                thread,
                author: await slackPerson(client, payload.user.id),
                label: 'Slack',
                direct: channel.startsWith('D'),
            };
            await runInThread(client, agent.id, thread, chatApp, async () => ({
                conversationId,
                approvals: approvalIds.map(approvalId => ({ approvalId, approved })),
            }));
        })()
    );
    return true;
}

export const chatAppAnswers = Object.freeze({
    slack: (thread: AgentChannel, answer: ThreadAnswer) => {
        const token = resolveConnectionConfig(getConnections()[thread.connectionId]?.config)?.botToken;
        return postAnswer(new WebClient(token), thread, answer);
    },
});

// The Request URL of the Slack app's Event Subscriptions. Slack waits 3 seconds at most and sends an event again
// without an answer: the agent answers in the background.
export const http = [
    {
        audience: 'public',
        methods: ['POST'],
        path: '/ww/slack/events',
        handler: async (c: HonoContext) => {
            const body = await c.req.text();
            let payload: any;
            try {
                payload = JSON.parse(body);
            } catch {
                return c.text('', 400);
            }
            // Slack checks the URL as soon as the app is created, before its signing secret is in the connection.
            if (payload.type === 'url_verification') return c.json({ challenge: payload.challenge });
            const connection = signingConnection(c, body);
            if (!connection) return c.text('', 401);
            // A retry after a slow answer: the first delivery is already being answered. One refused (signature, server error) is not.
            if (c.req.header('x-slack-retry-reason') === 'http_timeout') return c.body(null, 200);
            const event = messageToAnswer(payload.event);
            if (event) runInBackground(answerMessage(connection, payload.team_id, event));
            return c.body(null, 200);
        },
    },
];
