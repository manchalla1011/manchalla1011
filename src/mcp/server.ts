import { McpServer, fromJsonSchema, type CallToolResult, type ToolAnnotations } from '@modelcontextprotocol/server';
import { SkillsExtension, memorySkillFiles } from '@modelcontextprotocol/server/ext/skills';
import { assertAccessRules, executeAccessMiddlewares } from '../routes/shared/accessControl.ts';
import {
    packagedExecutionData,
    prepareWorkflowExecution,
    type WorkflowExecutionData,
} from '../services/workflowExecution.service.ts';
import wewebService from '../services/weweb.service.js';
import MCP_SERVER from '../data/mcp.json' with { type: 'json' };
import {
    buildSchema,
    loadTableView,
    resolveInputs,
    runTableView,
    runWorkflow,
    tableViewInputs,
    toToolError,
    toToolName,
    toToolOutput,
    workflowInputs,
    type AgentCallContext,
    type AgentSkillDefinition,
    type AgentToolDefinition,
} from '../agents/tools.ts';

/** Sent to the assistant as hints, which it reads to decide when to ask the user before running the tool. */
export type McpToolEffect = 'read' | 'change' | 'delete';

export type McpToolDefinition = Pick<
    AgentToolDefinition,
    'id' | 'name' | 'useWhen' | 'source' | 'parameters' | 'disabled'
> & {
    effect?: McpToolEffect;
    /** A Function tool's access, as a workflow's: rule, roles, and middlewares. Only Full access keys see its Project key tools. */
    security?: Omit<NonNullable<AgentToolDefinition['security']>, 'accessRule'> & {
        accessRule?: 'public' | 'authenticated' | 'projectKey';
        accessMiddlewares?: Array<{ workflowId?: string; parameters?: unknown }>;
    };
};

export type McpServerDefinition = {
    id: string;
    enabled: boolean;
    /** The app's sign-in page, where an assistant's user signs in. */
    signInPageId?: string | null;
    config: {
        instructions?: string;
        consentPageId?: string | null;
        tools?: McpToolDefinition[];
        /** An agent's skills, shaped alike: name, when to use it (description) and markdown content. */
        skills?: Array<Pick<AgentSkillDefinition, 'id' | 'name' | 'description' | 'content' | 'disabled'>>;
        /** Who can connect. Users sign in (OAuth), on by default; project keys (WW-7158), off by default. */
        connections?: { users?: boolean; keys?: boolean };
    };
};

/**
 * The connections a server accepts. Users sign in through WeWeb Auth (without it, anonymously, Public tools only), never
 * on an internal app, whose people sign in with their company account. Project keys need neither.
 */
export function getMcpConnections(mcpServer: McpServerDefinition, { internalApp }: { internalApp: boolean }) {
    const connections = mcpServer.config?.connections;
    return { users: connections?.users !== false && !internalApp, keys: connections?.keys === true };
}

/**
 * Who calls the server. A user signed in through OAuth, or nobody when the app has no WeWeb Auth (Public tools only); or
 * a project key, which sees the Public tools and, with Full access, the Project key tools.
 */
export type McpConnection = {
    kind: 'user' | 'key';
    auth: AgentCallContext['auth'] & { key?: { name: string } | null };
};

export type McpCallContext = Omit<AgentCallContext, 'auth'> & { connection: McpConnection };

export type McpTool = {
    name: string;
    title: string;
    description: string;
    inputSchema: Record<string, unknown>;
    annotations: ToolAnnotations;
    run: (args: Record<string, unknown>) => Promise<unknown>;
};

const ANNOTATIONS: Record<McpToolEffect, ToolAnnotations> = {
    read: { readOnlyHint: true },
    change: { readOnlyHint: false, destructiveHint: false },
    delete: { readOnlyHint: false, destructiveHint: true },
};

/** The editor's server reads the MCP Server live; a published one serves the one packaged at publish. */
export async function loadMcpServer(options: { socketId?: string; editorUserId?: string } = {}) {
    if (process.env.ENV === 'editor') {
        const result = await wewebService.getMcpServer(options);
        if (!result) return null;
        const { mcpServer, ...executionData } = result;
        return { mcpServer: mcpServer as McpServerDefinition, executionData: executionData as WorkflowExecutionData };
    }
    const mcpServer = MCP_SERVER as McpServerDefinition;
    return mcpServer?.id ? { mcpServer, executionData: packagedExecutionData } : null;
}

const canUse = (security: McpToolDefinition['security'], auth: McpConnection['auth']) => {
    try {
        assertAccessRules(security, auth);
        return true;
    } catch {
        return false;
    }
};

/** A Function tool's middlewares run before it, as on an endpoint: a refusal (Send Response) is the tool's error. */
async function runToolMiddlewares(
    security: McpToolDefinition['security'],
    parameters: Record<string, unknown>,
    call: AgentCallContext
) {
    if (!security?.accessMiddlewares?.length) return;
    const context: Record<string, any> = {
        ...prepareWorkflowExecution(call.executionData),
        env: call.env,
        auth: call.auth,
        parameters,
        workflowResponse: null,
        workflowStreamStarted: true,
    };
    if (await executeAccessMiddlewares(security, call.executionData.workflows, context, call.socketId ?? null)) {
        const { body } = context.workflowResponse?.metadata || {};
        throw new Error(
            (typeof body === 'string' ? body : body?.message || body?.error) ||
                'Refused by the access rules of this tool'
        );
    }
}

/**
 * The tools this connection may call, as agents build theirs: inputs from the Function or the view, filled by the
 * assistant, a default or a fixed value. A tool the connection may not use is left out: the assistant never lists it,
 * and a call to it finds no tool.
 */
