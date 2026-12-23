import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context as HonoContext } from 'hono';
import { getConnections, resolveConnection } from '../../services/connection.service.js';

/**
 * Slack signs every request of a Slack app (events, interactivity) with the app's signing secret: the Slack connection
 * whose secret matches, whose bot then answers, or null.
 */
export function signingConnection(c: HonoContext, body: string) {
    const timestamp = c.req.header('x-slack-request-timestamp');
    const signature = c.req.header('x-slack-signature') || '';
    if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return null;
    return (
        Object.values(getConnections() as Record<string, any>)
            .filter(connection => connection.integration === 'slack')
            .map(connection => resolveConnection(connection))
            .filter(connection => connection?.config?.signingSecret)
            .find(({ config }) => {
                const expected = Buffer.from(
                    `v0=${createHmac('sha256', config.signingSecret).update(`v0:${timestamp}:${body}`).digest('hex')}`
                );
                const given = Buffer.from(signature);
                return given.length === expected.length && timingSafeEqual(given, expected);
            }) || null
    );
}
