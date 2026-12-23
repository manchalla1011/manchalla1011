import { integrationRuntime } from '../integrations/catalog.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { consumeStream, convertToModelMessages, stepCountIs, ToolLoopAgent, type UIMessage } from 'ai';
import { HTTPException } from 'hono/http-exception';
import {
    packagedExecutionData,
    prepareWorkflowExecution,
    type WorkflowExecutionData,
} from '../services/workflowExecution.service.ts';
import { getWorkflowDeadline, runWithWorkflowContext } from '../services/workflowContext.service.ts';
import { getRequestRemainingMs } from '../services/database/queryTimeout.ts';
import { assertAccessRules, executeAccessMiddlewares } from '../routes/shared/accessControl.ts';
import { getProviderApiKeyEnvName, resolveRuntime } from '../integrations/ai-gateway/utils/resolve-runtime.ts';
import { getEnv, type RuntimeEnv } from '../services/env.service.ts';
import wewebService from '../services/weweb.service.js';
import { runInBackground } from '../services/backgroundWork.service.ts';
import triggerCore from '../core/trigger.core.js';
import AGENTS from '../data/agents.json' with { type: 'json' };
import {
    buildAgentTools,
    isActive,
    type AgentCallContext,
    type AgentSkillDefinition,
    type AgentToolDefinition,
} from './tools.ts';
import { approvalDeadline, beginTurn, requestApproval, type AgentApproval, type AgentTurn } from './storage.ts';
import { approvalApiUrl, approvalPageUrl, approvalToken } from './approvalLink.ts';
import {
    createFileRegistry,
    readAttachments,
    toFilePart,
    type AgentFileRef,
    type AgentFileRegistry,
    type AgentFilesSettings,
} from './files.ts';
import { chatAppInstructions, type AgentChatApp, type ThreadAnswer } from './channels.ts';

// The defaults of an agent's run settings (config.run), which the builder can change: every step sends the whole
// conversation to the model again, so the steps and the length of a message make what a run costs.
const MAX_STEPS = 20;
const MAX_MESSAGE_LENGTH = 32000;
// A count typed in the editor can be anything: only a positive whole number replaces the default.
const countOr = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
// Kept, before the server call times out, to save the turn and send the answer back.
const RESPONSE_RESERVE_MS = 10000;
// Less than this, and a run cannot do anything useful: it is refused instead of cut short.
const MIN_RUN_MS = 20000;
const DENIED_UNANSWERED = 'The user sent another message instead of answering.';
const DENIED_BY_EVENT =
    'An answer from outside the conversation came first: the call was dropped, ask again if still needed.';
const HOUR_MS = 3600 * 1000;

export type AgentDefinition = {
    id: string;
    name: string;
    description?: string;
    status: 'draft' | 'live';
    security?: any;
    config: {
        model: { provider: string; model: string } | null;
        instructions?: string;
        tools?: AgentToolDefinition[];
        skills?: AgentSkillDefinition[];
        approvalPageId?: string | null;
        files?: AgentFilesSettings;
        /** No `maxMessageLength`: the default; null: no limit. */
        run?: { maxSteps?: number; maxMessageLength?: number | null };
        /** The chat app connections (one bot each) the agent answers through. */
        channels?: Array<{ kind: string; connectionId: string }>;
        /** What may start the agent; a door left out is open. */
        doors?: Partial<Record<AgentDoor, boolean>>;
    };
};

/** What starts a run: a page of the app, a backend workflow, a Scheduled Task, or a chat app. */
export type AgentDoor = 'pages' | 'backend' | 'chatApps';

const DOOR_LABELS: Record<AgentDoor, string> = {
    pages: "the app's pages",
    backend: 'backend workflows',
    chatApps: 'chat apps',
};

export type AgentRunInput = {
    agentId: string;
    /** The conversation to continue, as returned by a previous run; a new one starts without it. */
    conversationId?: string;
    /** A new user message. */
    message?: string;
    /** Files sent with the message: File, data URI or `{ name, mimeType, base64 }`, as the agent's settings accept them. */
    files?: unknown[];
    /** A message from the app instead, not from the user: how an approval asked outside the conversation went. */
    appEvent?: { text: string; approvalId: string };
    /** Answers to the approvals the conversation is waiting for, instead of a new message: the run picks up there. */
    approvals?: Array<{ approvalId: string; approved: boolean; reason?: string }>;
    auth: AgentCallContext['auth'];
    env?: string;
    socketId?: string;
    editorUserId?: string;
    signal?: AbortSignal;
    /** The request that started the run: the after-run hook runs as its user. */
    honoContext?: any;
    /**
     * What started the run, told to the after-run hook. Defaults to a workflow (Call agent); set to it, or to a chat
     * app, the run skips the agent's access rules.
     */
    source?: 'chat' | 'workflow' | 'test' | 'slack';
    /** A message from a chat app thread: who wrote it, and where. The run has no app user. */
    chatApp?: AgentChatApp;
    /** The Scheduled Task the Call agent runs in, told to the workflows on the agents' triggers. */
    job?: Record<string, unknown> | null;
    /** Gets the answer's text as it is written: the app's streamed Call agent. The result stays the same. */
    onText?: (text: string) => Promise<void> | void;
    /** Gets each result of a tool shown in the app as it comes, like `onText`. */
    onToolResult?: (result: AgentToolResult) => Promise<void> | void;
    /** Gets each tool call as it starts, with the title the builder gave the tool: a chat app shows what is going on. */
    onToolCall?: (call: { tool: string; title: string }) => Promise<void> | void;
};

