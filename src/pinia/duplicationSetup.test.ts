import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useDuplicationSetupStore } from './duplicationSetup';

beforeEach(() => setActivePinia(createPinia()));

it('acknowledges a query only after the existing autosave queue has persisted it', async () => {
    let finish!: () => void;
    const saving = new Promise<void>(resolve => {
        finish = resolve;
    });
    const patch = vi.fn(async () => ({ data: { items: [], count: 0 } }));
    vi.stubGlobal('wwAxios', { patch });
    vi.stubGlobal('wwLib', {
        wwEditorHistory: { flushHistory: vi.fn(() => saving) },
        store: { manager: { saveStatus: 'default' } },
    });
    const store = useDuplicationSetupStore();
    store.projectId = 'copy';
    store.state = {
        canConfigure: true,
        items: [{ id: 'collection:orders', kind: 'collection', name: 'Orders', done: false }],
    } as never;
    const completion = store.legacyConfigured('collection:orders', true);
    expect(patch).not.toHaveBeenCalled();
    finish();
    await completion;
    expect(patch).toHaveBeenCalledOnce();
});

it.each(['error', 'disabled'])('leaves query setup pending when autosave is %s', async saveStatus => {
    const patch = vi.fn();
    vi.stubGlobal('wwAxios', { patch });
    vi.stubGlobal('wwLib', {
        wwEditorHistory: { flushHistory: vi.fn(async () => {}) },
        store: { manager: { saveStatus } },
    });
    const store = useDuplicationSetupStore();
    store.projectId = 'copy';
    store.state = {
        canConfigure: true,
        items: [{ id: 'collection:orders', kind: 'collection', name: 'Orders', done: false }],
    } as never;
    await expect(store.legacyConfigured('collection:orders', true)).rejects.toThrow('could not be saved');
    expect(patch).not.toHaveBeenCalled();
    expect(store.state.items[0].done).toBe(false);
});

it.each([null, '', undefined])('treats an ordinary-project empty setup response as absent (%s)', async data => {
    const patch = vi.fn();
    vi.stubGlobal('sessionStorage', { getItem: vi.fn(() => null) });
    vi.stubGlobal('wwAxios', { get: vi.fn(async () => ({ data })), patch });
    const store = useDuplicationSetupStore();
    await store.initialize('ordinary-project');
    expect(store.state).toBeNull();
    expect(store.pending).toEqual([]);
    expect(store.count).toBe(0);
    await store.connectionConfigured('new-connection');
    await store.legacyConfigured('collection:orders');
    expect(patch).not.toHaveBeenCalled();
});

it('does not turn a member save into a forbidden setup write', async () => {
    const patch = vi.fn();
    vi.stubGlobal('wwAxios', { patch });
    const store = useDuplicationSetupStore();
    store.projectId = 'copy';
    store.state = {
        canConfigure: false,
        items: [
            { id: 'connection:stripe', kind: 'connection', connectionId: 'stripe', name: 'Stripe', done: false },
            { id: 'collection:orders', kind: 'collection', name: 'Orders', done: false },
        ],
    } as never;
    await store.connectionConfigured('stripe');
    await store.legacyConfigured('collection:orders');
    expect(patch).not.toHaveBeenCalled();
    expect(store.pending).toHaveLength(2);
});

it.each([null, '2026-12-09T14:30:00Z'])(
    'opens a linked setup item before or after the first visit (%s)',
    async firstOpenedAt => {
        const item = { id: 'connection:stripe', kind: 'connection', name: 'Stripe', done: false };
        const data = { items: [item], count: 1, status: 'completed', firstOpenedAt };
        const patch = vi.fn(async () => ({ data: { ...data, claimedFirstOpen: true } }));
        vi.stubGlobal('sessionStorage', { getItem: vi.fn(() => null) });
        vi.stubGlobal('wwAxios', { get: vi.fn(async () => ({ data })), patch });
        const store = useDuplicationSetupStore();
        await store.initialize('copy', item.id);
        expect(store.isOpen).toBe(true);
        expect(store.selectedItemId).toBe(item.id);
        expect(patch).toHaveBeenCalledTimes(firstOpenedAt ? 0 : 1);
    }
);
