// Work started by a request that must finish before the Lambda invocation ends, such as an agent's after-run hook: the
// streaming handler waits for it once the response is sent, before the invocation can be frozen.
const pending = new Set<Promise<unknown>>();

export function runInBackground(work: Promise<unknown>) {
    const tracked = work
        .catch(error => console.error('Background work failed', error))
        .finally(() => pending.delete(tracked));
    pending.add(tracked);
}

export async function settleBackgroundWork() {
    while (pending.size) await Promise.allSettled([...pending]);
}