/** What a tool shown in the app returned, with what the agent sent it. `tool` is its model-facing name. */
export type AgentToolResult = { tool: string; input: unknown; output: unknown };

/** The workflows on an agent trigger that are about this agent: set to it (`meta.agentId`), or to every agent. */
const hooksOf = (agentId: string) => (workflow: { meta?: { agentId?: string } }) =>
    !workflow.meta?.agentId || workflow.meta.agentId === agentId;

// Set while the after-run hook runs: an agent it calls, even through another workflow, does not fire it again.
const runFinishedHook = new AsyncLocalStorage<boolean>();
// The same for the before-run hook, with the refusal its "Refuse the run" action leaves.
const runStartingHook = new AsyncLocalStorage<{ refusal: string | null }>();

/** The "Refuse the run" action: stops the run the "before each run" workflows are about. False outside of them. */
export function refuseStartingRun(message: string) {
    const hook = runStartingHook.getStore();
    if (!hook) return false;
    hook.refusal = message;
    return true;
}

// The agents a run is nested in: a tool or a middleware that calls back the agent running it would loop forever.
const runningAgents = new AsyncLocalStorage<string[]>();

async function nested<T>(agentId: string, run: () => Promise<T>): Promise<T> {
    const running = runningAgents.getStore() || [];
    if (running.includes(agentId)) {
        throw new HTTPException(409, { message: 'An agent cannot call itself, even through a workflow' });
    }
    return runningAgents.run([...running, agentId], run);
}

// The AI SDK's counters change with the provider and its versions: builders only get these three.
const tokensOf = (usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | null | undefined) => ({
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    totalTokens: usage?.totalTokens ?? 0,
});

// The SDK's total only comes with a finished run: a failed or stopped one still cost what its steps used.
const usageOf = (steps: Array<{ usage?: Parameters<typeof tokensOf>[0] }>) =>
    steps
        .map(step => tokensOf(step.usage))
        .reduce(
            (sum, usage) => ({
                inputTokens: sum.inputTokens + usage.inputTokens,
                outputTokens: sum.outputTokens + usage.outputTokens,
                totalTokens: sum.totalTokens + usage.totalTokens,
            }),
            tokensOf(null)
        );

/** Fires the "When an agent run finishes" workflows once the answer is out, with the tokens the run used. */
function fireRunFinished(
    input: Omit<AgentRunInput, 'message'>,
    run: {
        runId: string;
        conversationId: string;
        text: string;
        model: AgentDefinition['config']['model'];
        usage: ReturnType<typeof tokensOf> | null;
        stepCount: number;
        toolCalls: AgentCallContext['toolCalls'];
        status: 'done' | 'error' | 'stopped';
    }
) {
    if (runFinishedHook.getStore()) return;
    const event = {
        agentId: input.agentId,
        runId: run.runId,
        conversationId: run.conversationId,
        // An answer to an approval asked outside comes later, in a run nobody waits for: this is where it can be relayed.
        trigger: input.approvals?.length || input.appEvent ? 'approval' : 'message',
        // A failed or stopped run fires too, with what it used: usage counts every run.
        status: run.status,
        text: run.text,
        userId: input.auth?.user?.id ?? null,
        usage: tokensOf(run.usage),
        model: run.model,
        stepCount: run.stepCount,
        toolCalls: run.toolCalls,
        ...originOf(input),
    };
    const options = {
        honoContext: input.honoContext,
        socketId: input.socketId,
        editorUserId: input.editorUserId,
        only: hooksOf(input.agentId),
    };
    runInBackground(runFinishedHook.run(true, () => triggerCore.execute('ww-agent-run-finished', event, options)));
}

/** The editor reads the agent live; a published server runs the live agents packaged at publish. */
async function loadAgent(agentId: string, options: { socketId?: string; editorUserId?: string }) {
    if (process.env.ENV === 'editor') {
        const result = await wewebService.getAgentById(agentId, options);
        if (!result) return null;
        const { agent, ...executionData } = result;
        return { agent: agent as AgentDefinition, executionData: executionData as WorkflowExecutionData };
    }
    const agent = AGENTS[agentId] as AgentDefinition;
    return agent ? { agent, executionData: packagedExecutionData } : null;
}

// Not result.text, which is the last step only: the model often explains itself in a step that also calls tools.
const replyText = (steps: { text: string }[]) =>
    steps
        .map(step => step.text)
        .filter(Boolean)
        .join('\n\n');

