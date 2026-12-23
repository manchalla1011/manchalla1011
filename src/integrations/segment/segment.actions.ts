import { createSegmentClient } from './segment.utils.ts';

export const actions = Object.freeze({
    'segment/identify': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const analytics = createSegmentClient(context.connection);

        return analytics.identify({
            userId: args.userId,
            anonymousId: args.anonymousId,
            traits: args.traits,
            timestamp: args.timestamp,
            context: args.context,
            integrations: args.integrations,
            messageId: args.messageId,
        });
    },
    'segment/track': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const analytics = createSegmentClient(context.connection);

        return analytics.track({
            userId: args.userId,
            anonymousId: args.anonymousId,
            event: args.event,
            properties: args.properties,
            timestamp: args.timestamp,
            context: args.context,
            integrations: args.integrations,
            messageId: args.messageId,
        });
    },
    'segment/group': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const analytics = createSegmentClient(context.connection);

        return analytics.group({
            userId: args.userId,
            anonymousId: args.anonymousId,
            groupId: args.groupId,
            traits: args.traits,
            timestamp: args.timestamp,
            context: args.context,
            integrations: args.integrations,
            messageId: args.messageId,
        });
    },
    'segment/page': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const analytics = createSegmentClient(context.connection);

        return analytics.page({
            userId: args.userId,
            anonymousId: args.anonymousId,
            name: args.name,
            category: args.category,
            properties: args.properties,
            timestamp: args.timestamp,
            context: args.context,
            integrations: args.integrations,
            messageId: args.messageId,
        });
    },
    'segment/alias': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const analytics = createSegmentClient(context.connection);

        return analytics.alias({
            previousId: args.previousId,
            userId: args.userId,
            timestamp: args.timestamp,
            context: args.context,
            integrations: args.integrations,
            messageId: args.messageId,
        });
    },
    'segment/screen': async ({ args = {} }: ActionParams, context: ActionContext) => {
        const analytics = createSegmentClient(context.connection);

        return analytics.screen({
            userId: args.userId,
            anonymousId: args.anonymousId,
            name: args.name,
            category: args.category,
            properties: args.properties,
            timestamp: args.timestamp,
            context: args.context,
            integrations: args.integrations,
            messageId: args.messageId,
        });
    },
});
