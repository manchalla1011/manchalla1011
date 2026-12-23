// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import lodash from 'lodash-es';
import { useDataState } from '@/pinia/data/state';
// @ts-expect-error Vitest strips editor blocks for the published store.
import { useDataWriters } from '@/pinia/data/writers.ts?ww-target=front';
// @ts-expect-error Vitest strips editor blocks for the published runtime.
import wwCollection from './wwCollection.js?ww-target=front';

vi.mock('@/_common/helpers/data/workflows.js', () => ({ executeWorkflows: vi.fn() }));

afterEach(() => {
    vi.unstubAllGlobals();
});

function setup(namespace = 'restApi', isThroughServer = false) {
    const stateRefs = useDataState();
    const data = reactive({ ...stateRefs, ...useDataWriters({ stateRefs }) });
    data.setCollection({ id: 'roles', pluginId: 'plugin', mode: 'dynamic', config: { isThroughServer } });
    const fetchProvider = vi.fn();
    const post = vi.fn().mockResolvedValue({ data: { type: 'single', data: false, error: null } });
    vi.stubGlobal('_', lodash);
    vi.stubGlobal('axios', { post });
    vi.stubGlobal('wwLib', {
        store: {
            data,
            websiteData: { pluginsById: { plugin: { namespace } } },
            componentBases: { configurations: {} },
        },
        globalVariables: { _navigationId: 0 },
        wwPluginHelper: { waitPluginsLoaded: async () => {} },
        wwPlugins: { [namespace]: { _fetchCollection: fetchProvider } },
        wwCollection,
    });
    return { collection: data.collections.roles, fetchProvider, post };
}

it.each([false, 0, '', null])('stores browser REST %j without repeating the request on the server', async result => {
    const { collection, fetchProvider, post } = setup();
    fetchProvider.mockResolvedValue({ data: result, error: null });
    await wwCollection.fetchCollection('roles');
    expect(fetchProvider).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
    expect(collection).toMatchObject({ data: result, type: 'single', isFetched: true, error: null });
});

it.each([false, 0, ''])('keeps browser REST %j when the page changes', async result => {
    const { collection, fetchProvider } = setup();
    fetchProvider.mockResolvedValue({ data: result, error: null });
    await wwCollection.fetchCollection('roles');
    await wwCollection.setOffset('roles', 10);
    expect(fetchProvider).toHaveBeenCalledOnce();
    expect(collection).toMatchObject({ data: result, type: 'single', offset: 10 });
});

it.each([
    ['restApi', true, null],
    ['xano', false, null],
    ['restApi', false, undefined],
] as const)('keeps the server fallback for %s (proxy %s, data %s)', async (namespace, proxy, result) => {
    const { collection, fetchProvider, post } = setup(namespace, proxy);
    fetchProvider.mockResolvedValue({ data: result, error: null });
    await wwCollection.fetchCollection('roles');
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(expect.stringContaining('/ww/cms_data_sets/roles/fetch?'), { variables: {} });
    expect(collection).toMatchObject({ data: null, type: 'single', isFetched: true, error: null });
});

it('reports a REST error and replaces it with rows on retry without a server read', async () => {
    const { collection, fetchProvider, post } = setup();
    fetchProvider.mockResolvedValueOnce({ data: null, error: { message: 'Forbidden' } });
    await wwCollection.fetchCollection('roles');
    expect(collection.error).toEqual({ message: 'Forbidden' });
    fetchProvider.mockResolvedValueOnce({ data: [{ id: 1 }] });
    await wwCollection.fetchCollection('roles');
    expect(collection).toMatchObject({ data: [{ id: 1 }], type: 'collection', error: null });
    expect(post).not.toHaveBeenCalled();
});
