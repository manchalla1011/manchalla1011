import { createTrackClient } from './customerio.utils.ts';

export const actions = Object.freeze({
    'customerio/track-identify': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.identify(args.customer_id, args.data);
    },
    'customerio/track-event': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.track(args.customer_id, args.data);
    },
    'customerio/track-anonymous': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.trackAnonymous(args.anonymous_id, args.data);
    },
    'customerio/track-destroy': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.destroy(args.customer_id);
    },
    'customerio/track-add-device': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.addDevice(args.customer_id, args.device_id, args.platform, args.data);
    },
    'customerio/track-delete-device': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.deleteDevice(args.customer_id, args.device_token);
    },
    'customerio/track-suppress': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.suppress(args.customer_id);
    },
    'customerio/track-unsuppress': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.unsuppress(args.customer_id);
    },
    'customerio/track-merge-customers': async ({ args }: ActionParams, context: ActionContext) => {
        const cio = createTrackClient(context.connection);

        return await cio.mergeCustomers(
            args.primary_id_type,
            args.primary_id,
            args.secondary_id_type,
            args.secondary_id
        );
    },
});