function buildInstructions(agent: AgentDefinition, chatApp?: AgentChatApp) {
    const parts = [agent.config.instructions || ''];
    if (chatApp) parts.push(chatAppInstructions(chatApp));
    const skills = (agent.config.skills || []).filter(skill => isActive(skill) && skill.name);
    if (skills.length) {
        const list = skills.map(skill => `- ${skill.name}: ${skill.description || ''}`).join('\n');
        parts.push(
            `## Skills\nWhen a request matches a skill, call load_skill in the same turn, before you answer: never tell the user you are going to check it.\n${list}`
        );
    }
    // The model does not know the date: without it, it cannot tell that a parcel is late or a refund window closed.
    const today = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
    });
    parts.push(`Today is ${today} (UTC).`);
    return parts.filter(Boolean).join('\n\n');
}

function toTrace(steps: any[], approvals: Record<string, string>) {
    return steps.map(step => ({
        text: step.text || undefined,
        toolCalls: step.toolCalls.map(call => {
            const outcome = step.content.find(
                part =>
                    ['tool-result', 'tool-error', 'tool-approval-request'].includes(part.type) &&
                    (part.toolCallId ?? part.toolCall?.toolCallId) === call.toolCallId
            );
            return {
                tool: call.toolName,
                input: call.input,
                ...(outcome?.type === 'tool-error'
                    ? { error: outcome.error?.message || String(outcome.error) }
                    : outcome?.type === 'tool-approval-request'
                      ? { approval: { approvalId: outcome.approvalId, why: approvals[call.toolCallId] } }
                      : { output: outcome?.output }),
            };
        }),
        usage: tokensOf(step.usage),
    }));
}

/** Checks access, resolves the model and returns `run`, which builds the tool loop and runs `fn` in the workflow context. */
/**
 * The door a run comes through, null for the editor's tests. A run that answers approvals or carries on after one is
 * the rest of a run its door already let in.
 */
function doorOf(input: Omit<AgentRunInput, 'message'>): AgentDoor | null {
    if (input.appEvent || input.approvals?.length) return null;
    return entryOf(input);
}

function entryOf(input: Omit<AgentRunInput, 'message'>): AgentDoor | null {
    if (input.source === 'test') return null;
    if (input.chatApp || integrationRuntime.hasChatAppAnswer(input.source ?? '')) return 'chatApps';
    if (input.source === 'chat') return 'pages';
    return 'backend';
}

/** What started a run, for the workflows on the agents' triggers: a different logic per door, a chat app's author. */
function originOf(input: Omit<AgentRunInput, 'message'>) {
    const chatApp = input.chatApp;
    return {
        source: input.source ?? 'workflow',
        door: entryOf(input),
        job: input.job ?? null,
        chatApp: chatApp
            ? {
                  app: chatApp.thread.kind,
                  connectionId: chatApp.thread.connectionId,
                  author: chatApp.author,
                  direct: chatApp.direct,
              }
            : null,
    };
}

/**
 * Runs the "before each run" workflows, whatever the door, before the model is called: to log, or to refuse with the
 * "Refuse the run" action (a Slack author who may not use the bot). A workflow that fails lets the run go: the trigger
 * may run for every agent of the project, and a broken log would stop them all.
 */
async function fireRunStarting(input: Omit<AgentRunInput, 'message'>, agent: AgentDefinition) {
    if (runStartingHook.getStore()) return;
    const event = {
        agentId: agent.id,
        conversationId: input.conversationId ?? null,
        trigger: input.approvals?.length || input.appEvent ? 'approval' : 'message',
        userId: input.auth?.user?.id ?? null,
        ...originOf(input),
    };
    const options = {
        honoContext: input.honoContext,
        socketId: input.socketId,
        editorUserId: input.editorUserId,
        awaitCompletion: true,
        only: hooksOf(agent.id),
    };
    const hook = { refusal: null as string | null };
    try {
        await runStartingHook.run(hook, () => triggerCore.execute('ww-agent-run-starting', event, options));
    } catch (error) {
        console.error('A workflow on "On AI agent run starting" failed', error);
    }
    if (hook.refusal !== null) {
        throw new HTTPException(403, { message: hook.refusal || `${agent.name} refused to run` });
    }
}

