import pg from 'pg';
import { HTTPException } from 'hono/http-exception';
import type { UIMessage } from 'ai';
import type { AgentChatApp } from './channels.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { getConnections, resolveConnection } from '../services/connection.service.js';
import { getEnv, type RuntimeEnv } from '../services/env.service.ts';

// Number of migrations in weweb-back core/back/agents/schema.js: an older storage fences this server out.
export const agentsSchemaVersion = 2;

type Rpc = <T>(operation: string, payload: Record<string, unknown>) => Promise<T>;

export class AgentStorageError extends HTTPException {
    code: string;
    constructor(status: 404 | 409, code: string, message: string) {
        super(status, { message });
        this.code = code;
    }
}

const NOT_SET_UP = () =>
    new AgentStorageError(
        409,
        'AGENTS_STORAGE_NOT_SET_UP',
        'Set up the storage of agent conversations first: the Agents tab offers it, or the setupAgentsStorage tool.'
    );

function storageError(message: string) {
    if (message.includes('AGENTS_SCHEMA_VERSION_MISMATCH')) {
        return new AgentStorageError(
            409,
            'AGENTS_STORAGE_OUTDATED',
            'The storage of agent conversations needs an update: run its setup again.'
        );
    }
    if (message.includes('AGENTS_CONVERSATION_NOT_FOUND')) {
        return new AgentStorageError(404, 'AGENTS_CONVERSATION_NOT_FOUND', 'This conversation does not exist.');
    }
    if (message.includes('AGENTS_CONVERSATION_BUSY')) {
        return new AgentStorageError(
            409,
            'AGENTS_CONVERSATION_BUSY',
            'The agent is still answering in this conversation: wait for its answer.'
        );
    }
    return new Error(message);
}

function sqlName(value: string) {
    return value.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
}

const transports = new Map<string, Rpc>();

/**
 * The project's Supabase when its users are there, the WeWeb database otherwise; same SQL contract on both. The editor
 * server also reads the other environments in their own WeWeb database branch; a Supabase keeps them all in one schema.
 */
function getTransport(env = process.env.ENV): Rpc {
    const key = process.env.AUTH_INTEGRATION === 'supabase' ? 'supabase' : env;
    if (transports.has(key)) return transports.get(key);
    let transport: Rpc;

    if (process.env.AUTH_INTEGRATION === 'supabase') {
        const connection = resolveConnection(getConnections()[process.env.AUTH_CONNECTION_ID]);
        // Loaded on use: supabase-js stays out of the cold start of the servers that never reach their agents' storage.
        let client: ReturnType<typeof import('../integrations/supabase/supabase.utils.ts').getSupabaseClient>;
        transport = async (operation, payload) => {
            client ??= (await import('../integrations/supabase/supabase.utils.ts')).getSupabaseClient(
                connection?.config
            );
            const name = `weweb_agents_${sqlName(operation)}`;
            const args = Object.fromEntries(
                Object.entries(payload).map(([key, value]) => ['p_' + sqlName(key), value])
            );
            // Right after setup, PostgREST may not see the functions yet.
            const deadline = Date.now() + 3000;
            for (;;) {
                const { data, error } = await client.rpc(name, args);
                if (!error) return data;
                if (error.code !== 'PGRST202') throw storageError(error.message);
                if (Date.now() >= deadline) throw NOT_SET_UP();
                await sleep(200);
            }
        };
        transports.set(key, transport);
        return transport;
    }

    const databaseUrl = getEnv('DATABASE_URL', env === process.env.ENV ? 'current' : (env as RuntimeEnv));
    if (!databaseUrl) throw NOT_SET_UP();
    const pool = new pg.Pool({
        connectionString: databaseUrl,
        max: 5,
        connectionTimeoutMillis: 10000,
        query_timeout: 15000,
        idleTimeoutMillis: 10000,
        application_name: 'weweb-agents',
    });
    // PostgreSQL may drop idle clients on restart: without a listener pg would crash the server.
    pool.on('error', error => console.error(error));
    transport = async (operation, payload) => {
        const entries = Object.entries(payload);
        // A call's result is jsonb whatever it is: a text goes as a JSON string, not as raw text Postgres cannot parse.
        const values = entries.map(([key, value]) =>
            value !== null && (typeof value === 'object' || key === 'result') ? JSON.stringify(value) : value
        );
        const parameters = entries.map(([key], index) => `p_${sqlName(key)} => $${index + 1}`);
        const sql = `SELECT public.agents_${sqlName(operation)}(${parameters.join(', ')}) AS result`;
        try {
            const { rows } = await pool.query(sql, values);
            return rows[0].result;
        } catch (error) {
            // 42883: the functions are not there, the storage was never set up.
            if (error?.code === '42883') throw NOT_SET_UP();
            throw storageError(error?.message || String(error));
        }
    };
    transports.set(key, transport);
    return transport;
}

/** The chat app thread a conversation lives in: its key finds the conversation again, the rest says where to answer. */
export type AgentChannel = { kind: string; connectionId: string; key: string } & Record<string, unknown>;

export type AgentTurn = {
    conversationId: string;
    /** Set when the conversation lives in a chat app thread. */
    channel: AgentChannel | null;
    history: UIMessage[];
    end(outcome: {
        messages?: UIMessage[];
        status: 'done' | 'error' | 'stopped';
        model?: unknown;
        usage?: unknown;
        steps?: unknown;
        error?: string;
    }): Promise<void>;
};

/**
 * Takes the conversation for one run (a new conversation without `conversationId`) and returns its history. `end`
 * saves the messages the run added or changed, and frees the conversation for the next turn.
 */
