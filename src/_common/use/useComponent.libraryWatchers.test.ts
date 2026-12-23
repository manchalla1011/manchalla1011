import { effectScope, nextTick, reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ executeWorkflow: vi.fn() }));
vi.mock('@/_common/helpers/code/workflows.js', () => ({ executeWorkflow: fixture.executeWorkflow }));

// @ts-expect-error Vitest resolves the target query through wewebTargetBlockPlugin.
import { useLibraryComponentWorkflow as useEditorWorkflow } from './useComponent.js?ww-target=editor';
// @ts-expect-error Vitest resolves the target query through wewebTargetBlockPlugin.
import { useLibraryComponentWorkflow as useFrontWorkflow } from './useComponent.js?ww-target=front';

beforeEach(() => fixture.executeWorkflow.mockReset());

describe.each([
    ['editor', useEditorWorkflow],
    ['published', useFrontWorkflow],
] as const)('%s component watches', (_target, useWorkflow) => {
    function mount(workflows: Record<string, any>, preview = false) {
        const components = reactive({ base: { inner: { workflows } } });
        vi.stubGlobal('wwLib', { store: { libraries: { components } } });
        const context = reactive({ component: { props: { title: 'Hello' }, variables: { count: 0, items: [1] } } });
        const scope = effectScope();
        scope.run(() =>
            useWorkflow(
                {
                    baseUid: 'base',
                    componentIdentifier: { type: 'libraryComponent', uid: 'instance' },
                    isRuntimePreview: preview,
                },
                context
            )
        );
        return { context, components, stop: () => scope.stop() };
    }

    it('keeps legacy prop mount behavior while respecting explicit mount false', async () => {
        const instance = mount({
            legacy: { id: 'legacy', trigger: '_wwOnPropertyChange', triggerProperty: 'title' },
            quiet: { id: 'quiet', trigger: '_wwOnPropertyChange', triggerProperty: 'title', triggerOnMount: false },
        });
        expect(fixture.executeWorkflow.mock.calls.map(([workflow]) => workflow.id)).toEqual(['legacy']);
        instance.context.component.props.title = 'Changed';
        await nextTick();
        expect(fixture.executeWorkflow.mock.calls.map(([workflow]) => workflow.id)).toEqual([
            'legacy',
            'legacy',
            'quiet',
        ]);
        instance.stop();
    });

    it('watches internal variables deeply and only runs on mount when requested', async () => {
        const instance = mount({
            count: { id: 'count', trigger: '_wwOnVariableChange', triggerProperty: 'count' },
            items: { id: 'items', trigger: '_wwOnVariableChange', triggerProperty: 'items', triggerOnMount: true },
        });
        expect(fixture.executeWorkflow.mock.calls.map(([workflow]) => workflow.id)).toEqual(['items']);
        instance.context.component.variables.count = 1;
        instance.context.component.variables.items.push(2);
        await nextTick();
        expect(fixture.executeWorkflow.mock.calls.map(([workflow]) => workflow.id)).toEqual([
            'items',
            'count',
            'items',
        ]);
        expect(fixture.executeWorkflow.mock.calls[1][1].event).toEqual({ oldValue: 0, newValue: 1 });
        instance.stop();
        fixture.executeWorkflow.mockClear();
        instance.context.component.variables.count = 2;
        await nextTick();
        expect(fixture.executeWorkflow).not.toHaveBeenCalled();
    });

    it('keeps runtime previews inert', async () => {
        const instance = mount(
            { hook: { id: 'hook', trigger: '_wwOnVariableChange', triggerProperty: 'count', triggerOnMount: true } },
            true
        );
        instance.context.component.variables.count = 1;
        await nextTick();
        expect(fixture.executeWorkflow).not.toHaveBeenCalled();
        instance.stop();
    });

    it('keeps internal state isolated across instances of the same component', async () => {
        const components = reactive({
            base: {
                inner: {
                    workflows: { hook: { id: 'hook', trigger: '_wwOnVariableChange', triggerProperty: 'count' } },
                },
            },
        });
        vi.stubGlobal('wwLib', { store: { libraries: { components } } });
        const first = reactive({ component: { variables: { count: 0 } } });
        const second = reactive({ component: { variables: { count: 0 } } });
        const firstScope = effectScope();
        const secondScope = effectScope();
        firstScope.run(() =>
            useWorkflow({ baseUid: 'base', componentIdentifier: { type: 'libraryComponent', uid: 'first' } }, first)
        );
        secondScope.run(() =>
            useWorkflow({ baseUid: 'base', componentIdentifier: { type: 'libraryComponent', uid: 'second' } }, second)
        );
        first.component.variables.count = 1;
        await nextTick();
        expect(fixture.executeWorkflow).toHaveBeenCalledOnce();
        expect(fixture.executeWorkflow.mock.calls[0][1].executionContext.uid).toBe('first');
        firstScope.stop();
        second.component.variables.count = 2;
        await nextTick();
        expect(fixture.executeWorkflow).toHaveBeenCalledTimes(2);
        expect(fixture.executeWorkflow.mock.calls[1][1].executionContext.uid).toBe('second');
        secondScope.stop();
    });
});

it('removes live editor watches when hooks are removed and on disposal after a hook is added', async () => {
    const components = reactive({ base: { inner: { workflows: {} as Record<string, any> } } });
    vi.stubGlobal('wwLib', { store: { libraries: { components } } });
    const context = reactive({ component: { props: {}, variables: { count: 0 } } });
    const scope = effectScope();
    scope.run(() =>
        useEditorWorkflow(
            { baseUid: 'base', componentIdentifier: { type: 'libraryComponent', uid: 'instance' } },
            context
        )
    );
    components.base.inner.workflows.hook = { id: 'hook', trigger: '_wwOnVariableChange', triggerProperty: 'count' };
    await nextTick();
    context.component.variables.count = 1;
    await nextTick();
    expect(fixture.executeWorkflow).toHaveBeenCalledOnce();
    delete components.base.inner.workflows.hook;
    await nextTick();
    context.component.variables.count = 2;
    await nextTick();
    expect(fixture.executeWorkflow).toHaveBeenCalledOnce();
    components.base.inner.workflows.hook = { id: 'hook', trigger: '_wwOnVariableChange', triggerProperty: 'count' };
    await nextTick();
    scope.stop();
    context.component.variables.count = 3;
    await nextTick();
    expect(fixture.executeWorkflow).toHaveBeenCalledOnce();
});
