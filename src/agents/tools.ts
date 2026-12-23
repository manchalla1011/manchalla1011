import { jsonSchema, tool, type ToolSet } from 'ai';
import workflowCore from '../core/workflow.core.js';
import { prepareWorkflowExecution, type WorkflowExecutionData } from '../services/workflowExecution.service.ts';
import { getValue } from '../services/tmp/utils/input.js';
import { assertAccessRules, executeAccessMiddlewares } from '../routes/shared/accessControl.ts';
import { _fetchTableView } from '../routes/tableViews/tableViews.controllers.js';
import wewebService from '../services/weweb.service.js';
import TABLE_VIEWS from '../data/tableViews.json' with { type: 'json' };
import INTEGRATION_TABLES from '../data/integrationTables.json' with { type: 'json' };
import { getConnections } from '../services/connection.service.js';
import TABLE_FORMULA_COLUMNS from '../data/tableFormulaColumns.json' with { type: 'json' };
import { evaluateLimits, type AgentLimitDefinition } from './limits.ts';
import type { AgentFileRegistry } from './files.ts';
import type { AgentChatApp } from './channels.ts';

// Past this size a tool result floods the model context; the agent gets a truncated copy.
const MAX_RESULT_LENGTH = 20000;

export type AgentToolDefinition = {
    id: string;
    name: string;
    useWhen?: string;
    source: { type: 'workflow'; workflowId: string } | { type: 'tableView'; tableViewId: string };
    parameters?: Array<{ name: string; mode: 'fixed' | 'default'; value?: unknown }>;
    /** Who may use it, on top of the agent's own access: same rule and roles as a workflow, no middleware. */
    security?: { accessRule?: 'public' | 'authenticated'; accessRoles?: string[]; accessRolesCondition?: 'OR' | 'AND' };
    disabled?: boolean;
    draft?: boolean;
    /** Its output also goes to the app with the answer, for the page to show it its own way (cards, a list). */
    showResult?: boolean;
    /** Checked before each call, on the inputs it really runs with. They live in the tool, so they leave with it. */
    limits?: AgentLimitDefinition[];
    resetLimitEnvNames?: string[];
};

export type AgentSkillDefinition = {
    id: string;
    name: string;
    description?: string;
    content?: string;
    disabled?: boolean;
    draft?: boolean;
};

/** Off everywhere when disabled; a draft is tried in the editor and left out of a published agent. */
export const isActive = (item: { disabled?: boolean; draft?: boolean }) =>
    !item.disabled && (!item.draft || process.env.ENV === 'editor');

export type AgentCallContext = {
    auth: { user: any; session: any; isAuthenticated: boolean };
    env?: string;
    executionData: WorkflowExecutionData;
    traceId: string;
    socketId?: string;
    editorUserId?: string;
    /** Filled as the tools run, for the after-run hook. */
    toolCalls?: Array<{ tool: string; ok: boolean; durationMs: number }>;
    /** Why each approval was asked, by tool call id: the limit in words. */
    approvals?: Record<string, string>;
    /** Keeps a call for an approval outside the conversation and returns what the model reads instead of its result. */
    requestApproval?: (request: {
        toolId: string;
        toolName: string;
        toolTitle: string;
        toolCallId: string;
        input: Record<string, unknown>;
        why: string;
        expiresInHours?: number | null;
    }) => Promise<unknown>;
    /** The tool of an approved call run after its answer: its approval outside the conversation is given. */
    approvedToolId?: string;
    /** The model-facing names of the tools whose result goes to the app, filled as the tools are built. */
    shownTools?: Set<string>;
    /** The files of the run, which file inputs take by id and tool outputs add to. */
    files?: AgentFileRegistry;
    /** Who wrote from a chat app, and where: tools read it as `context.chatApp`. */
    chatApp?: AgentChatApp;
};

const recordToolCall = (call: AgentCallContext, tool: string, startedAt: number, ok: boolean) =>
    call.toolCalls?.push({ tool, ok, durationMs: Date.now() - startedAt });

type Input = { name: string; key: string; type?: string; multiple?: boolean; required?: boolean; description?: string };

const JSON_TYPES = {
    string: 'string',
    text: 'string',
    number: 'number',
    boolean: 'boolean',
    object: 'object',
    // The model sends the id of a file of the run, the workflow gets the file.
    file: 'string',
};

