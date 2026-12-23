import { createHmac } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { HTTPException } from 'hono/http-exception';
import { acceptsManagementBrowser } from '../../middlewares/editorBrowserOrigin.js';
import { getAppUrls } from '../../core/config.core.js';
import { canvasUserProfile } from '../../integrations/weweb-auth/userData.ts';
import { applyDebugAuth } from '../../middlewares/auth.middlewares.js';
import hooksCore from '../../core/hooks.core.js';
import { getConnections, resolveConnection } from '../../services/connection.service.js';

const lifetime = 120;
const purpose = 'weweb-project-canvas-v1';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// WW-7417, temporary until the end of February 2027: builders other than WeWeb admins run the canvas on the editor's own
// origin, the historic `<editor>/ww_front/<page>`, when this server also accepts isolated canvases.
export function isLegacyProjectCanvas(origin) {
    if (process.env.ENV !== 'editor' || !uuid.test(process.env.WEWEB_PROJECT_ID || '')) return false;
    try {
        const allowed = JSON.parse(process.env.WEWEB_EDITOR_CANVAS_ORIGINS || '[]');
        return Array.isArray(allowed) && allowed.length > 0 && typeof origin === 'string' && origin.startsWith('https://') &&
            new URL(origin).origin === origin && getAppUrls().includes(origin);
    } catch {
        return false;
    }
}

export function isProjectCanvas(origin) {
    if (process.env.ENV !== 'editor' || !uuid.test(process.env.WEWEB_PROJECT_ID || '')) return false;
    if (isLegacyProjectCanvas(origin)) return true;
    try {
        const allowed = JSON.parse(process.env.WEWEB_EDITOR_CANVAS_ORIGINS || '[]');
        const url = new URL(origin);
        return Array.isArray(allowed) && allowed.includes(origin) && url.origin === origin &&
            url.hostname.split('.')[0] === process.env.WEWEB_PROJECT_ID &&
            (url.protocol === 'https:' || (process.env.WEWEB_ENV === 'local' && url.protocol === 'http:' && url.hostname.endsWith('.localhost')));
    } catch {
        return false;
    }
}

function key() {
    if (!process.env.WEWEB_PROJECT_SECRET) throw new HTTPException(503);
    return createHmac('sha256', process.env.WEWEB_PROJECT_SECRET).update(purpose).digest();
}

// The editor selects a WeWeb Auth test user. Supabase users instead sign in inside
// the canvas. A leftover editor cookie must neither select their user nor prevent startup.
function directConnection() {
    const { AUTH_INTEGRATION, AUTH_CONNECTION_ID } = process.env;
    if (AUTH_INTEGRATION !== 'supabase' || !uuid.test(AUTH_CONNECTION_ID)) return null;
    return AUTH_CONNECTION_ID;
}

export async function issueCanvasSession(c) {
    const manager = c.req.header('origin');
    if (!manager || !c.get('wwAuthorized') || !acceptsManagementBrowser(c.req.raw.headers)) throw new HTTPException(403);
    const { origin, session, principal } = await c.req.json().catch(() => ({}));
    if (principal !== undefined) throw new HTTPException(400);
    if (!isProjectCanvas(origin) || !uuid.test(session)) throw new HTTPException(400);
    if (isLegacyProjectCanvas(origin)) {
        if (origin !== manager) throw new HTTPException(403);
    } else {
        const managerLabel = new URL(manager).hostname.split('.')[0];
        if (managerLabel.endsWith('-editor-dev') !== (new URL(origin).hostname.split('.')[1] === 'editor-canvas-dev')) {
            throw new HTTPException(403);
        }
    }
    const connectionId = directConnection();
    const identity = connectionId ? null : c.get('user');
    const userId = identity?.id;
    if (identity && (typeof userId !== 'string' || !userId || userId.length > 256 || process.env.AUTH_INTEGRATION !== 'weweb-auth')) {
        throw new HTTPException(409, { message: 'This provider needs a project-scoped preview session.' });
    }
    const roles = Array.isArray(identity?.roles) ? identity.roles : [];
    if (roles.length > 256 || roles.some(role => typeof role !== 'string' || role.length > 256)) {
        throw new HTTPException(409, { message: 'The selected user profile exceeds the canvas session limits.' });
    }
    const token = await new SignJWT({
        session,
        subjectId: userId || null,
        provider: process.env.AUTH_INTEGRATION || null,
        connectionId,
    })
        .setProtectedHeader({ alg: 'HS256', typ: purpose })
        .setIssuer(process.env.WEWEB_PROJECT_ID).setAudience(origin).setIssuedAt().setExpirationTime(lifetime + 's')
        .sign(key());
    c.header('Cache-Control', 'no-store');
    // Project request logs are visible to project members. Never clone or log this response.
    c.set('omitProjectRequestLog', true);
    return c.json({
        token,
        expiresIn: lifetime,
        ...(connectionId && { directAuth: { integration: process.env.AUTH_INTEGRATION, connectionId } }),
        user: identity ? { id: userId, roles, name: typeof identity.name === 'string' ? identity.name.slice(0, 256) : null } : null,
    });
}

// Profile reads use the same verified subject as other project data, independently of credential renewal.
export function readCanvasProfile(c) {
    const user = c.get('user');
    if (!user || user.id !== c.get('canvasSubject')) throw new HTTPException(403);
    c.set('omitProjectRequestLog', true);
    c.header('Cache-Control', 'no-store');
    return c.json({ ...canvasUserProfile(user), id: user.id, roles: user.roles || [], name: user.name || null });
}

