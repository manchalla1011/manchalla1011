import Stripe from 'stripe';
import type { Context as HonoContext } from 'hono';
import triggerCore from '../../core/trigger.core.js';

import { getWebhookConfig } from '../../services/webhook.service.ts';

const RESOURCES_AVAILABLE = [
    'refund',
    'customer.subscription',
    'checkout.session',
    'payment_intent',
    'customer',
    'invoice',
    'charge',
    'product',
    'price',
];

export const webhooks = Object.freeze({
    POST: async (
        c: HonoContext,
        connection: { id: string; integration: string },
        startupConfig: Record<string, string>
    ) => {
        const { secretApiKey, webhookSecretKey } = getWebhookConfig(connection, startupConfig) || {};
        if (!secretApiKey || !webhookSecretKey) return;

        const signature = c.req.header('stripe-signature');
        if (!signature) return c.json({}, 400);

        let event: Stripe.Event;
        try {
            const stripe = new Stripe(secretApiKey);
            event = stripe.webhooks.constructEvent(await c.req.text(), signature, webhookSecretKey);
        } catch (err) {
            return c.json({}, 400);
        }

        const resource = event.type.slice(0, event.type.lastIndexOf('.'));
        if (!RESOURCES_AVAILABLE.includes(resource)) return c.json({ ignored: true }, 200);

        const action = event.type.slice(event.type.lastIndexOf('.') + 1);
        await triggerCore.execute(
            `stripe/${resource}`,
            { ...event.data.object, action },
            {
                socketId: c.req.header('ww-socket-id'),
                editorUserId: c.req.header('ww-editor-user-id'),
                honoContext: c,
            }
        );

        return c.json({}, 200);
    },
});
