import type { MiddlewareHandler } from 'hono';

// Slack checks its app's Request URL as soon as the app is created: before the bot is saved, so before the Slack
// integration is part of the server's build. The check is answered here in every build, ahead of the editor runtime
// loading (Slack waits 3 s), and by the integration too; the events, by the integration only.
export const slackUrlVerification: MiddlewareHandler = async (c, next) => {
    // Read as text: the integration checks the signature of these very bytes.
    const payload = await c.req
        .text()
        .then(JSON.parse)
        .catch(() => null);
    if (payload?.type === 'url_verification') return c.json({ challenge: payload.challenge });
    return next();
};
