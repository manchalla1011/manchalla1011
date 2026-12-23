import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initializeData } from './index.js?ww-target=editor';
import { executeWorkflows } from './workflows';
import { fetchNonStaticCollectionsData } from './collections';

vi.mock('./workflows', () => ({ executeWorkflows: vi.fn(), resetWorkflows: vi.fn() }));
vi.mock('./collections', () => ({ resetCollections: vi.fn(), fetchNonStaticCollectionsData: vi.fn() }));

const refresh = vi.fn();

beforeEach(() => {
    vi.stubEnv('WW_EDITOR_ROLE', 'canvas');
    vi.stubGlobal('wwLib', {
        $emit: vi.fn(),
        globalVariables: { _navigationId: 1 },
        store: {
            backAuth: { refresh },
            backTableViews: { resetData: vi.fn() },
            variables: { resetVariables: vi.fn() },
            front: { setPageLoadProgress: vi.fn() },
            debugger: { log: vi.fn() },
        },
    });
});

afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('supersedes a pending page load and resets persistent values only on explicit reload', async () => {
    const auth = Promise.withResolvers();
    refresh.mockReturnValueOnce(auth.promise);
    const page = { path: '/first' };
    const initial = initializeData(page);
    await initializeData(page, true);
    auth.resolve();
    await initial;

    expect(wwLib.globalVariables._navigationId).toBe(2);
    expect(wwLib.store.variables.resetVariables).toHaveBeenLastCalledWith(page, true);
    expect(wwLib.$emit).toHaveBeenCalledExactlyOnceWith('reset-library-variables');
    expect(fetchNonStaticCollectionsData).toHaveBeenCalledOnce();
    expect(executeWorkflows.mock.calls.flat()).toEqual([
        'before-collection-fetch-app',
        'before-collection-fetch',
        'onload-app',
        'onload',
    ]);
});

it('does not replay load workflows on another page when a slow collection completes', async () => {
    const fetch = Promise.withResolvers();
    const started = Promise.withResolvers();
    fetchNonStaticCollectionsData.mockImplementationOnce(() => {
        started.resolve();
        return fetch.promise;
    });
    const first = initializeData({ path: '/first' }, true);
    await started.promise;
    wwLib.globalVariables._navigationId++;
    await initializeData({ path: '/second' });
    fetch.resolve();
    await first;

    expect(executeWorkflows.mock.calls.flat().filter(name => name.startsWith('onload'))).toEqual(['onload']);
});

it('replays app and page data workflows for the confirmed profile without resetting local inputs', async () => {
    const { loadPageData } = await import('./index.js?ww-target=editor');
    const order = [];
    executeWorkflows.mockImplementation(trigger => order.push(trigger));
    fetchNonStaticCollectionsData.mockImplementation(() => order.push('fetch'));
    await loadPageData(true, () => false);
    expect(order).toEqual(['before-collection-fetch-app', 'before-collection-fetch', 'fetch', 'onload-app', 'onload']);
    expect(wwLib.store.variables.resetVariables).not.toHaveBeenCalled();
    expect(wwLib.$emit).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
});
