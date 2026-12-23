// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { shallowReactive } from 'vue';
import { createIconElementReader } from '@/_front/use/editor/canvasIcons';
import { connectProjectTransport } from '@/_front/use/editor/projectTransport';
import { useIconsStore } from './icons';
import { useIconsStore as usePublishedIcons } from './icons?ww-target=front';

const origin = 'https://editor.weweb.test';
let endpoint;
let disconnect;
let requests;
let store;

function connect() {
    disconnect = connectProjectTransport(endpoint);
}

function reply(request, icons, status = 200) {
    window.dispatchEvent(
        new globalThis.MessageEvent('message', {
            source: endpoint.peer,
            origin,
            data: JSON.stringify({
                ...request,
                operation: 'projectTransportResult',
                name: undefined,
                names: undefined,
                data: icons ? (request.name ? { svg: icons[0] } : { icons }) : null,
                status,
            }),
        })
    );
}

beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    store = useIconsStore();
    requests = [];
    endpoint = {
        origin,
        peer: { postMessage: message => requests.push(JSON.parse(message)) },
        scope: shallowReactive({
            project: crypto.randomUUID(),
            session: crypto.randomUUID(),
            page: crypto.randomUUID(),
            revision: 1,
        }),
    };
});

afterEach(() => {
    disconnect?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('recovers in the original call when the connection and then the icon arrive late', async () => {
    const first = store.getIcon('star');
    await vi.advanceTimersByTimeAsync(0);
    connect();
    await vi.advanceTimersByTimeAsync(100);
    expect(requests[0].names).toEqual(['star']);
    reply(requests[0], [null]);
    await vi.advanceTimersByTimeAsync(500);
    reply(requests[1], ['<svg/>']);
    await expect(first).resolves.toBe('<svg/>');
    await expect(store.getIcon('star')).resolves.toBe('<svg/>');
    expect(requests).toHaveLength(2);
});

it('deduplicates in flight, drains partial responses and shares the cooldown after a 429', async () => {
    connect();
    const result = Promise.all(['a', 'b', 'a', 'c'].map(name => store.getIcon(name)));
    await vi.advanceTimersByTimeAsync(0);
    expect(requests[0].names).toEqual(['a', 'b', 'c']);
    reply(requests[0], ['A']);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests[1].names).toEqual(['b', 'c']);
    reply(requests[1], null, 429);
    await vi.advanceTimersByTimeAsync(9999);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(101);
    expect(requests[2].names).toEqual(['b', 'c']);
    reply(requests[2], ['B', 'C']);
    await expect(result).resolves.toEqual(['A', 'B', 'A', 'C']);
});

it('reissues in-flight lookups on the destination page and ignores stale replies', async () => {
    connect();
    const first = store.getIcon('shared');
    await vi.advanceTimersByTimeAsync(0);
    endpoint.scope.page = crypto.randomUUID();
    const second = store.getIcon('shared');
    reply(requests[0], ['stale']);
    await vi.advanceTimersByTimeAsync(100);
    expect(requests[1].page).toBe(endpoint.scope.page);
    reply(requests[1], ['fresh']);
    await expect(Promise.all([first, second])).resolves.toEqual(['fresh', 'fresh']);
});

it('bounds retries for missing icons without caching failures or sending invalid names', async () => {
    connect();
    for (const name of ['', undefined, 'x'.repeat(256)]) await expect(store.getIcon(name)).resolves.toBeNull();
    const result = store.getIcon('missing');
    for (const delay of [0, 100, 500, 2000]) {
        await vi.advanceTimersByTimeAsync(delay);
        reply(requests.at(-1), [null]);
    }
    await expect(result).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(60000);
    expect(requests).toHaveLength(4);
    const later = store.getIcon('missing');
    await vi.advanceTimersByTimeAsync(0);
    reply(requests[4], ['added']);
    await expect(later).resolves.toBe('added');
});

it('keeps the published build on its own icons directory', async () => {
    setActivePinia(createPinia());
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, text: () => 'published' }))
    );
    await expect(usePublishedIcons().getIcon('star')).resolves.toBe('published');
    expect(fetch).toHaveBeenCalledWith('/icons/star.svg');
});

it('does not replace a newly selected icon when an earlier miss finishes retrying', async () => {
    connect();
    const read = createIconElementReader(store.getIcon);
    const stale = read('missing');
    const independent = store.getIcon('missing');
    await vi.advanceTimersByTimeAsync(0);
    reply(requests[0], [null]);
    const current = read('star');
    await vi.advanceTimersByTimeAsync(0);
    reply(requests[1], ['star-svg']);
    await expect(current).resolves.toBe('star-svg');
    for (const delay of [100, 500, 2000]) {
        await vi.advanceTimersByTimeAsync(delay);
        reply(requests.at(-1), [null]);
    }
    await expect(stale).resolves.toBe('star-svg');
    await expect(independent).resolves.toBeNull();
});

