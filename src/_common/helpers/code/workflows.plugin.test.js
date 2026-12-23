// @vitest-environment jsdom
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { withStoreRegistry } from '@/pinia/testRegistry.test-support';
import { executeWorkflow, executeWorkflowAction } from './workflows.js?ww-target=editor';

import { executeWorkflowAction as publishedAction } from './workflows.js?ww-target=front';
import { workflowTestPanel, workflowTestState } from '@/_front/use/editor/workflowTestState';
import { discardWorkflowRuns, mirrorWorkflowRuns } from '@/_front/use/editor/mirrorWorkflowRuns';

beforeEach(() => {
    vi.stubGlobal('__WW_STORE_FRONT_COMPONENT_CONFIGS__', {});
    withStoreRegistry({ editor: { isolatedCanvas: true }, globalVariables: { _navigationId: 1 }, wwPlugins: {} });
});

describe('plugin dispatch during canvas startup', () => {
    const id = '2bd1c688-31c5-443e-ae25-59aa5b6431fb';
    const type = id + '-apiRequest';
    const workflow = {
        id: 'login',
        firstAction: 'exchange',
        actions: { exchange: { id: 'exchange', type, args: { code: 'fixture' } } },
    };
    const parent = {
        id: 'parent',
        firstAction: 'login',
        actions: {
            login: { id: 'login', type: 'execute-workflow', workflowId: workflow.id, next: 'second' },
            second: { id: 'second', type, args: {} },
        },
    };
    const run = () => executeWorkflowAction(workflow, 'exchange', { fromFunction: true });
    it('does not rethrow an old error into the caller after cancellation in the error branch', async () => {
        const { register, request } = setup();
        const child = {
            ...workflow,
            firstAction: 'fail',
            firstErrorAction: 'exchange',
            actions: { ...workflow.actions, fail: { id: 'fail', type: 'throw', args: { message: 'initial failure' } } },
        };
        wwLib.store.data.initGlobalWorkflow(child);
        const write = vi.spyOn(wwLib.store.data, 'setWorkflowActionResult');
        const error = vi.spyOn(wwLib.store.data, 'setWorkflowError');
        try {
            const pending = executeWorkflow({
                id: 'parent',
                firstAction: 'login',
                actions: { login: { id: 'login', type: 'execute-workflow', workflowId: child.id } },
            });
            await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
            write.mockClear();
            error.mockClear();
            wwLib.globalVariables._navigationId++;
            register();
            await pending;
            expect(request).not.toHaveBeenCalled();
            expect(write).not.toHaveBeenCalled();
            expect(error).not.toHaveBeenCalled();
        } finally {
            write.mockRestore();
            error.mockRestore();
        }
    });
    it('does not re-evaluate a loop or run finally after cancelling an exchange', async () => {
        const { register, request } = setup();
        const condition = vi.fn(() => true);
        const loop = {
            id: 'loop',
            type: 'while-loop',
            loop: 'exchange',
            get value() {
                return condition();
            },
        };
        const guarded = {
            ...workflow,
            firstAction: 'guard',
            actions: {
                ...workflow.actions,
                loop,
                guard: {
                    id: 'guard',
                    type: 'trycatch',
                    branches: [
                        { value: 'try', id: 'loop' },
                        { value: 'finally', id: 'finish' },
                    ],
                },
                finish: { id: 'finish', type, args: {} },
            },
        };
        const write = vi.spyOn(wwLib.store.data, 'setWorkflowActionResult');
        try {
            const pending = executeWorkflow(guarded);
            await Promise.resolve();
            expect(condition).toHaveBeenCalled();
            condition.mockClear().mockReturnValue(false);
            wwLib.globalVariables._navigationId++;
            register();
            await pending;
            expect(condition).not.toHaveBeenCalled();
            expect(request).not.toHaveBeenCalled();
            expect(write).not.toHaveBeenCalled();
        } finally {
            write.mockRestore();
        }
    });

    it.each(['page', 'account'])(
        'cancels the calling workflow when the %s changes during a nested wait',
        async change => {
            const { request, register } = setup();
            const mirror = mirrorWorkflowRuns({});
            wwLib.store.data.initGlobalWorkflow(workflow);
            const write = vi.spyOn(wwLib.store.data, 'setWorkflowActionResult');
            try {
                const pending = executeWorkflow(parent);
                await Promise.resolve();
                if (change === 'page') wwLib.globalVariables._navigationId++;
                else discardWorkflowRuns();
                register();
                await pending;
                expect(request).not.toHaveBeenCalled();
                expect(write).not.toHaveBeenCalled();
            } finally {
                write.mockRestore();
                mirror.stop();
            }
        }
    );

    function setupNavigation(mode) {
        const goTo = vi.fn();
        wwLib.wwApp = { goTo };
        wwLib.getFrontRouter = () => ({ currentRoute: { value: { query: {} } } });
        wwLib.wwUtils = { sanitize: value => value };
        wwLib.editorUXStore = { editMode: { value: mode } };
        wwLib.store.websiteData.design.pages = [
            { id: 'login' },
            { id: 'home', paths: { default: 'home' } },
            { id: 'onboarding', paths: { default: 'onboarding' } },
        ];
        wwLib.store.websiteData.pageId = 'login';
        return goTo;
    }

    it.each([true, false])('only redirects the current Edit tab when openInNewTab is off (%s)', async openInNewTab => {
        const goTo = setupNavigation('EDITION');
        await executeWorkflow(
            {
                id: 'login',
                firstAction: 'redirect',
                actions: { redirect: { id: 'redirect', type: 'change-page', pageId: 'home', openInNewTab } },
            },
            { executionContext: { type: 'p', pageId: 'login' } }
        );
        expect(goTo).toHaveBeenCalledExactlyOnceWith(
            'home',
            {},
            expect.objectContaining({ openInNewTab, pageWorkflow: !openInNewTab })
        );
    });

    it.each(['none', 'mode', 'page', 'account'])(
        'checks for a change before prompting for a delayed Preview button (%s)',
        async change => {
            setupNavigation('PREVIEW');
            const mirror = mirrorWorkflowRuns({});
            onTestFinished(() => mirror.stop());
            const prompt = vi.fn();
            wwLib.editor.requestExternalNavigation = prompt;
            wwLib.store.data.initGlobalWorkflow({
                id: 'exit',
                firstAction: 'redirect',
                actions: {
                    redirect: {
                        id: 'redirect',
                        type: 'change-page',
                        navigateMode: 'external',
                        externalUrl: 'https://provider.test/login',
                    },
                },
            });
            const pending = executeWorkflow(
                {
                    id: 'button',
                    firstAction: 'delay',
                    actions: {
                        delay: { id: 'delay', type: 'wait', duration: 1, next: 'login' },
                        login: { id: 'login', type: 'execute-workflow', workflowId: 'exit' },
                    },
                },
                { executionContext: { type: 'e', uid: 'button' } }
            );
            if (change === 'mode') wwLib.editorUXStore.editMode.value = 'EDITION';
            if (change === 'page') wwLib.globalVariables._navigationId++;
            if (change === 'account') discardWorkflowRuns();
            expect((await pending).error).toBeUndefined();
            expect(prompt).toHaveBeenCalledTimes(change === 'none' ? 1 : 0);
        }
    );

    it.each(['EDITION', 'PREVIEW'])('handles a mode switch during a page exchange started in %s', async mode => {
        const { register, request } = setup();
        const goTo = setupNavigation(mode);
        const requestExternalNavigation = vi.fn();
        wwLib.editor.requestExternalNavigation = requestExternalNavigation;
        const destination =
            mode === 'EDITION'
                ? { pageId: 'home' }
                : { navigateMode: 'external', externalUrl: 'https://provider.test/login' };
        const pending = executeWorkflow(
            {
                ...workflow,
                actions: {
                    exchange: { ...workflow.actions.exchange, next: 'redirect' },
                    redirect: { id: 'redirect', type: 'change-page', ...destination },
                },
            },
            { executionContext: { type: 'p', pageId: 'login' } }
        );
        await Promise.resolve();
        wwLib.editorUXStore.editMode.value = mode === 'EDITION' ? 'PREVIEW' : 'EDITION';
        register();
        const execution = await pending;
        expect(execution.error).toBeUndefined();
        expect(request).toHaveBeenCalledOnce();
        expect(requestExternalNavigation).not.toHaveBeenCalled();
        if (mode === 'EDITION') expect(goTo).toHaveBeenCalledExactlyOnceWith('home', {}, expect.anything());
        else expect(goTo).not.toHaveBeenCalled();
    });

    it.each([
        { mode: 'EDITION', page: 'home', continues: true },
        { mode: 'PREVIEW', page: 'home', continues: true },
        { mode: 'PREVIEW', page: 'home', openInNewTab: true, continues: true },
        { mode: 'EDITION', page: 'home', openInNewTab: true, continues: false },
        { mode: 'EDITION', page: 'other', continues: false },
        { mode: 'EDITION', page: 'home', steps: 3, continues: false },
        { mode: 'PREVIEW', page: 'home', switched: true, continues: false },
        { mode: 'EDITION', page: 'login', record: 'b', continues: true },
        { mode: 'EDITION', page: 'login', record: 'c', continues: false },
        { mode: 'EDITION', page: 'login', record: 'a', continues: false },
    ])(
        'checks the next navigation after a page workflow redirect %o',
        async ({ mode, page, steps = 1, switched, record, openInNewTab, continues }) => {
            const { register, request } = setup();
            const mirror = mirrorWorkflowRuns({});
            const goTo = setupNavigation(mode);
            const target = record ? 'login' : 'home';
            const route = { query: record ? { 'wwParam-record': 'a' } : {} };
            wwLib.getFrontRouter = () => ({ currentRoute: { value: route } });
            if (record) wwLib.store.websiteData.page.paths = { default: 'detail/{{record|}}' };
            const response = Promise.withResolvers();
            request.mockImplementationOnce(() => response.promise);
            register();
            wwLib.store.data.initGlobalWorkflow(workflow);
            const write = vi.spyOn(wwLib.store.data, 'setWorkflowActionResult');
            try {
                const pending = executeWorkflow(
                    {
                        ...parent,
                        firstAction: 'redirect',
                        actions: {
                            ...parent.actions,
                            second: { ...parent.actions.second, next: 'onboard' },
                            onboard: { id: 'onboard', type: 'change-page', pageId: 'onboarding' },
                            redirect: {
                                id: 'redirect',
                                type: 'change-page',
                                pageId: target,
                                openInNewTab,
                                parameters: { record: 'b' },
                                next: 'login',
                            },
                        },
                    },
                    { executionContext: { type: 'p', pageId: 'login' } }
                );
                await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
                expect(goTo).toHaveBeenCalledWith(target, record ? { 'wwParam-record': 'b' } : {}, expect.anything());
                write.mockClear();
                wwLib.globalVariables._navigationId += steps;
                wwLib.store.websiteData.pageId = page;
                if (record) route.query = { 'wwParam-record': record };
                if (switched) discardWorkflowRuns();
                response.resolve('profile');
                await pending;
                expect(request).toHaveBeenCalledTimes(continues ? 2 : 1);
                expect(goTo).toHaveBeenCalledTimes(continues ? 2 : 1);
                if (continues) {
                    expect(goTo).toHaveBeenLastCalledWith('onboarding', {}, expect.anything());
                    expect(write).toHaveBeenCalledWith(
                        expect.objectContaining({ actionId: 'exchange', result: 'profile' })
                    );
                } else expect(write).not.toHaveBeenCalled();
            } finally {
                write.mockRestore();
                mirror.stop();
            }
        }
    );

    it.each(['page', 'account'])('discards a late nested response after changing %s', async change => {
        const { register, request } = setup();
        const mirror = mirrorWorkflowRuns({});
        const response = Promise.withResolvers();
        wwLib.wwLog = { error: vi.fn() };
        request.mockImplementationOnce(() => response.promise);
        wwLib.editorUXStore = { editMode: { value: 'PREVIEW' } };
        wwLib.store.websiteData.design.pages = [{ id: 'login' }];
        wwLib.store.websiteData.pageId = 'login';
        wwLib.store.data.initGlobalWorkflow(workflow);
        const write = vi.spyOn(wwLib.store.data, 'setWorkflowActionResult');
        const error = vi.spyOn(wwLib.store.data, 'setWorkflowError');
        try {
            const pending = executeWorkflow(parent, { executionContext: { type: 'p', pageId: 'login' } });
            register();
            await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
            if (change === 'page') {
                wwLib.globalVariables._navigationId++;
                response.resolve('stale');
            } else {
                discardWorkflowRuns();
                response.reject(new Error('previous account'));
            }
            await pending;
            expect(request).toHaveBeenCalledOnce();
            expect(write).not.toHaveBeenCalled();
            expect(error).not.toHaveBeenCalled();
            expect(wwLib.wwLog.error).not.toHaveBeenCalled();
        } finally {
            write.mockRestore();
            error.mockRestore();
            mirror.stop();
        }
    });

    function setup() {
        wwLib.store.websiteData.plugins = [{ id, name: 'REST API', namespace: 'restApi' }, { id: 'unrelated' }];
        const request = vi.fn(async () => 'authenticated');
        function register() {
            wwLib.wwPlugins.restApi = { apiRequest: request };
            wwLib.store.componentBases.configurations['plugin-' + id] = {
                name: 'plugin-' + id,
                actions: [{ code: 'apiRequest', isAsync: true }],
            };
            wwLib.store.websiteData.pluginsById[id].isLoaded = true;
        }
        return { request, register };
    }

    it.each(['action', 'workflow'])('runs a saved plugin %s from another page in the test panel', async target => {
        const { register, request } = setup();
        setupNavigation('EDITION');
        register();
        const { store } = workflowTestPanel('other-page-' + target, workflow);
        const options = {
            context: { [workflowTestState]: store },
            executionContext: { type: 'p', pageId: 'home' },
        };
        if (target === 'action') await executeWorkflowAction(workflow, 'exchange', options);
        else await executeWorkflow(workflow, options);
        expect(request).toHaveBeenCalledOnce();
        expect(store.workflowResultsById.login.exchange.result).toBe('authenticated');
        expect(wwLib.store.websiteData.page.id).toBe('login');
    });

    it('dispatches each pending call once when its own plugin registers, including the first load', async () => {
        const { request, register } = setup();
        const pending = [run(), run()];
        await Promise.resolve();
        expect(request).not.toHaveBeenCalled();
        register();
        for (const call of pending) await expect(call).resolves.toMatchObject({ result: 'authenticated' });
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[0][0]).toEqual({ code: 'fixture' });
        const warm = run();
        expect(request).toHaveBeenCalledTimes(3);
        await warm;
    });

    it('does not send a stale request after navigation', async () => {
        const { request, register } = setup();
        const pending = run();
        wwLib.globalVariables._navigationId = 2;
        register();
        await expect(pending).resolves.toMatchObject({ stop: true });
        expect(request).not.toHaveBeenCalled();
    });

    it('discards the pending call when the Preview account changes', async () => {
        const { request, register } = setup();
        const mirror = mirrorWorkflowRuns({});
        try {
            const pending = run();
            discardWorkflowRuns();
            register();
            await expect(pending).resolves.toMatchObject({ stop: true });
            expect(request).not.toHaveBeenCalled();
        } finally {
            mirror.stop();
        }
    });

    it('reports a missing action on a loaded plugin', async () => {
        setup();
        wwLib.store.websiteData.pluginsById[id].isLoaded = true;
        await expect(run()).rejects.toThrow(/REST API/);
    });

    it('leaves the published runtime unchanged', async () => {
        const { register, request } = setup();
        const execute = () => publishedAction(workflow, 'exchange', { fromFunction: true });
        await expect(execute()).resolves.toMatchObject({ result: undefined });
        register();
        await expect(execute()).resolves.toMatchObject({ result: 'authenticated' });
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('reports an unavailable plugin without replaying the action when it eventually registers', async () => {
        vi.useFakeTimers();
        try {
            const { request, register } = setup();
            const failed = expect(run()).rejects.toThrow(/REST API/);
            await vi.advanceTimersByTimeAsync(15000);
            await failed;
            register();
            expect(request).not.toHaveBeenCalled();
            await expect(run()).resolves.toMatchObject({ result: 'authenticated' });
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps the existing behavior for an uninstalled plugin', async () => {
        await expect(run()).resolves.toMatchObject({ result: undefined });
    });
});
