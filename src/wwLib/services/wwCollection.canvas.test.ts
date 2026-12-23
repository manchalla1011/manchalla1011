// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reactive, shallowReactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import lodash from 'lodash-es';
import { useDataStore } from '@/pinia/data';
import { useDebuggerStore } from '@/pinia/editor/debugger';
import { _fetchNonStaticCollectionsData } from '@/_common/helpers/data/collections';
// @ts-expect-error Vitest strips the published-front blocks for this target.
import wwCollection from './wwCollection.js?ww-target=editor';

const collectionId = 'collection';
const pluginId = 'plugin';
const namespace = 'xano';
const fetchProvider = vi.fn();
const { readStoredProvider, readCollectionSnapshot } = vi.hoisted(() => ({
    readStoredProvider: vi.fn(),
    readCollectionSnapshot: vi.fn(),
}));

vi.mock('@/_front/use/editor/collectionSnapshot', () => ({ readStoredProvider, readCollectionSnapshot }));
vi.mock('@/_common/helpers/data/workflows.js', () => ({ executeWorkflows: vi.fn() }));

let plugins: Record<string, { isLoaded: boolean; _fetchCollection: typeof fetchProvider }>;

beforeEach(() => {
    setActivePinia(createPinia());
    const data = useDataStore();
    data.setCollection({ id: collectionId, name: 'Test orders', pluginId, mode: 'dynamic', config: {} } as never);
    plugins = shallowReactive<typeof plugins>({});
    fetchProvider.mockReset().mockResolvedValue({ data: [{ id: 1 }] });
    readStoredProvider.mockReset();
    readCollectionSnapshot.mockReset();
    vi.stubGlobal('_', lodash);
    vi.stubGlobal('wwLib', {
        editor: { isolatedCanvas: true },
        store: {
            data,
            debugger: useDebuggerStore(),
            websiteData: { pluginsById: { [pluginId]: { namespace } } },
            componentBases: { configurations: {} },
        },
        globalVariables: { _navigationId: 0 },
        wwPluginHelper: { waitPluginsLoaded: async () => {} },
        wwPlugins: plugins,
        wwCollection,
    });
    vi.useFakeTimers();
});

it.each(['static', 'cached'])(
    'reads a saved %s collection even when its plugin cannot run in the canvas',
    async mode => {
        const data = useDataStore();
        data.setCollection({ id: collectionId, mode, editorSource: 'unavailable' } as never);
        readCollectionSnapshot.mockResolvedValue({ data: { id: 1 }, type: 'single' });
        await wwCollection.fetchCollection(collectionId);
        expect(readCollectionSnapshot).toHaveBeenCalledOnce();
        expect(data.collections[collectionId].data).toEqual({ id: 1 });
    }
);

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function registerProvider(isLoaded = false) {
    const provider = reactive({ isLoaded, _fetchCollection: fetchProvider });
    plugins[namespace] = provider;
    return provider;
}

it('waits for a late canvas bundle and for its initialization before reading collection inputs', async () => {
    Object.defineProperty(useDataStore().collections[collectionId], 'limit', {
        enumerable: true,
        get: () => (plugins[namespace]?.isLoaded ? 7 : 1),
    });
    const request = wwCollection.fetchCollection(collectionId);
    await vi.advanceTimersByTimeAsync(0);
    expect(useDataStore().collections[collectionId].isFetching).toBe(true);

    const provider = registerProvider();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchProvider).not.toHaveBeenCalled();
    provider.isLoaded = true;

    await request;
    expect(fetchProvider).toHaveBeenCalledOnce();
    expect(fetchProvider).toHaveBeenCalledWith(expect.objectContaining({ limit: 7 }));
    expect(useDataStore().collections[collectionId]).toMatchObject({
        data: [{ id: 1 }],
        error: null,
        isFetching: false,
    });
});

it('reports an unavailable provider and permits a retry after it loads', async () => {
    const request = wwCollection.fetchCollection(collectionId);
    await vi.advanceTimersByTimeAsync(15000);
    await request;
    expect(useDataStore().collections[collectionId]).toMatchObject({
        error: { message: 'The collection plugin is unavailable. Try fetching it again.' },
        isFetching: false,
    });

    registerProvider(true);
    await wwCollection.fetchCollection(collectionId);
    expect(useDataStore().collections[collectionId]).toMatchObject({ data: [{ id: 1 }], error: null });
});

it('skips the stale provider call when a fresher request supersedes a waiting read', async () => {
    const first = wwCollection.fetchCollection(collectionId);
    await vi.advanceTimersByTimeAsync(0);
    const second = wwCollection.fetchCollection(collectionId);
    await vi.advanceTimersByTimeAsync(0);
    registerProvider(true);
    await Promise.all([first, second]);
    expect(fetchProvider).toHaveBeenCalledOnce();
});

it('fetches a stored provider without waiting for a browser plugin', async () => {
    useDataStore().setCollection({ id: collectionId, editorSource: 'provider' } as never);
    readStoredProvider.mockResolvedValue({ data: { id: 1 }, type: 'single' });
    await wwCollection.fetchCollection(collectionId);
    expect(readStoredProvider).toHaveBeenCalledOnce();
    expect(fetchProvider).not.toHaveBeenCalled();
    expect(useDataStore().collections[collectionId]).toMatchObject({ data: { id: 1 }, error: null });
});