// Browsers omit Origin on a same-origin GET. The historic canvas (WW-7417) shares this server's editor origin, so it
// is then identified by its referrer; the token audience still binds the request to that canvas. Some corporate
// proxies strip the referrer: `sec-fetch-site: same-origin`, which page code can't set, then proves the request came
// from one of this server's own editor origins, and the token audience must name one of them. The request host isn't
// reliable behind CloudFront, so this can't tell the editor from its -dev twin; a token for one is only minted on that
// same origin (issueCanvasSession), which code on the other can't read.
function canvasRequestOrigins(c) {
    const origin = c.req.header('origin');
    // Browsers without Fetch Metadata send no sec-fetch-site; a cross-origin request carries Origin.
    const site = c.req.header('sec-fetch-site');
    if (origin || (site !== undefined && site !== 'same-origin')) return [origin];
    const referer = c.req.header('referer');
    if (!referer) return site === 'same-origin' ? getAppUrls().filter(isLegacyProjectCanvas) : [];
    try {
        const referrer = new URL(referer).origin;
        return isLegacyProjectCanvas(referrer) ? [referrer] : [];
    } catch {
        return [];
    }
}

export async function requireCanvasSession(c, next) {
    const origins = canvasRequestOrigins(c);
    if (!origins.length || !origins.every(isProjectCanvas) || c.req.header('cookie')) throw new HTTPException(403);
    // Project code can set ordinary request headers. Only the preview protocol may set the context.
    for (const header of c.req.raw.headers.keys()) if (header.startsWith('ww-')) throw new HTTPException(403);
    // CloudFront signs the Lambda origin request with its own Authorization header.
    // Keep accepting bearer grants from editor bundles already loaded in browsers.
    const authorization = c.req.header('authorization');
    const token = c.req.header('x-canvas-token') ?? (authorization?.startsWith('Bearer ') ? authorization.slice(7) : '');
    if (!token || token.length > 4096) throw new HTTPException(401);
    let subject;
    const signingKey = key();
    try {
        const { payload } = await jwtVerify(token, signingKey, {
            algorithms: ['HS256'], typ: purpose, issuer: process.env.WEWEB_PROJECT_ID,
            audience: origins, maxTokenAge: lifetime, requiredClaims: ['exp', 'iat', 'aud', 'iss'],
        });
        if (!uuid.test(payload.session) || payload.session !== c.req.header('x-canvas-session') ||
            payload.provider !== (process.env.AUTH_INTEGRATION || null) ||
            (payload.connectionId ?? null) !== directConnection()) throw Error();
        subject = payload.subjectId;
        if (subject !== null && (typeof subject !== 'string' || payload.provider !== 'weweb-auth')) throw Error();
    } catch {
        throw new HTTPException(401);
    }
    c.set('canvasSubject', subject);
    return next();
}

export async function loadCanvasIdentity(c, next) {
    // The token never carries provider access tokens, roles or profile claims. Refresh the
    // selected identity on the project server so application checks use its current permissions.
    const userId = c.get('canvasSubject');
    if (userId) {
        await applyDebugAuth(c, { userId });
        if (c.get('user')?.id !== userId) throw new HTTPException(403);
    }
    const appAuth = c.req.header('x-canvas-app-auth');
    if (appAuth !== undefined) await loadDirectUser(c, appAuth);
    return next();
}

// Only Supabase determines the user and roles. Keep the verified access token request-local
// so the workflow route can restore the app session without forwarding the transport header.
async function loadDirectUser(c, appAuth) {
    const connectionId = directConnection();
    const provider = process.env.AUTH_INTEGRATION;
    const [integration, id, token, extra] = appAuth.split(' ');
    if (!connectionId || id !== connectionId || integration !== provider || !token || extra !== undefined ||
        token.length > 8192 || !/^[\x21-\x7e]+$/.test(token)) throw new HTTPException(401);
    const connection = resolveConnection(getConnections()[connectionId]);
    if (!connection || connection.integration !== provider) throw new HTTPException(401);
    try {
        await hooksCore.execute(c, `auth-refresh/integration:${provider}`, { connection, session: { access_token: token } });
    } catch {
        // Match the published app's sessionMiddleware. An unverified app identity
        // is anonymous. The endpoint or view still enforces its own access rule.
        c.set('user', null);
    }
    if (!c.get('user')) {
        c.set('session', null);
        return;
    }
    c.set('canvasAccessToken', token);
}

// Project-defined headers are inputs to the workflow. They cannot replace the
// transport headers that authenticate the reader or supply an editor context.
export function readCanvasWorkflowHeaders(value) {
    const headers = new Headers();
    if (!value) return headers;
    try {
        if (value.length > 8192) throw Error();
        const entries = JSON.parse(decodeURIComponent(value));
        if (!entries || typeof entries !== 'object' || Array.isArray(entries) || Object.keys(entries).length > 64) throw Error();
        for (const [name, entry] of Object.entries(entries)) {
            if (!/^[a-z0-9_-]{1,128}$/i.test(name) || /^(ww-|x-canvas-|sec-|proxy-|x-forwarded-|cookie$|host$|origin$)/i.test(name)) throw Error();
            if (!['string', 'number', 'boolean'].includes(typeof entry)) throw Error();
            headers.set(name, entry);
        }
        return headers;
    } catch {
        throw new HTTPException(400, { message: 'Invalid workflow input headers.' });
    }
}
