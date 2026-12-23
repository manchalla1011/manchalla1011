import { isIP } from 'node:net';
import type { Context } from 'hono';

// The visitor's address, read by better-auth for its rate limits and sessions (`advanced.ipAddress.ipAddressHeaders`).
export const CLIENT_IP_HEADER = 'x-ww-client-ip';

/**
 * The visitor's address: the first address in x-forwarded-for, as better-auth 1.5 took it. CloudFront's lists the
 * visitor, then its own hops, and better-auth 1.7 only trusts a header holding one address: it would count every visitor
 * of an app as one. The client can choose that first entry, as before: it identifies a visitor for rate limits, and
 * proves nothing. Without one, the address that connected: the Lambda's caller, or a self-hosted server's peer.
 */
export function getClientIp(c: Context): string | null {
    // A proxy that hides addresses writes `unknown`: the next entry is the address CloudFront saw.
    const forwarded = (c.req.header('x-forwarded-for') ?? '').split(',').map(entry => entry.trim());
    const first = forwarded.find(entry => isIP(entry));
    if (first) return first;
    const peer = c.env?.requestContext?.http?.sourceIp || c.env?.incoming?.socket?.remoteAddress;
    return typeof peer === 'string' && isIP(peer) ? peer : null;
}

/**
 * The headers of a request handed to better-auth: the host the browser used, which CloudFront sends as x-tenant-host
 * (better-auth reads Host, and ignores x-forwarded-host, which anyone can send), and the visitor's address, resolved
 * here: a client-sent x-ww-client-ip is dropped.
 */
export function getAuthRequestHeaders(c: Context): Headers {
    const headers = new Headers(c.req.raw.headers);
    const tenantHost = c.req.header('x-tenant-host');
    if (tenantHost) headers.set('host', tenantHost);
    headers.delete(CLIENT_IP_HEADER);
    const ip = getClientIp(c);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    return headers;
}
