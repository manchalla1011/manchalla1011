import { deleteConversations, renameConversation } from '../../agents/storage.ts';

const DAY_MS = 24 * 3600 * 1000;

// Admin actions of backend workflows: the builder's workflow decides who may use them.
export const actions = Object.freeze({
    // In a workflow on "On AI agent run starting": the run does not start, and whoever started it gets the message.
    'agent-refuse-run': async ({ args = {} }: ActionParams, context: any) => {
        const { refuseStartingRun } = await import('../../agents/agent.ts');
        if (!refuseStartingRun(String(args.message ?? '').trim())) {
            throw new Error('Refuse the run only works in a workflow on "On AI agent run starting"');
        }
        context.workflow.stop = true;
        return { refused: true };
    },
    'agent-rename-conversation': async ({ args = {} }: ActionParams) => {
        if (!args.conversationId) throw new Error('Give the id of the conversation to rename');
        return renameConversation(String(args.conversationId), String(args.title ?? '').trim() || null);
    },
    'agent-delete-conversation': async ({ args = {} }: ActionParams) => {
        if (!args.conversationId) throw new Error('Give the id of the conversation to delete');
        const deleted = await deleteConversations({
            conversationId: String(args.conversationId),
            agentId: null,
            userId: null,
            before: null,
        });
        return { deleted };
    },
    'agent-delete-conversations': async ({ args = {} }: ActionParams) => {
        const olderThanDays = Number(args.olderThanDays) || 0;
        if (!args.userId && !olderThanDays) {
            throw new Error('Give a user, an age in days, or both: this action never deletes every conversation');
        }
        const deleted = await deleteConversations({
            conversationId: null,
            agentId: args.agentId ? String(args.agentId) : null,
            userId: args.userId ? String(args.userId) : null,
            before: olderThanDays ? new Date(Date.now() - olderThanDays * DAY_MS).toISOString() : null,
        });
        return { deleted };
    },
});