export async function beginTurn(input: {
    conversationId?: string;
    agentId: string;
    userId: string | null;
    source: string;
    runId: string;
    trigger: 'message' | 'approval';
    leaseMs: number;
}): Promise<AgentTurn> {
    const rpc = getTransport();
    const { conversationId, channel, messages } = await rpc<{
        conversationId: string;
        channel?: AgentChannel | null;
        messages: UIMessage[];
    }>('beginTurn', {
        schemaVersion: agentsSchemaVersion,
        conversationId: input.conversationId || null,
        agentId: input.agentId,
        userId: input.userId,
        source: input.source,
        runId: input.runId,
        trigger: input.trigger,
        leaseMs: input.leaseMs,
    });
    const saved = new Map(messages.map(message => [message.id, JSON.stringify(message)]));

    return {
        conversationId,
        channel: channel ?? null,
        history: messages,
        async end({ messages = [], status, model = null, usage = null, steps = null, error = null }) {
            await rpc('endTurn', {
                schemaVersion: agentsSchemaVersion,
                conversationId,
                runId: input.runId,
                // Only what is new or changed, e.g. the answer an approval resumed. An empty answer is not kept.
                messages: messages.filter(
                    message =>
                        saved.get(message.id) !== JSON.stringify(message) &&
                        (message.role !== 'assistant' || message.parts.length)
                ),
                status,
                model,
                usage,
                steps,
                error,
            });
        },
    };
}

/** The conversation of a chat app thread, opened on its first message: `created` is true for that first message. */
export const channelConversation = async (input: { agentId: string; channel: AgentChannel; source: string }) =>
    getTransport()<{ conversationId: string; created: boolean }>('channelConversation', {
        schemaVersion: agentsSchemaVersion,
        ...input,
    });

// Async so that a storage that is not set up rejects, instead of throwing before the caller's catch is attached.
const call = async <T>(operation: string, payload: Record<string, unknown> = {}, env?: string) =>
    getTransport(env)<T>(operation, { schemaVersion: agentsSchemaVersion, ...payload });

export type AgentApproval = {
    id: string;
    conversation_id: string;
    run_id: string;
    agent_id: string;
    // A chat app's author has no id: they are only `chatApp` (agents/agent.ts requesterOf).
    requester: { id?: string | null; email?: string | null; roles?: unknown; chatApp?: AgentChatApp } | null;
    env: string | null;
    source: string;
    tool_id: string;
    tool_name: string;
    tool_title: string | null;
    input: Record<string, unknown>;
    why: string | null;
    status: 'pending' | 'approved' | 'denied' | 'changes_requested' | 'expired' | 'executed' | 'failed';
    approver: Record<string, unknown> | null;
    note: string | null;
    /** The messages that asked for it, each with what its channel needs to rewrite it. */
    deliveries?: Array<{ kind: string; connectionId?: string } & Record<string, unknown>>;
    expires_at: string;
    /** Set by requestApproval: the same call was already waiting. */
    existing?: boolean;
    /** Set by answerApproval: this answer is the one recorded. */
    answered?: boolean;
};

/** Keeps a call waiting for an approval outside the conversation; the same call already waiting is returned as is. */
export const requestApproval = (request: {
    conversationId: string;
    runId: string;
    agentId: string;
    requester: AgentApproval['requester'];
    env: string | null;
    source: string;
    toolId: string;
    toolName: string;
    toolTitle: string;
    input: Record<string, unknown>;
    why: string;
    /** None: it waits until someone answers. */
    expiresMs: number | null;
}) => call<AgentApproval>('requestApproval', request);

/** When an approval stops waiting; null when it waits until someone answers (stored as infinity). */
export const approvalDeadline = (approval: AgentApproval) =>
    approval.expires_at === 'infinity' ? null : approval.expires_at;

export const getApproval = (approvalId: string) => call<AgentApproval | null>('getApproval', { approvalId });

/** Records the first answer only: `answered` says whether this one is it. Past its deadline, the approval expires. */
export const answerApproval = (
    approvalId: string,
    answer: { approved: boolean; approver: Record<string, unknown> | null; note: string | null }
) => call<AgentApproval | null>('answerApproval', { approvalId, ...answer });

export const addApprovalDelivery = (approvalId: string, delivery: NonNullable<AgentApproval['deliveries']>[number]) =>
    call<void>('addApprovalDelivery', { approvalId, delivery });

/** The approval a message posted for it belongs to, from what the delivery recorded (its kind and message id). */
export const findApprovalByDelivery = (delivery: Record<string, unknown>) =>
    call<AgentApproval | null>('findApprovalByDelivery', { delivery });

/** The third answer: the approver asks for changes, in the note. Only the first answer counts. */
export const requestChanges = (
    approvalId: string,
    answer: { approver: Record<string, unknown> | null; note: string }
) => call<AgentApproval | null>('requestChanges', { approvalId, ...answer });

export const finishApproval = (
    approvalId: string,
    outcome: { status: 'executed' | 'failed'; result: unknown; error: string | null }
) => call<void>('finishApproval', { approvalId, ...outcome });

export const listConversations = (
    filter: { agentId: string | null; userId: string | null; before: string | null; limit: number },
    env?: string
) => call<unknown[]>('listConversations', filter, env);

export const getConversation = (conversationId: string, env?: string) =>
    call<unknown>('getConversation', { conversationId }, env);

export const renameConversation = (conversationId: string, title: string | null) =>
    call<{ id: string; title: string | null }>('renameConversation', { conversationId, title });

/** Every given filter must match; a conversation the agent is answering in is left alone. Returns how many went. */
export const deleteConversations = (filter: {
    conversationId: string | null;
    agentId: string | null;
    userId: string | null;
    before: string | null;
}) => call<number>('deleteConversations', filter);
