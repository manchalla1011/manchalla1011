import { createAuthClient } from 'better-auth/client';
import { magicLinkClient, emailOTPClient } from 'better-auth/client/plugins';
import { getServerUrl } from '@/_common/helpers/code/backendWorkflows.js';
/* wwFront:start */
import { goToAppAccessSignedOut } from '@/_common/helpers/code/appAccessRedirects';
/* wwFront:end */
 
// Links the server sends (emails, provider returns) open the app page. In the editor, that is the editor's page
// address, also from the isolated canvas, as before isolation.
function getAppPageUrl(pageId = '') {
     return wwLib.manager
        ? `${window.location.origin}/${pageId}`
        : `${window.location.origin}${pageId ? wwLib.wwPageHelper.getPagePath(pageId) : ''}`;
}

function getPageUrl(pageConfig = {}) {
    if (pageConfig.type === 'internal') return getAppPageUrl(pageConfig.pageId);
    return pageConfig.url;
}

// In the editor, the page's address is the editor's.
function getPageSearch() {
     // eslint-disable-next-line no-unreachable
    return window.location.search;
}

// Framed by another site, the consent page could get a signed-in user to allow that site's assistant (clickjacking).
// The editor shows pages in its own frame.
function refuseFramedConsent() {
    /* wwFront:start */
    if (window.top !== window.self) throw new Error('The assistant sign-in cannot run inside a frame');
    /* wwFront:end */
}

/** The sign-in request of an assistant (MCP Server) the page was opened with: the signed parameters of the app's OAuth server. */
function getOAuthQuery() {
    const params = new URLSearchParams(getPageSearch());
    const signed = params.getAll('ba_param');
    if (!params.has('sig') || !signed.length) return undefined;
    const query = new URLSearchParams();
    for (const [key, value] of params.entries()) {
        if (key === 'sig' || key === 'ba_param' || signed.includes(key)) query.append(key, value);
    }
    return query.toString();
}

// Signing in or consenting on a page opened by an assistant carries its request on: the server answers with where to
// go next. In the editor, that is the editor's whole tab, not the canvas.
const mcpOAuthClient = () => ({
    id: 'mcp-oauth',
    fetchPlugins: [
        {
            id: 'mcp-oauth',
            name: 'mcp-oauth',
            hooks: {
                async onRequest(context) {
                    const oauthQuery = getOAuthQuery();
                    if (!oauthQuery || context.method === 'GET' || context.method === 'DELETE') return context;
                    const body =
                        typeof context.body === 'string' ? JSON.parse(context.body || '{}') : context.body || {};
                    if (!body.oauth_query) context.body = JSON.stringify({ ...body, oauth_query: oauthQuery });
                    return context;
                },
             },
        },
    ],
});