/** Model-facing name: letters, digits and underscores only, unique within the agent. */
export function toToolName(name: string, used: Set<string>) {
    const base =
        (name || 'tool')
            .normalize('NFKD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 56) || 'tool';
    let toolName = base;
    for (let index = 2; used.has(toolName); index++) toolName = `${base}_${index}`;
    used.add(toolName);
    return toolName;
}

export function workflowInputs(workflow: any): Input[] {
    return (workflow?.parameters || [])
        .filter(parameter => parameter.name && parameter.type !== 'file-meta')
        .map(parameter => ({
            name: parameter.name,
            // A table-link parameter takes the key of a row of its table.
            key: parameter.type === 'table-link' ? `table:${parameter.name}` : parameter.name,
            type: parameter.type === 'table-link' ? 'string' : parameter.type,
            multiple: parameter.multiple,
            required: parameter.required,
            description:
                parameter.description ||
                (parameter.type === 'table-link'
                    ? `Key of a row of the ${parameter.name} table`
                    : parameter.type === 'file'
                      ? 'Id of a file of this turn, such as file_1'
                      : undefined),
        }));
}

export function tableViewInputs(tableView: any): Input[] {
    return [
        ...(tableView?.parameters || [])
            .filter(parameter => parameter.key || parameter.name)
            .map(parameter => ({
                name: parameter.key || parameter.name,
                key: parameter.key || parameter.name,
                type: parameter.type,
                description: parameter.description,
            })),
        { name: 'limit', key: 'limit', type: 'number', description: 'Maximum number of rows to return' },
        { name: 'offset', key: 'offset', type: 'number', description: 'Number of rows to skip' },
    ];
}

export function buildSchema(inputs: Input[], overrides: AgentToolDefinition['parameters'] = []) {
    const properties = {};
    const required = [];
    for (const input of inputs) {
        const override = overrides.find(parameter => parameter.name === input.name);
        // A fixed value is never shown to the model; a default one makes the input optional.
        if (override?.mode === 'fixed') continue;
        // An array of anything still describes its items: Gemini refuses the tool otherwise.
        const type =
            input.type === 'array'
                ? { type: 'array', items: {} }
                : JSON_TYPES[input.type]
                  ? { type: JSON_TYPES[input.type] }
                  : {};
        properties[input.name] = {
            ...(input.multiple ? { type: 'array', items: type } : type),
            ...(input.description ? { description: input.description } : {}),
        };
        if (input.required && !override) required.push(input.name);
    }
    return jsonSchema({ type: 'object', properties, required, additionalProperties: false });
}

/** Builds the inputs the source receives: what the model sent, plus the builder's fixed and default values. */
export function resolveInputs(
    inputs: Input[],
    args: Record<string, unknown>,
    tool: Pick<AgentToolDefinition, 'parameters'>,
    call: AgentCallContext
) {
    const formulaContext = { auth: call.auth, parameters: {}, env: call.env, chatApp: call.chatApp };
    const values = {};
    for (const input of inputs) {
        const override = tool.parameters?.find(parameter => parameter.name === input.name);
        let value = override?.mode === 'fixed' ? undefined : args?.[input.name];
        if (value === undefined && override) value = getValue(override.value, formulaContext);
        if (value !== undefined) values[input.key] = value;
    }
    return values;
}

/** Swaps the file ids the model sent for the files, as an endpoint gets them from a form. */
function withFiles(inputs: Input[], values: Record<string, unknown>, call: AgentCallContext) {
    for (const input of inputs.filter(input => input.type === 'file' && values[input.key] !== undefined)) {
        if (!call.files) throw new Error('A file is not kept for a call approved outside the conversation');
        const value = values[input.key];
        values[input.key] = Array.isArray(value) ? value.map(id => call.files.resolve(id)) : call.files.resolve(value);
    }
    return values;
}

/** Checks the tool's limits on the inputs it will really run with, the builder's fixed and default values included. */
function guardTool(definition: AgentToolDefinition, inputs: Input[], call: AgentCallContext) {
    const limits = definition.limits || [];
    // Once per call: a Function condition runs a workflow, and the question and the run must see the same answer.
    const evaluated = new Map<string, ReturnType<typeof evaluateLimits>>();
    const evaluate = (args: Record<string, unknown>, toolCallId: string) => {
        if (!evaluated.has(toolCallId)) {
            const values = resolveInputs(inputs, args, definition, call);
            const runFunction = (workflowId: string, parameters: Record<string, unknown>) => {
                const workflow = call.executionData.workflows.find(workflow => workflow.id === workflowId);
                return workflow
                    ? runWorkflow(workflow, parameters, call)
                    : Promise.reject(new Error('No such Function'));
            };
            evaluated.set(
                toolCallId,
                evaluateLimits(limits, Object.fromEntries(inputs.map(input => [input.name, values[input.key]])), {
                    auth: call.auth,
                    env: call.env,
                    runFunction,
                    resetLimitEnvNames: definition.resetLimitEnvNames,
                })
            );
        }
        return evaluated.get(toolCallId);
    };
    return {
        // A call a limit refuses is not asked about: it goes on to execute, which refuses it. One asked outside the
        // conversation is not asked in it too.
        needsApproval: limits.some(limit => limit.then === 'ask' && limit.askIn !== 'outside')
            ? async (args: Record<string, unknown>, { toolCallId }: { toolCallId: string }) => {
                  const { refuse, ask, askOutside } = await evaluate(args, toolCallId);
                  if (!ask || refuse || askOutside) return false;
                  if (call.approvals) call.approvals[toolCallId] = ask.why;
                  return true;
              }
            : undefined,
        // Checked in execute, so an approved call or a call replayed from the history is refused all the same.
        assertAllowed: async (args: Record<string, unknown>, toolCallId: string) => {
            const { refuse } = await evaluate(args, toolCallId);
            if (refuse) throw new Error(`Refused by a limit of this agent: ${refuse.why}`);
        },
        /** The limit that sends this call for an approval outside the conversation, unless that approval was given. */
        outsideApproval: async (args: Record<string, unknown>, toolCallId: string) =>
            call.approvedToolId === definition.id ? undefined : (await evaluate(args, toolCallId)).askOutside,
    };
}

export function toToolOutput(value: unknown) {
    const text = JSON.stringify(value ?? null);
    if (text.length <= MAX_RESULT_LENGTH) return value ?? null;
    return { truncated: true, preview: text.slice(0, MAX_RESULT_LENGTH) };
}

// Access refusals carry an HTTP status but often no message; the model needs a sentence to recover.
export function toToolError(error: any) {
    const status = error?.status ?? error?.getResponse?.()?.status;
    if (status === 401) return new Error('Refused: the user must be signed in to use this tool');
    if (status === 403) return new Error('Refused: the user is not allowed to use this tool');
    return new Error(error?.message || 'The tool failed');
}

export async function runWorkflow(workflow: any, parameters: Record<string, unknown>, call: AgentCallContext) {
    const context: any = {
        env: call.env,
        auth: call.auth,
        chatApp: call.chatApp,
        ...prepareWorkflowExecution(call.executionData),
        parameters,
        previousResults: null,
        workflowResponse: null,
        // Keeps return-response from writing an HTTP response: the agent reads its body instead.
        workflowStreamStarted: true,
        awaitCompletion: true,
        callstack: [],
        traceId: call.traceId,
    };
    const result = await workflowCore.execute(workflow, context, call.socketId);
    return context.workflowResponse ? context.workflowResponse.metadata?.body : result;
}

export async function loadTableView(tableViewId: string, call: AgentCallContext) {
    if (process.env.ENV === 'editor') {
        return wewebService.getTableViewById(tableViewId, { socketId: call.socketId, editorUserId: call.editorUserId });
    }
    const tableView = TABLE_VIEWS[tableViewId];
    if (!tableView) return null;
    return {
        tableView,
        integrationTable: INTEGRATION_TABLES[tableView.tableId],
        workflows: call.executionData.workflows,
        tableFormulaColumns: TABLE_FORMULA_COLUMNS,
    };
}

export async function runTableView(loaded: any, parameters: Record<string, unknown>, call: AgentCallContext) {
    const { tableView, integrationTable, workflows, tableFormulaColumns } = loaded;
    const context = {
        ...prepareWorkflowExecution(call.executionData),
        env: call.env,
        parameters,
        auth: call.auth,
        chatApp: call.chatApp,
    };
    assertAccessRules(tableView.security, call.auth);
    const termination = await executeAccessMiddlewares(tableView.security, workflows, context);
    if (termination) throw Object.assign(new Error('Refused by the access rules of this view'), { status: 403 });
    return _fetchTableView({
        context,
        config: tableView.config,
        tableFormulaColumns,
        integrationTable,
        connection: integrationTable ? getConnections()[integrationTable.connectionId] : null,
        env: call.env,
        cursor: undefined,
    });
}

/** Runs a tool call after its limits: refused, sent for an approval outside the conversation, or run. */
function executeGuarded(
    definition: AgentToolDefinition,
    name: string,
    guard: ReturnType<typeof guardTool>,
    call: AgentCallContext,
    run: (args: Record<string, unknown>) => Promise<unknown>
) {
    return async (args: Record<string, unknown>, { toolCallId }: { toolCallId: string }) => {
        const startedAt = Date.now();
        try {
            await guard.assertAllowed(args, toolCallId);
            const outside = await guard.outsideApproval(args, toolCallId);
            if (outside) {
                if (!call.requestApproval) throw new Error('This call needs an approval this run cannot ask for');
                return await call.requestApproval({
                    toolId: definition.id,
                    toolName: name,
                    toolTitle: definition.name,
                    toolCallId,
                    input: args,
                    why: outside.why,
                    expiresInHours: outside.expiresInHours,
                });
            }
            const result = await run(args);
            const output = toToolOutput(call.files ? await call.files.fromToolOutput(result, toolCallId) : result);
            recordToolCall(call, definition.name, startedAt, true);
            return output;
        } catch (error) {
            recordToolCall(call, definition.name, startedAt, false);
            throw toToolError(error);
        }
    };
}

export async function buildAgentTools(
    definitions: AgentToolDefinition[],
    skills: AgentSkillDefinition[],
    call: AgentCallContext
) {
    const tools: ToolSet = {};
    // The instructions name the built-in tools: a builder's tool cannot take their names.
    const used = new Set<string>(['load_skill', 'read_file']);

    // A tool the caller may not use is left out of the run: the model never sees it.
    const canUse = (definition: AgentToolDefinition) => {
        try {
            assertAccessRules(definition.security, call.auth);
            return true;
        } catch {
            return false;
        }
    };

    for (const definition of definitions.filter(definition => isActive(definition) && canUse(definition))) {
        if (definition.source.type === 'workflow') {
            const { workflowId } = definition.source;
            const workflow = call.executionData.workflows.find(workflow => workflow.id === workflowId);
            // Only Functions: an endpoint answers in HTTP (status, headers, cookies) that a tool cannot carry.
            if (!workflow || workflow.trigger) continue;
            const inputs = workflowInputs(workflow);
            const name = toToolName(definition.name, used);
            if (definition.showResult) call.shownTools?.add(name);
            const guard = guardTool(definition, inputs, call);
            tools[name] = tool({
                // The model only sees the slug; the title names the tool in the editor's trace.
                title: definition.name,
                description: definition.useWhen || workflow.description || definition.name,
                inputSchema: buildSchema(inputs, definition.parameters),
                needsApproval: guard.needsApproval,
                execute: executeGuarded(definition, name, guard, call, args =>
                    runWorkflow(workflow, withFiles(inputs, resolveInputs(inputs, args, definition, call), call), call)
                ),
            });
        } else {
            const loaded = await loadTableView(definition.source.tableViewId, call);
            if (!loaded) continue;
            const inputs = tableViewInputs(loaded.tableView);
            const name = toToolName(definition.name, used);
            if (definition.showResult) call.shownTools?.add(name);
            const guard = guardTool(definition, inputs, call);
            tools[name] = tool({
                title: definition.name,
                description: definition.useWhen || loaded.tableView.description || definition.name,
                inputSchema: buildSchema(inputs, definition.parameters),
                needsApproval: guard.needsApproval,
                execute: executeGuarded(definition, name, guard, call, args =>
                    runTableView(loaded, resolveInputs(inputs, args, definition, call), call)
                ),
            });
        }
    }

    // Skills are listed in the instructions by name and description; the content loads on demand.
    const activeSkills = skills.filter(skill => isActive(skill) && skill.name);
    if (activeSkills.length) {
        tools.load_skill = tool({
            description: 'Load the full content of one of your skills before doing the job it covers.',
            inputSchema: jsonSchema({
                type: 'object',
                properties: { name: { type: 'string', enum: activeSkills.map(skill => skill.name) } },
                required: ['name'],
                additionalProperties: false,
            }),
            execute: async ({ name }: { name: string }) =>
                activeSkills.find(skill => skill.name === name)?.content || '',
        });
    }

    if (call.files?.reads) {
        tools.read_file = tool({
            description:
                'See again a file of this turn by its id (file_1). You see a file once, when it comes in, then only its id.',
            inputSchema: jsonSchema({
                type: 'object',
                properties: { id: { type: 'string' } },
                required: ['id'],
                additionalProperties: false,
            }),
            execute: async ({ id }: { id: string }, { toolCallId }) => call.files.reread(id, toolCallId),
        });
    }

    return tools;
}