async function prepareRun(input: Omit<AgentRunInput, 'message'>) {
    const loaded = await loadAgent(input.agentId, { socketId: input.socketId, editorUserId: input.editorUserId });
    if (!loaded) throw new HTTPException(404, { message: 'Agent not found' });
    const { agent, executionData } = loaded;
    const door = doorOf(input);
    if (door && agent.config.doors?.[door] === false) {
        throw new HTTPException(403, { message: `${agent.name} is turned off for ${DOOR_LABELS[door]}.` });
    }
    if (!agent.config.model?.provider || !agent.config.model?.model) {
        throw new HTTPException(400, { message: 'Pick a model for this agent first' });
    }

    const runId = crypto.randomUUID();
    const call: AgentCallContext = {
        auth: input.auth,
        env: input.env,
        executionData,
        traceId: runId,
        socketId: input.socketId,
        editorUserId: input.editorUserId,
        toolCalls: [],
        approvals: {},
        shownTools: new Set(),
        chatApp: input.chatApp,
    };

    // The agent's security guards the doors of the app (its pages, the Test tab). A backend workflow is already behind
    // its own, like a Function it calls: a Scheduled Task, which has no user, can run an agent reserved to a role. A
    // chat app has no app user either: the builder put the agent there, in a bot only their team reaches.
    if (input.source !== 'workflow' && !integrationRuntime.hasChatAppAnswer(input.source ?? '')) {
        assertAccessRules(agent.security, input.auth, { detailedErrors: true });
        const accessContext = {
            ...prepareWorkflowExecution(executionData),
            env: input.env,
            auth: input.auth,
            parameters: {},
            workflowResponse: null,
            workflowStreamStarted: true,
        };
        if (await executeAccessMiddlewares(agent.security, executionData.workflows, accessContext)) {
            // A middleware refuses with Send Response: its status and message reach the caller, e.g. a quota reached.
            const { status, body } = accessContext.workflowResponse?.metadata || {};
            const message =
                (typeof body === 'string' ? body : body?.message || body?.error) ||
                'Refused by the access rules of this agent';
            throw new HTTPException(status >= 400 && status < 600 ? status : 403, { message });
        }
    }
    await fireRunStarting(input, agent);

    const env = process.env.ENV;
    const { modelClient } = await resolveRuntime(
        // The proxy tags each model call with the agent and the run, for usage per agent.
        { args: agent.config.model, context: { agentRun: { agentId: agent.id, runId } } as any, helpers: {} },
        'text',
        {
            proxyUrl: process.env.AI_PROXY_URL,
            env,
            wwProjectSecret: process.env.WEWEB_PROJECT_SECRET,
            wwProjectId: process.env.WEWEB_PROJECT_ID,
            getApiKey: provider => getEnv(getProviderApiKeyEnvName(provider), env as RuntimeEnv),
        }
    );

    const timeoutMs = runTimeoutMs();
    if (timeoutMs < MIN_RUN_MS) {
        throw new HTTPException(400, {
            message: `Not enough time left in this server call to run an agent (${(MIN_RUN_MS + RESPONSE_RESERVE_MS) / 1000} s at least): raise the server timeout in Settings > Server.`,
        });
    }
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(input.signal ? [input.signal] : [])]);
    const run = <T>(fn: (toolLoop: ToolLoopAgent) => Promise<T>) =>
        runWithWorkflowContext(
            async () => {
                const toolLoop = new ToolLoopAgent({
                    model: modelClient,
                    instructions: buildInstructions(agent, input.chatApp),
                    tools: await buildAgentTools(agent.config.tools || [], agent.config.skills || [], call),
                    stopWhen: stepCountIs(countOr(agent.config.run?.maxSteps, MAX_STEPS)),
                    prepareStep: ({ messages, stepNumber }) => {
                        const forStep = call.files?.forStep(messages, stepNumber);
                        return forStep ? { messages: forStep } : {};
                    },
                });
                return fn(toolLoop);
            },
            { signal, deadline: Date.now() + timeoutMs, console }
        );

    return {
        runId,
        signal,
        run,
        agent,
        call,
        model: agent.config.model,
        toolCalls: call.toolCalls,
        approvals: call.approvals,
        shownTools: call.shownTools,
    };
}

/**
 * Who started the run, kept with an approval: the approved call runs as them. A chat app's author has no app user: the
 * call and the agent carrying on after it get them back as `context.chatApp`.
 */
const requesterOf = (auth: AgentCallContext['auth'], chatApp?: AgentChatApp): AgentApproval['requester'] =>
    auth?.user
        ? { id: auth.user.id, email: auth.user.email ?? null, roles: auth.user.roles ?? null }
        : chatApp
          ? { id: null, email: chatApp.author.email, chatApp }
          : null;

/** The app user an approval's requester stands for, if any. */
export const requesterAuth = (requester: AgentApproval['requester']): AgentCallContext['auth'] =>
    requester?.id
        ? { user: requester, session: null, isAuthenticated: true }
        : { user: null, session: null, isAuthenticated: false };

type WaitingApproval = { approvalId: string; tool: string; why: string; url: string | null };

/**
 * Keeps a call for an approval outside the conversation and fires the "approval requested" workflows with the link. The model
 * reads that the call is not done; the link only goes to those workflows, and to the editor.
 */
function approvalRequester(
    input: AgentRunInput,
    agent: AgentDefinition,
    runId: string,
    conversationId: string,
    waiting: Record<string, WaitingApproval>
): AgentCallContext['requestApproval'] {
    return async request => {
        const approval = await requestApproval({
            conversationId,
            runId,
            agentId: agent.id,
            requester: requesterOf(input.auth, input.chatApp),
            // A published run (workflow, Scheduled Task) has no env of its own: it is the server's.
            env: input.env ?? process.env.ENV ?? null,
            source: input.source ?? 'workflow',
            toolId: request.toolId,
            toolName: request.toolName,
            toolTitle: request.toolTitle,
            input: request.input,
            why: request.why,
            expiresMs: request.expiresInHours === null ? null : (request.expiresInHours ?? 24) * HOUR_MS,
        });
        const requestUrl = input.honoContext?.req?.url;
        const url = approvalPageUrl(agent.config.approvalPageId, approval.id);
        waiting[request.toolCallId] = { approvalId: approval.id, tool: request.toolTitle, why: request.why, url };
        if (!approval.existing) {
            const event = {
                approvalId: approval.id,
                url,
                apiUrl: approvalApiUrl(approval.id, requestUrl ? new URL(requestUrl).origin : undefined),
                token: approvalToken(approval.id),
                why: approval.why,
                expiresAt: approvalDeadline(approval),
                agent: { id: agent.id, name: agent.name },
                tool: approval.tool_title,
                input: approval.input,
                requester: approval.requester,
                conversationId,
                source: approval.source,
            };
            const options = {
                honoContext: input.honoContext,
                socketId: input.socketId,
                editorUserId: input.editorUserId,
                only: hooksOf(agent.id),
            };
            runInBackground(triggerCore.execute('ww-agent-approval-requested', event, options));
        }
        // Plain words, no id: a model told it waits would otherwise say it is done, or pass the id off as a reference.
        return `NOT DONE YET. This action needs an approval from someone outside this conversation (${request.why}), who has just been asked. Tell the user it now waits for that approval. Do not say it is done, do not promise the outcome and do not give any reference: there is none yet. The answer will come in this conversation.`;
    };
}

