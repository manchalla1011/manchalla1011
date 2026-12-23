import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canvasEditorPopups } from '@/_manager/helpers/canvasDraft';
import { readPopupInstances } from '@/_common/editor/canvas/popupInstances';
import { usePopupStore } from './popup';

const modal = crypto.randomUUID();
const libraries = { components: { [modal]: { type: 'modal', configuration: { popup: { isStacked: true } } } } };
const emit = vi.fn();

beforeEach(() => {
    emit.mockClear();
    vi.stubGlobal('wwLib', { store: { libraries, websiteData: { ensureStyleSourceIds: vi.fn() } }, $emit: emit });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps canvas identities selectable without sending them back in the editor draft', async () => {
    const popups = usePopupStore(createPinia());
    const own = await popups.open(modal, {});
    const entry = { uid: 'popup-open', libraryComponentBaseId: modal };
    popups.mirrorCanvasInstances([
        entry,
        { ...entry, uid: own },
        { uid: 'popup-other', libraryComponentBaseId: 'other' },
    ]);
    expect(Object.keys(popups.instances)).toEqual([own, entry.uid]);
    expect(canvasEditorPopups({ popups, libraries }, 'EDITION').map(item => item.uid)).toEqual([own]);
    popups.mirrorCanvasInstances([]);
    expect(Object.keys(popups.instances)).toEqual([own]);
    expect(emit).not.toHaveBeenCalled();
    popups.mirrorCanvasInstances([entry]);
    popups.close(entry.uid);
    expect(emit).toHaveBeenCalledWith('canvas:closePopup', entry.uid);
});

it('keeps the live app instance when returning to a non-stacked panel popup', async () => {
    const single = crypto.randomUUID();
    const ensureStyleSourceIds = vi.fn();
    const stopEditingComponent = vi.fn();
    const unselectAllComponents = vi.fn();
    const getEditingComponentPath = vi.fn();
    vi.stubGlobal('wwLib', {
        store: {
            libraries: { components: { [single]: { type: 'modal' } } },
            websiteData: { ensureStyleSourceIds },
        },
        editorUXStore: { getEditingComponentPath, stopEditingComponent },
        editorSelectionStore: { unselectAllComponents, selectedComponent: { value: null } },
        $emit: emit,
    });
    const popups = usePopupStore(createPinia());
    const panel = await popups.open(single, {});
    getEditingComponentPath.mockReturnValue([{ uid: panel }]);
    popups.mirrorCanvasInstances([{ uid: 'popup-live', libraryComponentBaseId: single }]);
    expect(ensureStyleSourceIds).toHaveBeenCalledTimes(1);
    expect(stopEditingComponent).toHaveBeenCalledWith({ goBackToRoot: false });
    expect(unselectAllComponents).toHaveBeenCalledWith(true);
    expect(Object.keys(popups.instances)).toEqual(['popup-live']);
    expect(await popups.open(single, {})).toBe('popup-live');
    getEditingComponentPath.mockReturnValue([{ uid: 'popup-live' }, { uid: 'child' }]);
    popups.mirrorCanvasInstances([]);
    expect(stopEditingComponent).toHaveBeenCalledTimes(2);
    expect(emit).not.toHaveBeenCalled();
});

it('keeps valid app popups visible alongside an incomplete open action', async () => {
    const popups = usePopupStore(createPinia());
    await popups.open(undefined, {});
    const uid = await popups.open(modal, {});
    expect(popups.runtimeInstances).toEqual([{ uid, libraryComponentBaseId: modal }]);
});

it('projects only app-owned identities and preserves the close result', async () => {
    const popups = usePopupStore(createPinia());
    popups.setEditorInstances([{ uid: 'popup-panel', libraryComponentBaseId: modal }]);
    const result = popups.open(modal, { runtime: true }, { waitClosing: true });
    const [instance] = popups.runtimeInstances;
    expect(popups.runtimeInstances).toEqual([{ uid: instance.uid, libraryComponentBaseId: modal }]);
    popups.setEditorInstances([]);
    popups.close(instance.uid, 'done');
    await expect(result).resolves.toBe('done');
    expect(popups.runtimeInstances).toEqual([]);
});

it('accepts only scoped popup identities with no runtime content', () => {
    const scope = { project: crypto.randomUUID(), page: 'home', session: crypto.randomUUID(), revision: 1 };
    const endpoint = { peer: {} as Window, origin: 'https://canvas.example.test', scope };
    const entry = { uid: 'popup-test', libraryComponentBaseId: modal };
    const read = (instances: unknown[], session = scope.session) =>
        readPopupInstances(
            {
                source: endpoint.peer,
                origin: endpoint.origin,
                data: JSON.stringify({ ...scope, operation: 'popupInstances', instances, session }),
            } as MessageEvent,
            endpoint
        );
    expect(read([entry])?.instances).toEqual([entry]);
    expect(read([entry], crypto.randomUUID())).toBeUndefined();
    expect(read([{ ...entry, content: {} }])).toBeUndefined();
    expect(read(Array(257).fill(entry))).toBeUndefined();
});
