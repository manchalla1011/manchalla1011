// @vitest-environment jsdom
import { createApp, h, nextTick, reactive, ref } from 'vue';
import { expect, it, vi } from 'vitest';
import { useComponentStates } from './useComponentStates.js';

vi.mock('@/_common/helpers/code/customCode.js', () => ({ getValue: condition => condition }));

function mountStates(setup) {
    return createApp({ setup });
}

it('does not subscribe idle components to mode changes', async () => {
    const isEditing = ref(true);
    const readMode = vi.fn(() => isEditing.value);
    const selected = ref(false);
    vi.stubGlobal('wwLib', {
        store: { manager: { sidebarElementState: 'default' }, websiteData: { resolveComponentStates: () => [] } },
        editorUXStore: {
            isEditing: {
                get value() {
                    return readMode();
                },
            },
        },
    });
    const app = mountStates(() => {
        useComponentStates({ uid: 'idle', type: 'element' }, { isSelected: selected });
        return () => h('span');
    });
    try {
        app.mount(document.createElement('div'));
        isEditing.value = false;
        await nextTick();
        expect(readMode).not.toHaveBeenCalled();
        selected.value = true;
        await nextTick();
        expect(readMode).toHaveBeenCalled();
    } finally {
        app.unmount();
        vi.unstubAllGlobals();
    }
});

it('keeps runtime, selection and parent states across mode changes', async () => {
    const manager = reactive({ sidebarElementState: 'default' });
    const isEditing = ref(false);
    const selected = ref(false);
    const selectedChild = ref(false);
    const definitions = {
        root: [
            { id: 'hover', label: 'hover', isAppliedToChildren: true },
            { id: 'active', label: 'active' },
        ],
        child: [
            { id: '_wwParent_root_hover', label: 'inherit' },
            { id: 'green', label: 'green' },
        ],
    };
    vi.stubGlobal('wwLib', {
        store: { manager, websiteData: { resolveComponentStates: ({ uid }) => definitions[uid] } },
        editorUXStore: { isEditing },
    });
    let parent, child;
    const Child = {
        setup() {
            child = useComponentStates({ uid: 'child', type: 'element' }, { isSelected: selectedChild });
            return () => h('span');
        },
    };
    const app = mountStates(() => {
        parent = useComponentStates({ uid: 'root', type: 'element' }, { isSelected: selected });
        return () => h(Child);
    });
    try {
        app.mount(document.createElement('div'));
        parent.addInternalState('active');
        child.addInternalState('green');
        const verify = async (parentStates, childStates, forced = []) => {
            await nextTick();
            expect(parent.currentStates.value).toEqual(parentStates);
            expect(child.currentStates.value).toEqual(childStates);
            expect(parent.forcedStates.value).toEqual(forced);
        };
        await verify(['active'], ['green']);
        manager.sidebarElementState = '_wwParent_root_hover';
        await verify(['active'], ['green']);
        isEditing.value = true;
        await verify(['hover'], ['green', '_wwParent_root_hover'], ['hover']);
        isEditing.value = false;
        await verify(['active'], ['green']);
        selected.value = true;
        manager.sidebarElementState = 'hover';
        await verify(['active'], ['green']);
        isEditing.value = true;
        await verify(['hover'], ['green', '_wwParent_root_hover'], ['hover']);
        manager.sidebarElementState = 'default';
        await verify([], ['green']);
        selected.value = false;
        await verify(['active'], ['green']);
        selectedChild.value = true;
        await verify(['active'], []);
        isEditing.value = false;
        await verify(['active'], ['green']);
        parent.removeInternalState('active');
        child.removeInternalState('green');
        await verify([], []);
        selectedChild.value = false;
        isEditing.value = true;
        parent.addInternalState('hover', true);
        await verify([], []);
        isEditing.value = false;
        parent.addInternalState('hover', true);
        await verify(['hover'], ['_wwParent_root_hover']);
    } finally {
        app.unmount();
        vi.unstubAllGlobals();
    }
});
