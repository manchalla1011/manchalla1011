import { createHmac, timingSafeEqual } from 'node:crypto';
import { getPageUrl } from '../integrations/utils.ts';

// The token is the approver's credential, valid for that one approval. Signed with a key derived from the project
// secret: signed with the secret itself, it would also pass as the editor server's signed access cookie.
export function approvalToken(approvalId: string) {
    const secret = process.env.WEWEB_PROJECT_SECRET;
    if (!secret) throw new Error('The project secret is missing: approval links cannot be signed');
    const key = createHmac('sha256', secret).update('agent-approval').digest();
    return createHmac('sha256', key).update(approvalId).digest('base64url');
}

/**
 * Where another system reads and answers the approval, with its token. The local dev server is reached on its own
 * origin, while its SERVER_URL names the deployed editor server.
 */
export function approvalApiUrl(approvalId: string, requestOrigin?: string) {
    const base = process.env.NODE_ENV === 'development' && requestOrigin ? requestOrigin : process.env.SERVER_URL;
    return `${base}/api/ww/agent-approvals/${approvalId}`;
}

/** The agent's approval page, a page of the app, opened on that approval; null without one. Never given to the model. */
export function approvalPageUrl(pageId: string | null | undefined, approvalId: string) {
    if (!pageId) return null;
    return (
        getPageUrl({
            type: 'internal',
            pageId,
            query: [
                { name: 'approvalId', value: approvalId },
                { name: 'token', value: approvalToken(approvalId) },
            ],
        }) ?? null
    );
}

export function isApprovalToken(approvalId: string, token: unknown) {
    const expected = Buffer.from(approvalToken(approvalId));
    const given = Buffer.from(typeof token === 'string' ? token : '');
    return given.length === expected.length && timingSafeEqual(given, expected);
}
