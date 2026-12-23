import type { LinearRetry } from '@better-fetch/fetch';

// A workflow can return 429 after performing writes, even forwarding an upstream AWS error.
// Check for a project response before considering any infrastructure signal.
export const projectServerRetry: LinearRetry = {
    type: 'linear',
    attempts: 20,
    delay: 100,
    shouldRetry(response) {
        if (response?.status !== 429 || response.headers.has('X-WeWeb-Project-Response')) return false;
        // Both Hono CORS policies list this header even on ordinary replies, including on older servers.
        if (response.headers.get('Access-Control-Expose-Headers')?.toLowerCase().includes('x-weweb-late-response'))
            return false;
        const type = response.headers.get('x-amzn-ErrorType')?.split(':', 1)[0];
        if (type) return type === 'TooManyRequestsException' || type === 'ThrottlingException';

        // Function URLs guarantee a 429, not an AWS error header. Only a same-origin response
        // exposes both markers reliably. A CORS-filtered response may hide them.
        return response.type === 'basic' && !response.redirected;
    },
};

const WW_CONCURRENCY = 4;
let activeRequests = 0;
const queue = new Set<() => void>();

export async function withProjectServerSlot<T>(send: () => Promise<T>, signal?: AbortSignal | null): Promise<T> {
    signal?.throwIfAborted();
    if (activeRequests < WW_CONCURRENCY) {
        activeRequests++;
    } else {
        await new Promise<void>((resolve, reject) => {
            if (!signal) {
                queue.add(resolve);
                return;
            }
            const start = () => {
                signal.removeEventListener('abort', cancel);
                resolve();
            };
            const cancel = () => {
                queue.delete(start);
                reject(signal.reason);
            };
            queue.add(start);
            signal.addEventListener('abort', cancel, { once: true });
        });
    }

    try {
        signal?.throwIfAborted();
        return await send();
    } finally {
        // Hand the slot directly to the oldest waiter so a new arrival cannot jump the queue.
        const next = queue.values().next().value;
        if (next) {
            queue.delete(next);
            next();
        } else {
            activeRequests--;
        }
    }
}