/** Runs a call approved outside the conversation, as the user who asked for it, with the agent as it is now. */
export async function runApprovedCall(approval: AgentApproval) {
    const loaded = await loadAgent(approval.agent_id, {});
    if (!loaded) throw new Error('The agent no longer exists');
    const { agent, executionData } = loaded;
    const call: AgentCallContext = {
        auth: requesterAuth(approval.requester),
        chatApp: approval.requester?.chatApp,
        env: approval.env ?? undefined,
        executionData,
        traceId: approval.id,
        toolCalls: [],
        approvals: {},
        approvedToolId: approval.tool_id,
    };
    const timeoutMs = runTimeoutMs();
    return runWithWorkflowContext(
        async () => {
            const tools = await buildAgentTools(agent.config.tools || [], [], call);
            const approved: any = tools[approval.tool_name];
            if (!approved?.execute || approved.title !== approval.tool_title) {
                throw new Error('This tool is no longer part of the agent');
            }
            return approved.execute(approval.input, { toolCallId: approval.id, messages: [] });
        },
        { signal: AbortSignal.timeout(timeoutMs), deadline: Date.now() + timeoutMs, console }
    );
}

/**
 * A run lasts what the server call it is in has left: a Scheduled Task's attempt, or the request up to the server's
 * timeout (Settings > Server). A called agent shares the time of the run that calls it.
 */
function runTimeoutMs() {
    const deadline = getWorkflowDeadline() ?? Date.now() + getRequestRemainingMs();
    return Math.max(deadline - Date.now() - RESPONSE_RESERVE_MS, 1000);
}

function startTurn(input: AgentRunInput, agent: AgentDefinition, runId: string) {
    if ((input.message || input.files?.length) && input.approvals?.length) {
        throw new HTTPException(400, { message: 'Answer the pending approvals before sending a new message' });
    }
    if (input.message != null && typeof input.message !== 'string') {
        throw new HTTPException(400, { message: 'The message to the agent must be text' });
    }
    const maxLength =
        agent.config.run?.maxMessageLength === null
            ? null
            : countOr(agent.config.run?.maxMessageLength, MAX_MESSAGE_LENGTH);
    if (maxLength && input.message && input.message.length > maxLength) {
        throw new HTTPException(413, { message: `A message to this agent is ${maxLength} characters at most` });
    }
    // Before the turn opens a conversation: an empty call would leave an empty one behind.
    if (!input.message && !input.files?.length && !input.approvals?.length && !input.appEvent) {
        throw new HTTPException(400, { message: 'Send a message to the agent' });
    }
    return beginTurn({
        conversationId: input.conversationId,
        agentId: input.agentId,
        userId: input.auth?.user?.id ?? null,
        source: input.source ?? 'workflow',
        runId,
        trigger: input.approvals?.length || input.appEvent ? 'approval' : 'message',
        // A run that never ended frees its conversation for the next turn.
        leaseMs: runTimeoutMs() + RESPONSE_RESERVE_MS,
    });
}