export async function buildMcpTools(definitions: McpToolDefinition[], call: McpCallContext): Promise<McpTool[]> {
    const agentCall = { ...call, auth: call.connection.auth };
    const used = new Set<string>([GET_SKILL]);
    const tools: McpTool[] = [];
    for (const definition of definitions.filter(definition => !definition.disabled && definition.source)) {
        // Saved without one, a Function is taken to change data, a view to read it: what the editor sets.
        const annotations =
            ANNOTATIONS[definition.effect || (definition.source.type === 'workflow' ? 'change' : 'read')];
        if (definition.source.type === 'workflow') {
            const { workflowId } = definition.source;
            const workflow = call.executionData.workflows.find(workflow => workflow.id === workflowId);
            // Only Functions: an endpoint answers in HTTP (status, headers, cookies) that a tool cannot carry.
            if (!workflow || workflow.trigger || !canUse(definition.security, agentCall.auth)) continue;
            const inputs = workflowInputs(workflow);
            tools.push({
                name: toToolName(definition.name, used),
                title: workflow.name || definition.name,
                description: definition.useWhen || workflow.description || definition.name,
                inputSchema: buildSchema(inputs, definition.parameters).jsonSchema as Record<string, unknown>,
                annotations,
                run: async args => {
                    const parameters = resolveInputs(inputs, args, definition, agentCall);
                    await runToolMiddlewares(definition.security, parameters, agentCall);
                    return runWorkflow(workflow, parameters, agentCall);
                },
            });
        } else {
            const loaded = await loadTableView(definition.source.tableViewId, agentCall);
            // A view tool keeps the view's access; its middlewares run with the call.
            if (!loaded || !canUse(loaded.tableView.security, agentCall.auth)) continue;
            const inputs = tableViewInputs(loaded.tableView);
            tools.push({
                name: toToolName(definition.name, used),
                title: loaded.tableView.name || definition.name,
                description: definition.useWhen || loaded.tableView.description || definition.name,
                inputSchema: buildSchema(inputs, definition.parameters).jsonSchema as Record<string, unknown>,
                annotations,
                run: args => runTableView(loaded, resolveInputs(inputs, args, definition, agentCall), agentCall),
            });
        }
    }
    return tools;
}

/** A tool's answer: its result as text, and as structured content when it is an object. */
async function callMcpTool(tool: McpTool, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
        const output = toToolOutput(await tool.run(args || {}));
        const isObject = !!output && typeof output === 'object' && !Array.isArray(output);
        return {
            content: [{ type: 'text', text: JSON.stringify(output) }],
            ...(isObject ? { structuredContent: output as Record<string, unknown> } : {}),
        };
    } catch (error) {
        return { isError: true, content: [{ type: 'text', text: toToolError(error).message }] };
    }
}

const GET_SKILL = 'get_skill';

/** The skills assistants read, named as the Skills extension requires: lowercase letters, digits and hyphens. */
function getMcpSkills(mcpServer: McpServerDefinition) {
    const used = new Set<string>();
    return (mcpServer.config?.skills || [])
        .filter(skill => !skill.disabled && skill.name)
        .map(skill => {
            const name = toToolName(skill.name, used).replace(/_/g, '-');
            return { name, description: skill.description || skill.name, content: skill.content || '' };
        });
}

/**
 * Skills go out twice: through the Skills extension (SEP-2640), for the clients that support it, and as a list in the
 * instructions with a get_skill tool, for the others.
 */
export async function buildMcpServer(mcpServer: McpServerDefinition, tools: McpTool[]) {
    const skills = getMcpSkills(mcpServer);
    const instructions = [
        mcpServer.config?.instructions,
        skills.length &&
            `## Skills\nBefore a job one of these skills covers, read it with ${GET_SKILL}.\n${skills
                .map(skill => `- ${skill.name}: ${skill.description}`)
                .join('\n')}`,
    ]
        .filter(Boolean)
        .join('\n\n');
    const server = new McpServer(
        { name: 'weweb-app', version: '1.0.0' },
        { ...(instructions ? { instructions } : {}), capabilities: { tools: {} } }
    );
    for (const tool of tools) {
        server.registerTool(
            tool.name,
            {
                title: tool.title,
                description: tool.description,
                inputSchema: fromJsonSchema(tool.inputSchema as any),
                annotations: { title: tool.title, ...tool.annotations },
            },
            (args: Record<string, unknown>) => callMcpTool(tool, args)
        );
    }
    if (skills.length) {
        server.registerTool(
            GET_SKILL,
            {
                title: 'Get skill',
                description: 'Read one of the skills listed in the instructions, before doing the job it covers.',
                inputSchema: fromJsonSchema({
                    type: 'object',
                    properties: { name: { type: 'string', enum: skills.map(skill => skill.name) } },
                    required: ['name'],
                    additionalProperties: false,
                } as any),
                annotations: { title: 'Get skill', readOnlyHint: true },
            },
            async ({ name }: Record<string, unknown>): Promise<CallToolResult> => ({
                content: [{ type: 'text', text: skills.find(skill => skill.name === name)?.content || '' }],
            })
        );
        const files = Object.fromEntries(
            skills.map(skill => [
                `${skill.name}/SKILL.md`,
                // JSON strings are valid YAML: a description with a colon or a quote stays one value.
                `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.content}`,
            ])
        );
        (await SkillsExtension.load(memorySkillFiles(files), { onWarning: () => {} })).attach(server);
    }
    return server;
}
