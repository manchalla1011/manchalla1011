import type { BetterFetchPlugin, BetterFetchOption } from '@better-fetch/fetch';
import { createFetch } from '@better-fetch/fetch';
import { projectServerRetry, withProjectServerSlot } from './projectServerQueue';
import { getServerUrl } from './backendWorkflows.js';
/* wwFront:start */
import { redirectToAppAccessDenied, redirectToAppAccessSignIn } from './appAccessRedirects';
/* wwFront:end */
 
function createSecurityAuditPlugin(): BetterFetchPlugin {
    return {
        id: 'security-audit-plugin',
        name: 'Security Audit Plugin',
        hooks: {
            onError(context) {
             },
        },
    };
}

const baseFetch = createFetch({
    baseURL: getServerUrl() + 'api',
    retry: projectServerRetry,
    plugins: [createSecurityAuditPlugin()],
    throw: true,
    credentials: 'include',
     /* wwFront:start */
    onError(context) {
        const code = context.error?.code;
        if (context.response.status === 401 && code === 'APP_ACCESS_REQUIRED') redirectToAppAccessSignIn();
        if (context.response.status === 403 && code === 'APP_ACCESS_DENIED') redirectToAppAccessDenied();
    },
    /* wwFront:end */
});

async function wwServerClient<T>(url: string, options?: BetterFetchOption): Promise<T> {
     return withProjectServerSlot(() => baseFetch(url, options), options?.signal);
}

export default wwServerClient;