/** What the run answers: the history with the new message, or the waiting calls with their answers. */
function nextMessages(
    history: UIMessage[],
    { message, approvals, appEvent }: Pick<AgentRunInput, 'message' | 'approvals' | 'appEvent'>,
    files: AgentFileRef[] = []
) {
    const messages = structuredClone(history);
    const last = messages.at(-1);
    // Only for the turn that answers the approvals: the registry already has them.
    if ((last?.metadata as any)?.heldFiles) delete (last.metadata as any).heldFiles;
    const waiting = (last?.role === 'assistant' ? last.parts : []).filter(
        (part: any) => part.state === 'approval-requested'
    ) as any[];

    if (approvals?.length) {
        const answers = new Map(approvals.map(answer => [answer.approvalId, answer]));
        const answered = waiting.filter(part => answers.has(part.approval.id));
        if (!answered.length) {
            throw new HTTPException(409, { message: 'Nothing in this conversation waits for these approvals' });
        }
        // The model needs an answer for every call of the step: a run with some still waiting would fail.
        if (answered.length < waiting.length) {
            throw new HTTPException(409, { message: 'Answer every waiting approval in the same call' });
        }
        for (const part of answered) {
            const { approved, reason } = answers.get(part.approval.id);
            part.state = 'approval-responded';
            part.approval = {
                id: part.approval.id,
                approved: !!approved,
                // Resent to the model on every later turn: bounded like the note of the approval page.
                ...(typeof reason === 'string' && reason ? { reason: reason.slice(0, 1000) } : {}),
            };
        }
        return messages;
    }

    if (!message && !appEvent && !files.length)
        throw new HTTPException(400, { message: 'Send a message to the agent' });
    // Writing instead of answering denies the waiting calls, so every tool call keeps a result.
    for (const part of waiting) {
        part.state = 'output-denied';
        part.approval = {
            id: part.approval.id,
            approved: false,
            reason: appEvent ? DENIED_BY_EVENT : DENIED_UNANSWERED,
        };
    }
    messages.push(
        appEvent
            ? {
                  id: crypto.randomUUID(),
                  role: 'user',
                  parts: [{ type: 'text', text: `[Message from the app, not from the user] ${appEvent.text}` }],
                  metadata: { from: 'app', approvalId: appEvent.approvalId },
              }
            : {
                  id: crypto.randomUUID(),
                  role: 'user',
                  // The text first: the conversation's title is the first part of its first message.
                  parts: [...(message ? [{ type: 'text' as const, text: message }] : []), ...files.map(toFilePart)],
              }
    );
    return messages;
}

/**
 * The history as the model reads it. Some providers send a denied call as its reason alone (Gemini), which then reads
 * like the tool's answer: every denial says first that the call did not run. A file shows its id, and its content
 * while the run has it.
 */
function toModelMessages(conversation: UIMessage[], files: AgentFileRegistry) {
    const forModel = conversation.map(message => ({
        ...message,
        parts: message.parts.flatMap((part: any) =>
            part.type === 'data-file'
                ? files.modelParts(part.data).map(filePart =>
                      filePart.type === 'file'
                          ? {
                                type: 'file',
                                mediaType: filePart.mediaType,
                                filename: filePart.filename,
                                url: `data:${filePart.mediaType};base64,${filePart.data}`,
                            }
                          : filePart
                  )
                : part.approval?.approved === false
                  ? {
                        ...part,
                        approval: {
                            ...part.approval,
                            reason: `The call was denied and did not run.${part.approval.reason ? ` Reason given: ${part.approval.reason}` : ''}`,
                        },
                    }
                  : part
        ),
    }));
    return convertToModelMessages(forModel, { ignoreIncompleteToolCalls: true });
}

// What WeWeb Cloud refuses a run for, said plainly to whoever reads the error: the builder in the Test tab, or the app.
const AI_GATEWAY_REFUSALS: Record<string, string> = {
    AI_PROVIDER_KEY_REQUIRED: "This model isn't covered by WeWeb Cloud: add your own API key in Settings > AI.",
    AI_UPGRADE_REQUIRED:
        'The workspace free AI credit is used up: upgrade this project to a paid plan to keep using WeWeb-managed AI, or use your own API key.',
    AI_BILLING_DISABLED:
        'The workspace free AI credit is used up and auto-charge is disabled, so AI requests are paused: re-enable auto-charge, or use your own API key.',
    AI_MONTHLY_CAP_REACHED:
        'The workspace reached its monthly AI spending cap: raise it in the workspace settings, or use your own API key.',
};
const refusalCode = (error: unknown) => (error as { cause?: { error?: string } })?.cause?.error;
const errorMessage = (error: unknown) =>
    AI_GATEWAY_REFUSALS[refusalCode(error)] ?? (error instanceof Error ? error.message : String(error));
/** A run WeWeb Cloud refused, as the caller gets it: the reason, with the gateway's code and status. */
function gatewayRefusal(error: unknown) {
    const code = refusalCode(error);
    if (!AI_GATEWAY_REFUSALS[code]) return null;
    const status = code === 'AI_PROVIDER_KEY_REQUIRED' ? 403 : 402;
    return Object.assign(new HTTPException(status, { message: AI_GATEWAY_REFUSALS[code] }), { code });
}

/** Notes a failure of the run itself (the model or the network), which a tool error the model reads is not. */
function watchFailure() {
    const failure: { error: unknown } = { error: null };
    const transform = () =>
        new TransformStream({
            transform(part: any, controller) {
                if (part.type === 'error') failure.error = part.error;
                controller.enqueue(part);
            },
        });
    return { failure, transform };
}

export const runAgent = (input: AgentRunInput) => nested(input.agentId, () => runTurn(input));

const toolParts = (messages: UIMessage[]) =>
    messages.flatMap(message => message.parts as any[]).filter(part => part.type.startsWith('tool-'));

/**
 * Marks what the shown tools returned during the run and lists it in order: Postgres keeps the marked results in the
 * `tool_results` column of the messages, which a page reads to show a conversation again. A call approved in the chat
 * counts in the run that ran it.
 */