it('joins an overlapping preview read during auto-fetch without superseding it or starting a retry loop', async () => {
    const data = useDataStore();
    data.setCollection({ id: collectionId, config: { isAutoFetch: true } } as never);
    registerProvider(true);
    let finish!: (value: { data: number[] }) => void;
    fetchProvider.mockReturnValue(new Promise(resolve => (finish = resolve)));
    const preview = wwCollection.fetchCollection(collectionId);
    await vi.advanceTimersByTimeAsync(0);
    const startup = _fetchNonStaticCollectionsData(Object.values(data.collections));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchProvider).toHaveBeenCalledOnce();
    finish({ data: [] });
    await Promise.all([preview, startup]);
    expect(data.collections[collectionId]).toMatchObject({ isFetched: true, isFetching: false, data: [] });
    await wwCollection.fetchCollection(collectionId);
    expect(fetchProvider).toHaveBeenCalledTimes(2);
});

it('does not retry the old page auto-fetch after navigating while its provider is loading', async () => {
    const data = useDataStore();
    data.setCollection({ id: collectionId, config: { isAutoFetch: true } } as never);
    const autoFetch = () => _fetchNonStaticCollectionsData(Object.values(data.collections));
    let finishProvider!: (data: { data: { id: number }[] }) => void;
    fetchProvider.mockReturnValue(new Promise(resolve => (finishProvider = resolve)));

    const previousPage = autoFetch();
    await vi.advanceTimersByTimeAsync(0);
    wwLib.globalVariables._navigationId++;
    const nextPage = autoFetch();
    await vi.advanceTimersByTimeAsync(0);
    registerProvider(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchProvider).toHaveBeenCalledOnce();

    finishProvider({ data: [{ id: 2 }] });
    await Promise.all([previousPage, nextPage]);
    expect(data.collections[collectionId]).toMatchObject({ data: [{ id: 2 }], isFetching: false });
});

function setupBrowserRest(url = "'https://example.test/roles'") {
    Object.assign(wwLib.store, { manager: {}, integrations: { getCodeBindings: () => ({}) } });
    Object.assign(wwLib.store.websiteData.pluginsById[pluginId], { namespace: 'restApi' });
    plugins.restApi = { isLoaded: true, _fetchCollection: fetchProvider };
    const data = useDataStore();
    data.setCollection({
        id: collectionId,
        editorSource: 'runtime',
        config: {
            isThroughServer: false,
            method: 'POST',
            url: { __wwtype: 'f', code: url },
            headers: { __wwtype: 'f', code: "[{ key: 'Team', value: 'Demo' }]" },
        },
    });
    return data.collections[collectionId];
}

it.each([false, 0, '', null])('keeps the browser REST result %j after resolving formula inputs', async result => {
    const collection = setupBrowserRest();
    fetchProvider.mockResolvedValue({ data: result, error: null });
    await wwCollection.fetchCollection(collectionId);
    expect(fetchProvider).toHaveBeenCalledWith(
        expect.objectContaining({
            config: {
                isThroughServer: false,
                method: 'POST',
                url: 'https://example.test/roles',
                headers: [{ key: 'Team', value: 'Demo' }],
            },
        })
    );
    expect(readStoredProvider).not.toHaveBeenCalled();
    expect(collection).toMatchObject({ data: result, type: 'single', error: null, isFetched: true });
});

it('still sends the REST request when a binding fails, like a published app', async () => {
    setupBrowserRest('undefined.url');
    await wwCollection.fetchCollection(collectionId);
    expect(fetchProvider).toHaveBeenCalledWith(
        expect.objectContaining({ config: expect.objectContaining({ method: 'POST', url: undefined }) })
    );
});

it('shows a REST request error and replaces it with rows on retry', async () => {
    const collection = setupBrowserRest();
    fetchProvider.mockResolvedValueOnce({ error: { message: 'Network Error' } });
    await wwCollection.fetchCollection(collectionId);
    expect(collection.error).toEqual({ message: 'Network Error' });
    await wwCollection.fetchCollection(collectionId);
    expect(collection).toMatchObject({ data: [{ id: 1 }], error: null });
});

it('still reports an unavailable provider when the REST plugin returns no result', async () => {
    const collection = setupBrowserRest();
    fetchProvider.mockResolvedValue(undefined);
    await wwCollection.fetchCollection(collectionId);
    expect(collection.error).toEqual({ message: 'The collection provider is unavailable in this preview.' });
});

it('keeps proxied REST on the stored provider path', async () => {
    const collection = setupBrowserRest();
    useDataStore().setCollection({ id: collectionId, editorSource: 'rest', config: { isThroughServer: true } });
    readStoredProvider.mockResolvedValue({ type: 'single', data: null, error: null });
    await wwCollection.fetchCollection(collectionId);
    expect(fetchProvider).not.toHaveBeenCalled();
    expect(readStoredProvider).toHaveBeenCalledOnce();
    expect(collection).toMatchObject({ data: null, type: 'single', error: null, isFetched: true });
});