it('falls back to scoped single reads if an older manager ignores batches', async () => {
    connect();
    const timeout = new globalThis.AbortController();
    vi.spyOn(globalThis.AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
    const result = Promise.all([store.getIcon('a'), store.getIcon('b')]);
    await vi.advanceTimersByTimeAsync(0);
    timeout.abort(new globalThis.DOMException('Timeout', 'TimeoutError'));
    await vi.advanceTimersByTimeAsync(100);
    expect(requests[1]).toMatchObject({ operation: 'readPreviewIcon', name: 'a' });
    reply(requests[1], ['A']);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests[2]).toMatchObject({ operation: 'readPreviewIcon', name: 'b' });
    reply(requests[2], ['B']);
    await expect(result).resolves.toEqual(['A', 'B']);

    await vi.advanceTimersByTimeAsync(10000);
    const later = Promise.all([store.getIcon('c'), store.getIcon('d')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests[3]).toMatchObject({ operation: 'readPreviewIcons', names: ['c', 'd'] });
    reply(requests[3], ['C', 'D']);
    await expect(later).resolves.toEqual(['C', 'D']);
});

it('keeps batching after a timeout once the manager has answered a batch', async () => {
    connect();
    const first = store.getIcon('first');
    await vi.advanceTimersByTimeAsync(0);
    reply(requests[0], ['first-svg']);
    await first;

    const timeout = new globalThis.AbortController();
    vi.spyOn(globalThis.AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
    const result = Promise.all([store.getIcon('a'), store.getIcon('b')]);
    await vi.advanceTimersByTimeAsync(0);
    timeout.abort(new globalThis.DOMException('Timeout', 'TimeoutError'));
    await vi.advanceTimersByTimeAsync(100);
    expect(requests[2]).toMatchObject({ operation: 'readPreviewIcons', names: ['a', 'b'] });
    reply(requests[2], ['A', 'B']);
    await expect(result).resolves.toEqual(['A', 'B']);
});

it('resumes batches if the manager also misses the single probe', async () => {
    connect();
    const timeout = new globalThis.AbortController();
    vi.spyOn(globalThis.AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
    const first = store.getIcon('a');
    await vi.advanceTimersByTimeAsync(0);
    timeout.abort(new globalThis.DOMException('Timeout', 'TimeoutError'));
    await vi.advanceTimersByTimeAsync(100);
    expect(requests[1].name).toBe('a');
    reply(requests[1], null, 503);
    await vi.advanceTimersByTimeAsync(0);
    const next = Promise.all([store.getIcon('b'), store.getIcon('c')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests[2].names).toEqual(['b', 'c']);
    reply(requests[2], ['B', 'C']);
    await expect(next).resolves.toEqual(['B', 'C']);
    await vi.advanceTimersByTimeAsync(500);
    reply(requests[3], ['A']);
    await expect(first).resolves.toBe('A');
});

it('keeps Select slots independent during the icon queue cooldown', async () => {
    connect();
    const icon = store.getIcon('shared');
    await vi.advanceTimersByTimeAsync(0);
    reply(requests[0], null, 429);
    await vi.advanceTimersByTimeAsync(300);
    const slot = store.getIcon('shared', { independentSlot: true });
    const duplicate = store.getIcon('shared', { independentSlot: true });
    expect(requests[1]).toMatchObject({ operation: 'readPreviewIcon', name: 'shared' });
    reply(requests[1], null, 429);
    await expect(Promise.all([slot, duplicate])).resolves.toEqual([null, null]);
    const current = store.getIcon('star', { independentSlot: true });
    reply(requests[2], ['star-svg']);
    await expect(current).resolves.toBe('star-svg');
    await vi.advanceTimersByTimeAsync(10000);
    expect(requests[3].names).toEqual(['shared']);
    reply(requests[3], ['shared-svg']);
    await expect(icon).resolves.toBe('shared-svg');
    expect(requests).toHaveLength(4);
});

it('does not delay a new selection with retries for the previous missing icon', async () => {
    connect();
    let selected;
    async function select(label) {
        const icon = await store.getIcon(label, { independentSlot: true });
        selected = { label, icon };
    }
    const previous = select('missing');
    reply(requests[0], [null]);
    await vi.advanceTimersByTimeAsync(300);
    const current = select('star');
    reply(requests[1], ['star-svg']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(requests).toHaveLength(2);
    await Promise.all([previous, current]);
    expect(selected).toEqual({ label: 'star', icon: 'star-svg' });
});
