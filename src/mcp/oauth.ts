import { jwt } from 'better-auth/plugins';
import { mcp } from '@better-auth/mcp';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { getAppUrls, isDevelopment } from '../core/config.core.js';
import MCP_SERVER from '../data/mcp.json' with { type: 'json' };

// Do not turn on as is: off until the Lambda function URLs are removed. The MCP Server needs the caller's Authorization
// header and its WWW-Authenticate response, which the Lambda URL origin overwrites and remaps (WW-7159).
export const MCP_SERVER_AVAILABLE = false;

export const MCP_SERVER_PATH = '/api/mcp';
// Relative to the app: these routes send on to the app's own pages (see mcp.routes.ts).
export const MCP_SIGN_IN_PATH = '/api/ww/mcp/sign-in';
export const MCP_CONSENT_PATH = '/api/ww/mcp/consent';

// In local development the editor is not at the server's address (and not https): clients connect to the server itself.
export const mcpResources = () => [
    ...(isDevelopment() ? [`http://localhost:${Number.parseInt(process.env.PORT) || 3030}${MCP_SERVER_PATH}`] : []),
    ...getAppUrls().map(url => `${new URL(url).origin}${MCP_SERVER_PATH}`),
];

/**
 * The app as the OAuth server of its MCP Server: assistants register themselves (Client ID Metadata Document, or
 * dynamic registration), then sign their user in on the app's own sign-in and consent pages. Access tokens are JWTs
 * bound to the MCP Server and to the user's session. On the editor's server the configuration is live: always on.
 */
export function mcpAuthPlugins() {
    if (!MCP_SERVER_AVAILABLE) return [];
    const mcpServer = MCP_SERVER as { enabled?: boolean; config?: { connections?: { users?: boolean } } };
    // Only users sign in: a server for project keys only, or an internal app's, needs no OAuth server.
    if (process.env.APP_ACCESS === 'internal') return [];
    if (process.env.ENV !== 'editor' && (!mcpServer.enabled || mcpServer.config?.connections?.users === false))
        return [];
    const [resource, ...otherResources] = mcpResources();
    return [
        jwt({
            // Only the MCP Server's tokens: no JWT on every session read.
            disableSettingJwtHeader: true,
            schema: { jwks: { modelName: 'auth.jwks' } },
        }),
        mcp({
            resource,
            // Any of the app's addresses: a custom domain and its weweb.io address.
            resources: otherResources,
            loginPage: MCP_SIGN_IN_PATH,
            consentPage: MCP_CONSENT_PATH,
            scopes: ['openid', 'profile', 'email', 'offline_access'],
            allowDynamicClientRegistration: true,
            allowUnauthenticatedClientRegistration: true,
            // Cursor, Claude Code and VS Code register without an application type and a loopback callback: native.
            clientRegistrationDefaultApplicationType: 'infer',
            // Only builders connect to the editor's server, to try it: a day, then they sign in again.
            ...(process.env.ENV === 'editor' ? { refreshTokenExpiresIn: 60 * 60 * 24 } : {}),
            schema: {
                oauthClient: { modelName: 'auth.oauth_clients' },
                oauthResource: { modelName: 'auth.oauth_resources' },
                oauthClientResource: { modelName: 'auth.oauth_client_resources' },
                oauthRefreshToken: { modelName: 'auth.oauth_refresh_tokens' },
                oauthAccessToken: { modelName: 'auth.oauth_access_tokens' },
                oauthConsent: { modelName: 'auth.oauth_consents' },
                oauthClientAssertion: { modelName: 'auth.oauth_client_assertions' },
            },
        }),
        cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
    ];
}
