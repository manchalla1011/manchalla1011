import type { ThreadAnswer } from '../agents/channels.ts';
import type { AgentApproval, AgentChannel } from '../agents/storage.ts';
import type { AppAccessAuth } from '../core/appAccess.core.ts';
import type { Context } from 'hono';
import type { DriverContract } from 'flydrive/types';

export type Loader<T> = () => Promise<T>;
export type ApprovalUpdate = (delivery: NonNullable<AgentApproval['deliveries']>[number], approval: AgentApproval) => Promise<unknown>;
export type ChatAppAnswer = (thread: AgentChannel, answer: ThreadAnswer) => Promise<unknown>;
export type HookHandler = (context: Context, event: any) => unknown | Promise<unknown>;
export type HttpHandler = (context: Context) => Response | undefined | Promise<Response | undefined>;
export type BindingFactory = (connection: ConnectionConfig) => unknown;
export type StorageDriverFactory = (
    visibility: 'public' | 'private',
    connection: ConnectionConfig,
    runtime: StorageRuntimeConfig
) => DriverContract;
export type HttpCapability = {
    audience: 'app' | 'editor' | 'public';
    methods: string[];
    path: string;
    load: Loader<HttpHandler>;
    requiresAuthSecret?: boolean;
};
export type WebhookCapability = {
    methods: Array<'GET' | 'POST'>;
    requiredConfig: string[];
    load: Loader<(context: Context, connection: any, startup: Record<string, string>) => Promise<Response | undefined>>;
};

export interface IntegrationDefinition {
    id: string;
    actions?: Record<string, Loader<ActionHandler>>;
    hooks?: Record<string, Loader<HookHandler>>;
    tableViews?: Record<string, Loader<TableViewHandler>>;
    storageDrivers?: Record<string, Loader<StorageDriverFactory>>;
    approvalUpdates?: Record<string, Loader<ApprovalUpdate>>;
    chatAppAnswers?: Record<string, Loader<ChatAppAnswer>>;
    binding?: Loader<BindingFactory>;
    auth?: Loader<() => AppAccessAuth | null>;
    http?: HttpCapability[];
    webhooks?: WebhookCapability[];
}

/** Definition files contain discovery data and literal imports, never SDK imports or credentials. */
export function defineIntegration<T extends IntegrationDefinition>(definition: T): Readonly<T> {
    for (const field of ['actions', 'hooks', 'tableViews', 'storageDrivers', 'approvalUpdates', 'chatAppAnswers'] as const) {
        if (definition[field]) Object.freeze(definition[field]);
    }
    return Object.freeze(definition);
}
