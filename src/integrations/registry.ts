import type { Context } from 'hono';
import { Hono } from 'hono';
import { ensureWWAuth } from '../middlewares/weweb.middlewares.js';
import { resolveConnectionConfig } from '../services/connection.service.js';
import { isEditorRuntimeEnabled } from '../services/editorRuntime.service.ts';
import { registerWebhook } from '../services/webhook.service.ts';
import type { WebhookConnection } from '../services/webhook.service.ts';
import CONNECTIONS from '../data/connections.json' with { type: 'json' };
import { integrationRuntime } from './catalog.ts';
import type { IntegrationRuntime } from './runtime.ts';

export function createIntegrationRouters(runtime: IntegrationRuntime, connections: Record<string, Omit<WebhookConnection, 'id'>> = CONNECTIONS) {
    const app = new Hono();
    const editor = new Hono();
    const publicApp = new Hono();
    if (process.env.ENV === 'editor') {
        app.use('*', ensureWWAuth);
        editor.use('*', ensureWWAuth);
        editor.use('*', async (c: Context, next) => {
            if (c.req.method !== 'GET' && c.req.method !== 'DELETE') {
                const { connection } = await c.req.json();
                if (connection) c.set('connection', resolveConnectionConfig(connection.config));
            }
            await next();
        });
    }
    for (const definition of runtime.definitions) {
        for (const route of definition.http || []) {
            if (route.requiresAuthSecret && !process.env.AUTH_SECRET) continue;
            const router = { app, editor, public: publicApp }[route.audience];
            router.on(route.methods, route.path, async (context, next) => {
                const handler = await runtime.load(route.load);
                return (await handler(context)) || next();
            });
        }
        for (const [id, storedConnection] of Object.entries(connections)) {
            const connection = { ...storedConnection, id };
            if (connection.integration !== definition.id) continue;
            // Routes are fixed at build/startup. Secrets are resolved fresh inside each handler in the editor.
            const config: Record<string, string> = {};
            for (const [key, value] of Object.entries(resolveConnectionConfig(connection.config) || {})) {
                if (typeof value === 'string') config[key] = value;
            }
            if (config.webhookEnabled !== 'TRUE' || !config.webhookPath) continue;
            for (const webhook of definition.webhooks || []) {
                if (!isEditorRuntimeEnabled() && webhook.requiredConfig.some(key => !config[key])) continue;
                for (const method of webhook.methods) {
                    registerWebhook(publicApp, method, config.webhookPath, async context => {
                        const handler = await runtime.load(webhook.load);
                        return handler(context, connection, config);
                    });
                }
            }
        }
    }
    return { app, editor, publicApp };
}

export const { app, editor, publicApp } = createIntegrationRouters(integrationRuntime);
