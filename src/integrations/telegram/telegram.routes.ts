import type { Context as HonoContext } from 'hono';
import triggerCore from '../../core/trigger.core.js';
import { answerChangesFromTelegram, answerFromTelegram } from './approval.telegram.actions.ts';

import { getWebhookConfig } from '../../services/webhook.service.ts';
import type { WebhookConnection } from '../../services/webhook.service.ts';

export const webhooks = Object.freeze({
    POST: async (
        c: HonoContext,
        connection: WebhookConnection,
        startupConfig: Record<string, string>
    ) => {
        const { webhookSecretKey, botToken } = getWebhookConfig(connection, startupConfig) || {};
        if (!webhookSecretKey) return;

        if (c.req.header('x-telegram-bot-api-secret-token') !== webhookSecretKey) return c.json({}, 400);

        const update = await c.req.json();
        const triggerOptions = {
            socketId: c.req.header('ww-socket-id'),
            editorUserId: c.req.header('ww-editor-user-id'),
            honoContext: c,
        };
        // The taps and replies of an agent approval are answered here, not handed to the workflows.
        if (update?.message) {
            if (await answerChangesFromTelegram(update.message, botToken)) return c.json({}, 200);
            await triggerCore.execute('telegram/message', update.message, triggerOptions);
        } else if (update?.callback_query) {
            if (await answerFromTelegram(update.callback_query, botToken)) return c.json({}, 200);
            await triggerCore.execute('telegram/callback-query', update.callback_query, triggerOptions);
        } else {
            return c.json({ ignored: true }, 200);
        }

        return c.json({}, 200);
    },
});