export default {
    init: async () => {
        return createAuthClient({
            baseURL: getServerUrl(),
            plugins: [magicLinkClient(), emailOTPClient(), mcpOAuthClient()],
            basePath: '/api/auth',
            fetchOptions: {
                credentials: 'include',
                retry: {
                    type: 'linear',
                    attempts: 20,
                    delay: 100,
                    shouldRetry: response => {
                        if (response.status === 429) return true;
                        return false;
                    },
                },
             },
        });
    },
    hooks: {
        'auth-refresh': async ({ instance } = {}) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const backAuthStore = wwLib.store.backAuth;

            try {
                const { data, error } = await instance.getSession();
                if (error) {
                    throw error;
                } else {
                    backAuthStore.session = data?.session;
                    backAuthStore.user = data?.user;
                }
            } catch (error) {
                wwLib.wwLog.error(error);
                backAuthStore.session = null;
                backAuthStore.user = null;
            }
        },
    },
    actions: {
        'mcp-get-consent-request': async () => {
            refuseFramedConsent();
            const oauthQuery = getOAuthQuery();
            if (!oauthQuery) throw new Error('This page was not opened by an assistant signing in');
            const response = await fetch(
                `${getServerUrl()}api/ww/mcp/consent-request?oauth_query=${encodeURIComponent(oauthQuery)}`,
                {
                    credentials: 'include',
                 }
            );
            const data = await response.json().catch(() => ({}));
            if (!response.ok || data.error) throw new Error(data.error?.message || 'Failed to read the request');
            return data;
        },
        'mcp-consent': async ({ args }, { instance }) => {
            refuseFramedConsent();
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const oauthQuery = getOAuthQuery();
            if (!oauthQuery) throw new Error('This page was not opened by an assistant signing in');
            const { data, error } = await instance.$fetch('/oauth2/consent', {
                method: 'POST',
                body: { accept: args.accept !== false, oauth_query: oauthQuery },
            });
            if (error) throw error;
            return data;
        },
        'signin-email': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, password, rememberMe } = args;
            const { data, error } = await instance.signIn.email({
                email,
                password,
                rememberMe: rememberMe !== false, // Default to true
            });

            if (error) throw error;

            const backAuthStore = wwLib.store.backAuth;
            await backAuthStore.refresh();

            return data;
        },
        'signup-email': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, password, displayName, image, redirectURL } = args;
            const { data, error } = await instance.signUp.email({
                email,
                password,
                name: displayName || email,
                image,
                ...(redirectURL ? { callbackURL: getPageUrl(redirectURL) } : {}),
            });

            if (error) throw error;

            const backAuthStore = wwLib.store.backAuth;
            await backAuthStore.refresh();

            return data;
        },
        'signin-social': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { provider, disableRedirect, successPageId, errorPageId, newUserPageId } = args;

            let callbackURL = null;
            let errorCallbackURL = null;
            let newUserCallbackURL = null;

            if (successPageId)
                callbackURL = getAppPageUrl(typeof successPageId === 'object' ? successPageId.pageId : successPageId);

            if (errorPageId)
                errorCallbackURL = getAppPageUrl(typeof errorPageId === 'object' ? errorPageId.pageId : errorPageId);

            if (newUserPageId)
                newUserCallbackURL = getAppPageUrl(
                    typeof newUserPageId === 'object' ? newUserPageId.pageId : newUserPageId
                );

            const { data, error } = await instance.signIn.social({
                provider,
                ...(callbackURL ? { callbackURL } : {}),
                ...(errorCallbackURL ? { errorCallbackURL } : {}),
                ...(newUserCallbackURL ? { newUserCallbackURL } : {}),
                disableRedirect: disableRedirect || false,
            });

            if (error) throw error;

            const backAuthStore = wwLib.store.backAuth;
            await backAuthStore.refresh();

            return data;
        },
        signout: async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            /* wwFront:start */
            if (window.wwg_designInfo?.auth?.appAccess === 'internal') {
                await instance.signOut();
                goToAppAccessSignedOut();
                // The page is leaving: what the workflow does next (going to a page, its own login page...) would sign
                // the person back in.
                return new Promise(() => {});
            }
            /* wwFront:end */
            const result = await instance.signOut({
                fetchOptions: {
                    onSuccess: () => {
                        if (args?.redirectURL) {
                            window.location.href = args.redirectURL;
                        }
                    },
                },
            });

            const backAuthStore = wwLib.store.backAuth;
            backAuthStore.setAuthUser(null);
            backAuthStore.setAuthSession(null);

            return result;
        },
        'verify-email': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, redirectURL } = args;

            let redirectUrl = getAppPageUrl().replace(/\/$/, '');
            if (redirectURL?.type === 'internal') {
                redirectUrl = getAppPageUrl(redirectURL.pageId);
            } else if (redirectURL?.url) {
                redirectUrl = redirectURL.url;
            }

            const { data, error } = await instance.sendVerificationEmail({
                email,
                callbackURL: redirectUrl,
            });

            if (error) throw error;

            return data;
        },
        'request-reset-password': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, redirectURL } = args;

            let redirectUrl = getAppPageUrl().replace(/\/$/, '');
            if (redirectURL?.type === 'internal') {
                redirectUrl = getAppPageUrl(redirectURL.pageId);
            } else if (redirectURL?.url) {
                redirectUrl = redirectURL.url;
            }

            const { data, error } = await instance.requestPasswordReset({
                email,
                redirectTo: redirectUrl,
            });

            if (error) throw error;

            return data;
        },
        'update-password': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { currentPassword, newPassword } = args;
            const { data, error } = await instance.changePassword({
                currentPassword,
                newPassword,
            });

            if (error) throw error;

            return data;
        },
        'reset-password': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const token = args.token || new URLSearchParams(window.location.search).get('token');
            const { data, error } = await instance.resetPassword({
                newPassword: args.newPassword,
                token,
            });

            if (error) throw error;

            return data;
        },
        'request-magic-link': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, name, redirectURL, newUserRedirectURL, errorRedirectURL, metadata } = args;

            let callbackURL = null;
            let newUserCallbackURL = null;
            let errorCallbackURL = null;

            if (redirectURL && redirectURL.type === 'internal') {
                callbackURL = getAppPageUrl(redirectURL.pageId);
            } else if (redirectURL && redirectURL.type === 'external') {
                callbackURL = redirectURL.url;
            }

            if (newUserRedirectURL && newUserRedirectURL.type === 'internal') {
                newUserCallbackURL = getAppPageUrl(newUserRedirectURL.pageId);
            } else if (newUserRedirectURL && newUserRedirectURL.type === 'external') {
                newUserCallbackURL = newUserRedirectURL.url;
            }

            if (errorRedirectURL && errorRedirectURL.type === 'internal') {
                errorCallbackURL = getAppPageUrl(errorRedirectURL.pageId);
            } else if (errorRedirectURL && errorRedirectURL.type === 'external') {
                errorCallbackURL = errorRedirectURL.url;
            }

            const { data, error } = await instance.signIn.magicLink({
                email,
                name,
                callbackURL,
                newUserCallbackURL,
                errorCallbackURL,
                metadata,
            });

            if (error) throw error;

            return data;
        },
        'request-otp': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, type } = args;
            const { data, error } = await instance.emailOtp.sendVerificationOtp({
                email,
                type: type || 'sign-in',
            });

            if (error) throw error;

            return data;
        },
        'check-verification-otp': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, otp, type } = args;
            const { data, error } = await instance.emailOtp.checkVerificationOtp({
                email,
                otp,
                type: type || 'sign-in',
            });

            if (!error) {
                const backAuthStore = wwLib.store.backAuth;
                await backAuthStore.refresh();
            }

            if (error) throw error;

            return data;
        },
        'signin-otp': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, otp } = args;
            const { data, error } = await instance.signIn.emailOtp({
                email,
                otp,
            });

            if (!error) {
                const backAuthStore = wwLib.store.backAuth;
                await backAuthStore.refresh();
            }

            if (error) throw error;

            return data;
        },
        'verify-email-otp': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, otp } = args;
            const { data, error } = await instance.emailOtp.verifyEmail({
                email,
                otp,
            });

            if (error) throw error;

            return data;
        },
        'reset-password-otp': async ({ args }, { instance }) => {
            if (!instance) throw new Error('WeWeb Auth instance is required');
            const { email, otp, password } = args;
            const { data, error } = await instance.emailOtp.resetPassword({
                email,
                otp,
                password,
            });

            if (error) throw error;

            return data;
        },
    },
};