function markShown(
    history: UIMessage[],
    messages: UIMessage[],
    shownTools: Set<string>,
    files: AgentFileRegistry
): AgentToolResult[] {
    const done = new Set(
        toolParts(history)
            .filter(part => part.state === 'output-available')
            .map(part => part.toolCallId)
    );
    const shown = toolParts(messages).filter(
        part => part.state === 'output-available' && !done.has(part.toolCallId) && shownTools.has(part.type.slice(5))
    );
    for (const part of shown) part.shown = true;
    return shown.map(part => ({
        tool: part.type.slice(5),
        input: part.input,
        output: files.originalOutput(part.toolCallId, part.output),
    }));
}

/** Hands on the answer as it comes: its text, its parts apart like in the joined `text`, the calls and the shown results. */
function answerTap(
    { onText, onToolResult, onToolCall }: Pick<AgentRunInput, 'onText' | 'onToolResult' | 'onToolCall'>,
    shownTools: Set<string>,
    history: UIMessage[],
    files: AgentFileRegistry
) {
    let written = false;
    // A call approved in the chat was asked in the previous run: its input is in the history.
    const calls = new Map(
        toolParts(history).map(part => [part.toolCallId, { tool: part.type.slice(5), input: part.input }])
    );
    return new TransformStream({
        async transform(chunk: any, controller) {
            if (chunk.type === 'text-start' && written) await onText?.('\n\n');
            if (chunk.type === 'text-delta' && chunk.delta) {
                written = true;
                await onText?.(chunk.delta);
            }
            if (chunk.type === 'tool-input-available') {
                calls.set(chunk.toolCallId, { tool: chunk.toolName, input: chunk.input });
                await onToolCall?.({ tool: chunk.toolName, title: chunk.title ?? chunk.toolName });
            }
            const call = chunk.type === 'tool-output-available' && !chunk.preliminary && calls.get(chunk.toolCallId);
            if (call && shownTools.has(call.tool)) {
                await onToolResult?.({ ...call, output: files.originalOutput(chunk.toolCallId, chunk.output) });
            }
            controller.enqueue(chunk);
        },
    });
}

/**
 * A conversation that lives in a chat app thread answers there, whoever resumed it: an approval answered outside it
 * runs the agent from elsewhere, for the author who asked. A run from the thread itself answers it on its own.
 */
function answerInThread(input: AgentRunInput, thread: AgentTurn['channel'], answer: ThreadAnswer) {
    if (!thread || (input.chatApp && !input.appEvent) || !integrationRuntime.hasChatAppAnswer(thread.kind)) return;
    runInBackground(
        integrationRuntime.resolveChatAppAnswer(thread.kind).then(send =>
            send(thread, { ...answer, askedBy: input.chatApp?.author.id })
        )
    );
}

async function runTurn(input: AgentRunInput) {
    const { runId, signal, run, agent, call, model, toolCalls, approvals, shownTools } = await prepareRun(input);
    const attachments = await readAttachments(input.files, agent.config.files);
    const turn = await startTurn(input, agent, runId);
    const waiting: Record<string, WaitingApproval> = {};
    call.requestApproval = approvalRequester(input, agent, runId, turn.conversationId, waiting);
    call.files = createFileRegistry(agent.config.files, turn.history);
    const attached = attachments.map(file => call.files.add(file));

    const watch = watchFailure();
    let conversation: UIMessage[];
    let result;
    let failure: unknown = null;
    try {
        conversation = nextMessages(turn.history, input, attached);
        const modelMessages = await toModelMessages(conversation, call.files);
        result = await run(async toolLoop => {
            const stream = await toolLoop.stream({
                messages: modelMessages,
                abortSignal: signal,
                experimental_transform: watch.transform,
            });
            stream.consumeStream();
            return stream;
        });
        // The same UI messages as the chat, so a conversation can go on from either.
        const uiStream = result.toUIMessageStream({
            originalMessages: conversation,
            generateMessageId: () => crypto.randomUUID(),
            onError: errorMessage,
            onFinish: ({ messages }) => {
                conversation = messages;
            },
        });
        const tapped = input.onText || input.onToolResult || input.onToolCall;
        await consumeStream({
            stream: tapped ? uiStream.pipeThrough(answerTap(input, shownTools, turn.history, call.files)) : uiStream,
        });
        // Stopped (out of time, or the caller left), the stream ends without an error part: the turn must still close.
        failure =
            watch.failure.error ??
            (signal.aborted
                ? new Error('The agent was stopped before it finished: out of time, or the caller left.')
                : null);
    } catch (error) {
        failure = error;
    }
    if (failure) {
        const steps = result ? await result.steps.catch(() => []) : [];
        const usage = result ? usageOf(steps) : null;
        const status = signal.aborted ? 'stopped' : 'error';
        // What the run did before failing is kept: a tool it already called must not run twice.
        await turn.end({
            messages: result ? conversation : [],
            status,
            model,
            usage,
            steps: toTrace(steps, approvals),
            error: errorMessage(failure),
        });
        fireRunFinished(input, {
            runId,
            conversationId: turn.conversationId,
            text: replyText(steps),
            model,
            usage,
            stepCount: steps.length,
            toolCalls,
            status,
        });
        const refusal = gatewayRefusal(failure);
        answerInThread(input, turn.channel, {
            conversationId: turn.conversationId,
            text: '',
            approvals: [],
            // Everyone in the channel reads it: only a message written for people, like a run from the thread.
            error:
                refusal?.message ??
                (failure instanceof HTTPException ? failure.message : 'Something went wrong: I could not answer.'),
        });
        throw refusal ?? failure;
    }

    const steps = await result.steps;
    const usage = tokensOf(await result.totalUsage);
    const trace = toTrace(steps, approvals);
    const toolResults = markShown(turn.history, conversation, shownTools, call.files);
    call.files.holdForApprovals(conversation);
    await turn.end({ messages: conversation, status: 'done', model, usage, steps: trace });
    const text = replyText(steps);
    fireRunFinished(input, {
        runId,
        conversationId: turn.conversationId,
        text,
        model,
        usage,
        stepCount: steps.length,
        toolCalls,
        status: 'done',
    });

    // The run stopped on these calls: answer them with `approvals` and the same `conversationId` to let it go on.
    const approvalsInConversation = steps.at(-1).content.flatMap(part =>
        part.type === 'tool-approval-request'
            ? [
                  {
                      approvalId: part.approvalId,
                      tool: part.toolCall.title ?? part.toolCall.toolName,
                      input: part.toolCall.input,
                      why: approvals[part.toolCall.toolCallId],
                  },
              ]
            : []
    );
    answerInThread(input, turn.channel, {
        conversationId: turn.conversationId,
        text,
        approvals: approvalsInConversation,
    });

    return {
        conversationId: turn.conversationId,
        runId,
        text,
        // What the shown tools returned, for the page to show its own way besides the text.
        toolResults,
        steps: trace,
        approvalsInConversation,
        // Calls kept for an approval outside the conversation, with the link the approval workflows get.
        approvalsOutside: Object.values(waiting),
        usage,
    };
}

