// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, h, nextTick, provide, ref } from 'vue';
import { withStoreRegistry } from '@/pinia/testRegistry.test-support';
import wwFormula from '@/wwLib/services/wwFormula.js';
import wwVariable from '@/wwLib/services/wwVariable.js';
import { executeWorkflow } from '@/_common/helpers/code/workflows.js';
import recipes from '../../../../weweb-back/core/e2e/recipes/index.mts';
// @ts-expect-error Target extraction is the same one used by the native text tests.
import Text from '../components/elements/wwText.vue?ww-target=front';
// @ts-expect-error Vitest target extraction.
import EditableText from '../components/textEditor/wwEditableText.vue?ww-target=front';

const apps: ReturnType<typeof createApp>[] = [];
afterEach(() => {
    for (const app of apps.splice(0)) app.unmount();
    document.body.replaceChildren();
});

function runtime() {
    vi.stubGlobal('__WW_STORE_FRONT_CONNECTIONS__', {});
    const lib = withStoreRegistry({
        wwFormula,
        wwVariable,
        wwPlugins: {},
        editorUXStore: { isEditing: ref(false) },
        logStore: { verbose: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        wwLog: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), log: vi.fn() },
        globalVariables: { customCodeVariables: {} },
        globalContext: { tableViews: {} },
        wwUtils: { getUid: () => crypto.randomUUID(), isValidUuid: () => true },
        getFrontDocument: () => document,
        getFrontWindow: () => window,
        wwLang: { getText: (value: unknown) => value },
        $on: vi.fn(),
        $off: vi.fn(),
        $emit: vi.fn(),
    });
    lib.globalVariables.customCodeVariables = lib.store.variables.customCodeVariables;
    // Telemetry is peripheral to the recipe's real formula/store/workflow path.
    vi.spyOn(lib.store.debugger, 'startWorkflow').mockReturnValue('preset-execution');
    vi.spyOn(lib.store.debugger, 'stopWorkflow').mockImplementation(() => {});
    return lib;
}

describe('prepared native UI compatibility', () => {
    it('renders the counter binding and updates it through the product workflow engine', async () => {
        const lib = runtime();
        const preset = recipes.buildRecipe('counter-v1');
        for (const variable of preset.variables) {
            lib.store.variables.add('website', variable.id, variable);
            lib.store.variables.setValue(variable.id, variable.defaultValue);
        }
        const value = preset.pages[0].elements.find(node => node.uid === preset.handles.elements.value)!;
        const increment = preset.pages[0].elements.find(node => node.uid === preset.handles.elements.increment)!;
        const content = computed(() => ({
            '_ww-text_text': wwFormula.getValue(value.content.default['_ww-text_text'], {}, { throwError: true }),
        }));
        const app = createApp({
            setup() {
                provide('componentContent', content);
                provide('wwFrontState', { lang: 'en' });
                return () => h(Text);
            },
        });
        app.component('wwEditableText', EditableText);
        apps.push(app);
        const container = document.createElement('div');
        document.body.append(container);
        app.mount(container);
        expect(container.textContent).toBe('Count: 0');
        const execution = await executeWorkflow(increment._state.interactions[0]);
        expect(execution.error).toBeUndefined();
        await nextTick();
        expect(container.textContent).toBe('Count: 1');
        // The legacy JS store initializes this dictionary with ref({}).
        const values = lib.store.variables.values as Record<string, unknown>;
        expect(values[preset.handles.variables.count]).toBe(1);
        expect(lib.wwLog.error).not.toHaveBeenCalled();
    });

    it('submits the native contact form into the repeated frontend state', async () => {
        const lib = runtime();
        const preset = recipes.buildRecipe('contacts-v1');
        const nodes = new Map(preset.pages[0].elements.map(node => [node.uid, node]));
        for (const variable of preset.variables) {
            lib.store.variables.add('website', variable.id, variable);
            lib.store.variables.setValue(variable.id, variable.defaultValue);
        }
        const slot = nodes.get(preset.handles.elements.contacts)!.content.default.children;
        const label = nodes.get(preset.handles.elements.contact)!.content.default['_ww-text_text'];
        expect(wwFormula.getValue(slot, {}, { throwError: true })).toEqual([
            { name: 'Ada Lovelace' },
            { name: 'Grace Hopper' },
        ]);
        expect(wwFormula.getValue(label, { item: { data: { name: 'Ada Lovelace' } } })).toBe('Ada Lovelace');
        const inputId = `${preset.handles.elements.contactName}-value`;
        lib.store.variables.add('component', inputId, { id: inputId, name: 'value', type: 'string' });
        lib.store.variables.setValue(inputId, 'Katherine Johnson');
        const submit = nodes.get(preset.handles.elements.contactForm)!._state.interactions[0];
        const execution = await executeWorkflow(submit);
        expect(execution.error).toBeUndefined();
        expect(wwFormula.getValue(slot, {}, { throwError: true })).toEqual([
            { name: 'Ada Lovelace' },
            { name: 'Grace Hopper' },
            { name: 'Katherine Johnson' },
        ]);
        expect(lib.wwLog.error).not.toHaveBeenCalled();
    });
});
