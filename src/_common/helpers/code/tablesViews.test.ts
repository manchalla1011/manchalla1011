import { afterEach, expect, it, vi } from 'vitest';
import { loadTableView } from './tablesViews';

vi.mock('@/extensions/integrations/index.js', () => ({ default: {} }));
vi.mock('./editorRequests.ts', () => ({ buildEditorRequestHeaders: () => ({}) }));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('omits nullish overrides when sending a similarity query as JSON, while preserving other values', async () => {
    vi.stubEnv('WW_EDITOR_ROLE', 'manager');
    const request = vi.fn().mockResolvedValue({ data: [] });
    vi.stubGlobal('wwServerClient', request);
    vi.stubGlobal('wwLib', {
        store: {
            backTableViews: { tableViews: { products: { usesSimilarity: true } } },
            backTables: { integrationTables: {} },
            integrations: { getConnection: vi.fn(), getInstance: vi.fn() },
        },
        wwUtils: { getUid: () => 'request' },
    });

    await loadTableView('products', {
        vector: { embedding: [1, 0, 0] },
        category: null,
        filterContext: undefined,
        limit: 0,
        archived: false,
        prefix: '',
    });

    expect(request).toHaveBeenCalledWith(
        '/ww/table-views/products',
        expect.objectContaining({
            method: 'POST',
            body: { parameters: { vector: { embedding: [1, 0, 0] }, limit: 0, archived: false, prefix: '' } },
        })
    );
});