export type AgentChatInput = AgentRunInput & {
    /** Called once the answer is streamed, with the whole conversation including it. */
    onFinish?: (run: { runId: string; messages: UIMessage[] }) => void;
};

/** Same run as `runAgent`, streamed as an AI SDK UI message stream (the `useChat` protocol). */
export const streamAgent = (input: AgentChatInput) => nested(input.agentId, () => streamTurn(input));

async function streamTurn(input: AgentChatInput) {
    const { runId, signal, run, agent, call, model, toolCalls, approvals, shownTools } = await prepareRun(input);
    const attachments = await readAttachments(input.files, agent.config.files);
    const turn = await startTurn(input, agent, runId);
    const waiting: Record<string, WaitingApproval> = {};
    call.requestApproval = approvalRequester(input, agent, runId, turn.conversationId, waiting);
    call.files = createFileRegistry(agent.config.files, turn.history);
    const attached = attachments.map(file => call.files.add(file));

    const watch = watchFailure();
    let conversation: UIMessage[];
    let result;
    try {
        conversation = nextMessages(turn.history, input, attached);
        const modelMessages = await toModelMessages(conversation, call.files);
        result = await run(async toolLoop => {
            const stream = await toolLoop.stream({
                messages: modelMessages,
                abortSignal: signal,
                experimental_transform: watch.transform,
            });
            // Drive the run from inside the workflow context, so tools keep its signal and deadline whoever reads the response.
            stream.consumeStream();
            return stream;
        });
    } catch (error) {
        await turn.end({ status: 'error', model, error: errorMessage(error) });
        fireRunFinished(input, {
            runId,
            conversationId: turn.conversationId,
            text: '',
            model,
            usage: null,
            stepCount: 0,
            toolCalls,
            status: 'error',
        });
        throw error;
    }

    const stepUsage: unknown[] = [];
    return result.toUIMessageStreamResponse({
        originalMessages: conversation,
        generateMessageId: () => crypto.randomUUID(),
        messageMetadata: ({ part }) => {
            if (part.type === 'start') return { runId, conversationId: turn.conversationId };
            if (part.type === 'finish-step') {
                stepUsage.push({ ...part.usage, raw: undefined });
                return { stepUsage: [...stepUsage] };
            }
            if (part.type === 'finish') {
                // Why each approval was asked: the chat shows it on the approval card, and links those asked outside.
                return { usage: { ...part.totalUsage, raw: undefined }, approvals, waitingApprovals: waiting };
            }
        },
        onError: errorMessage,
        onFinish: async ({ messages, isAborted }) => {
            const steps = await result.steps.catch(() => []);
            const usage = usageOf(steps);
            const failure = watch.failure.error;
            const status = failure ? 'error' : isAborted ? 'stopped' : 'done';
            markShown(turn.history, messages, shownTools, call.files);
            call.files.holdForApprovals(messages);
            await turn
                .end({
                    messages,
                    status,
                    model,
                    usage,
                    steps: toTrace(steps, approvals),
                    error: failure ? errorMessage(failure) : null,
                })
                .catch(error => console.error('Could not save the agent conversation', error));
            input.onFinish?.({ runId, messages });
            fireRunFinished(input, {
                runId,
                conversationId: turn.conversationId,
                text: replyText(steps),
                model,
                usage,
                stepCount: steps.length,
                toolCalls,
                status,
            });
        },
    });
}
