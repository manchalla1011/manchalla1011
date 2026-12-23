import { withStoreRegistry } from '@/pinia/testRegistry.test-support';
import '@/pinia/domainFixtures.test-support';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSelectionCopy = vi.hoisted(() => vi.fn(() => false));
vi.mock('./editorClipboard', () => ({ copyTextWithSelection: mockSelectionCopy }));

const mockVariablesStore = vi.hoisted(() => ({
    getConfiguration: vi.fn(),
    components: {},
    values: {},
    setValue: vi.fn(),
}));

const mockBackTableViewsStore = vi.hoisted(() => ({
    fetchData: vi.fn(),
    fetchMore: vi.fn(),
    latestFetchParameters: {},
    data: {},
}));

vi.mock('@/_common/use/useActions.js', () => ({
    executeComponentAction: vi.fn(),
}));

vi.mock('@/_common/helpers/code/workflowsCallstack.js', () => ({
    detectInfinityLoop: vi.fn(() => false),
}));

vi.mock('@/_common/helpers/updateVariable.js', () => ({
    applyVariableUpdate: vi.fn(),
}));

vi.mock('@/pinia/variables.js', () => ({
    useVariablesStore: vi.fn(() => mockVariablesStore),
}));

vi.mock('@/_common/helpers/code/backendWorkflows.js', () => ({
    executeBackendWorkflow: vi.fn(),
    parseSSEStreamAsync: vi.fn(),
}));

vi.mock('@/pinia/popup', () => ({
    usePopupStore: vi.fn(() => ({})),
}));

vi.mock('@/pinia/backTableViews.js', () => ({
    useBackTableViewsStore: vi.fn(() => mockBackTableViewsStore),
}));

vi.mock('@better-fetch/fetch', () => ({
    betterFetch: vi.fn(),
}));

vi.mock('@/extensions/integrations/index.js', () => ({
    default: {},
}));

vi.mock('@/pinia/integrations', () => ({
    useIntegrationsStore: vi.fn(() => ({
        getCodeBindings: vi.fn(() => ({})),
    })),
}));

vi.mock('@/pinia/backAuth', () => ({
    useBackAuthStore: vi.fn(() => ({})),
}));

vi.mock('@/pinia/editor/debugger.js', () => ({
    useDebuggerStore: vi.fn(() => ({
        startWorkflow: vi.fn(() => 'execution-id'),
        stopWorkflow: vi.fn(),
        log: vi.fn(),
    })),
}));

import { executeWorkflow, executeWorkflowAction } from './workflows.js?ww-target=editor';
import { workflowTestPanel, workflowTestState } from '@/_front/use/editor/workflowTestState';
import { executeWorkflow as executePublishedWorkflow } from './workflows.js?ww-target=front';

describe('executeWorkflow actions and versioned formula handling', () => {
    const dispatch = vi.fn();
    const updateValue = vi.fn((_, value) => value);

    beforeEach(() => {
        globalThis.FileList = class FileList {};
        dispatch.mockReset();
        mockSelectionCopy.mockReset().mockReturnValue(false);
        updateValue.mockClear();
        mockVariablesStore.getConfiguration.mockReset();
        mockVariablesStore.setValue.mockReset();
        mockBackTableViewsStore.fetchData.mockReset();
        mockBackTableViewsStore.fetchMore.mockReset();
        mockVariablesStore.components = {};
        mockVariablesStore.values = {};
        globalThis.wwLib = withStoreRegistry({
            WW_SAFE_MODE_HARD: 'hard',
            $pinia: {},
            $store: {
                getters: {
                    'manager/getSafeMode': null,
                    'data/getWorkflowResults': vi.fn(() => ({})),
                    'data/getFormulas': {},
                    'data/getPluginFormulas': {},
                    'data/getCollections': {},
                    'libraries/getComponents': {},
                },
                dispatch,
            },
            globalVariables: {
                customCodeVariables: {},
            },
            wwVariable: {
                updateValue,
            },
        });
    });

    const destination = 'https://example.test/next?cart=1#pay';
    it('only requests the editor tab for same-tab external HTTPS actions', async () => {
        const open = preview(false, null);
        const request = vi.fn();
        wwLib.editor.requestExternalNavigation = request;
        wwLib.editor.managerOrigin = 'https://editor.test';
        await executeWorkflow(navigate(false));
        expect(request).toHaveBeenCalledExactlyOnceWith(destination);
        expect(open).not.toHaveBeenCalled();
        await executeWorkflow(navigate(true));
        await executeWorkflow(navigate(false, 'https://editor.test/'));
        await executeWorkflow(navigate(false, '/orders'));
        expect(request).toHaveBeenCalledOnce();
        expect(wwLib.$emit).toHaveBeenCalledWith('canvas:externalLink', new URL(destination));
    });

    function navigate(openInNewTab, externalUrl = destination) {
        return {
            id: 'navigate',
            firstAction: 'go',
            actions: { go: { id: 'go', type: 'change-page', navigateMode: 'external', externalUrl, openInNewTab } },
        };
    }

    function preview(isActive, tab) {
        const open = vi.fn(() => tab);
        const front = { open, location: { href: 'https://canvas.test/' }, navigator: { userActivation: { isActive } } };
        Object.assign(wwLib, {
            editor: { isolatedCanvas: true },
            getFrontWindow: () => front,
            wwNotification: { open: vi.fn() },
            $emit: vi.fn(),
        });
        return open;
    }

    describe.each([false, true])('external navigation with new tab %s', openInNewTab => {
        it.each([true, false])('offers a retry if blocked or expired (active %s)', async isActive => {
            const open = preview(isActive, null);
            await executeWorkflow(navigate(openInNewTab));
            expect(open).toHaveBeenCalledTimes(isActive ? 1 : 0);
            if (isActive) expect(open).toHaveBeenCalledExactlyOnceWith(destination, '_blank');
            expect(wwLib.$emit).toHaveBeenCalledWith('canvas:externalLink', new URL(destination));
            expect(wwLib.wwNotification.open).not.toHaveBeenCalled();
        });

        it('detaches the single Preview tab before loading the destination', async () => {
            const tab = { opener: {} };
            const open = preview(true, tab);
            const execution = await executeWorkflow(navigate(openInNewTab));
            expect(execution.error).toBeUndefined();
            expect(open).toHaveBeenCalledExactlyOnceWith(destination, '_blank');
            expect(tab.opener).toBeNull();
            expect(wwLib.$emit).not.toHaveBeenCalledWith('canvas:externalLink', expect.anything());
            expect(wwLib.wwNotification.open).toHaveBeenCalledTimes(openInNewTab ? 0 : 1);
        });

        it('respects the configured target in published apps', async () => {
            const open = vi.fn();
            wwLib.getFrontWindow = () => ({ open });
            await executePublishedWorkflow(navigate(openInNewTab));
            expect(open).toHaveBeenCalledExactlyOnceWith(destination, openInNewTab ? '_blank' : '_self');
        });
    });

    it('leaves mailto links to the browser even after a delay', async () => {
        const open = preview(false, null);
        await executeWorkflow(navigate(false, 'mailto:qa@example.test'));
        expect(open).toHaveBeenCalledExactlyOnceWith('mailto:qa@example.test', '_blank', 'noopener');
        expect(wwLib.$emit).not.toHaveBeenCalledWith('canvas:externalLink', expect.anything());
    });

    it.each([
        ['/orders?year=2026#paid', 'https://shop.example.test/orders?year=2026#paid'],
        ['./shipping', 'https://shop.example.test/shipping'],
        ['#summary', 'https://shop.example.test/#summary'],
        ['?q=1', 'https://shop.example.test/?q=1'],
        ['//other.example.test/next', 'https://other.example.test/next'],
        [destination, destination],
    ])('resolves %s against the published base for the Preview retry', async (address, expected) => {
        preview(false, null);
        wwLib.globalContext = { browser: { url: 'https://shop.example.test/fr/cart/details?view=all' } };
        await executeWorkflow(navigate(false, address));
        expect(wwLib.$emit).toHaveBeenCalledWith('canvas:externalLink', new URL(expected));
    });

    it.each([
        ['app', './shipping', 'https://shop.example.test/app/fr/cart/details/shipping'],
        ['app', '#summary', 'https://shop.example.test/app/fr/cart/details/app#summary'],
        ['app/', './shipping', 'https://shop.example.test/app/fr/cart/details/app/shipping'],
        ['/account/', './shipping', 'https://shop.example.test/account/shipping'],
        ['/account/', '/orders', 'https://shop.example.test/orders'],
        ['/account', '?q=1', 'https://shop.example.test/account?q=1'],
        ['https://docs.example.test/help/', '#summary', 'https://docs.example.test/help/#summary'],
        ['http://[', './shipping', 'https://shop.example.test/fr/cart/shipping'],
    ])('respects a custom base %s for %s in Preview', async (publishedBaseHref, address, expected) => {
        preview(false, null);
        wwLib.globalContext = { browser: { url: 'https://shop.example.test/fr/cart/details?view=all' } };
        wwLib.$store.getters['websiteData/getDesignInfo'] = { publishedBaseHref };
        await executeWorkflow(navigate(false, address));
        expect(wwLib.$emit).toHaveBeenCalledWith('canvas:externalLink', new URL(expected));
    });

    it.each([
        ['/orders', 'https://shop.example.test/orders'],
        ['./shipping', 'https://shop.example.test/app/qa/deep/links/shipping'],
        ['?q=1', 'https://shop.example.test/app/qa/deep/links/app?q=1'],
        ['#x', 'https://shop.example.test/app/qa/deep/links/app#x'],
        ['page-two', 'https://shop.example.test/app/qa/deep/links/page-two'],
        ['../x', 'https://shop.example.test/app/qa/deep/x'],
    ])('opens %s on the published host while the location reports the editor', async (address, expected) => {
        preview(false, null);
        wwLib.globalContext = { browser: { url: 'http://shop-editor.localhost:8080/qa/deep/links?view=all#old' } };
        wwLib.$store.getters['websiteData/getDesignInfo'] = {
            publishedHost: 'shop.example.test',
            publishedBaseHref: 'app',
        };
        await executeWorkflow(navigate(false, address));
        expect(wwLib.$emit).toHaveBeenCalledWith('canvas:externalLink', new URL(expected));
    });

    it('copies from the canvas window when the editor document cannot write to the clipboard', async () => {
        const editorWrite = vi.fn().mockRejectedValue(new DOMException('Document is not focused.', 'NotAllowedError'));
        const canvasWrite = vi.fn().mockResolvedValue(undefined);
        const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: { clipboard: { writeText: editorWrite } },
        });
        globalThis.wwLib.getFrontWindow = () => ({ navigator: { clipboard: { writeText: canvasWrite } } });

        try {
            const execution = await executeWorkflow({
                id: 'clipboard-workflow',
                firstAction: 'copy',
                actions: { copy: { id: 'copy', type: 'copy-clipboard', value: 'Copied from preview' } },
            });

            expect(execution.error).toBeUndefined();
            expect(canvasWrite).toHaveBeenCalledWith('Copied from preview');
            expect(editorWrite).not.toHaveBeenCalled();
        } finally {
            if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
            else delete globalThis.navigator;
        }
    });

    it('keeps the copy result and string conversion in the published window', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        globalThis.wwLib.getFrontWindow = () => ({ navigator: { clipboard: { writeText } } });
        const execution = await executePublishedWorkflow({
            id: 'clipboard-workflow',
            firstAction: 'copy',
            actions: { copy: { id: 'copy', type: 'copy-clipboard', value: 42 } },
        });

        expect(execution.error).toBeUndefined();
        expect(writeText).toHaveBeenCalledWith('42');
        expect(dispatch).toHaveBeenCalledWith('data/setWorkflowActionResult', expect.objectContaining({ result: 42 }));
    });

    it('uses the canvas selection fallback only for editor clipboard permission errors', async () => {
        const document = {};
        const writeText = vi.fn().mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError'));
        mockSelectionCopy.mockReturnValue(true);
        globalThis.wwLib.getFrontWindow = () => ({ document, navigator: { clipboard: { writeText } } });
        const execution = await executeWorkflow({
            id: 'clipboard-workflow',
            firstAction: 'copy',
            actions: { copy: { id: 'copy', type: 'copy-clipboard', value: 'test' } },
        });

        expect(execution.error).toBeUndefined();
        expect(mockSelectionCopy).toHaveBeenCalledWith('test', document);
    });

    it('keeps published clipboard permission failures without the editor fallback', async () => {
        const error = new DOMException('Write permission denied.', 'NotAllowedError');
        const writeText = vi.fn().mockRejectedValue(error);
        mockSelectionCopy.mockReturnValue(true);
        globalThis.wwLib.getFrontWindow = () => ({ navigator: { clipboard: { writeText } } });
        const execution = await executePublishedWorkflow({
            id: 'clipboard-workflow',
            firstAction: 'copy',
            actions: { copy: { id: 'copy', type: 'copy-clipboard', value: 'test' } },
        });

        expect(execution.error).toBe(error);
        expect(mockSelectionCopy).not.toHaveBeenCalled();
    });

    it('reports clipboard permission failures through the workflow error path', async () => {
        const error = new DOMException('Write permission denied.', 'NotAllowedError');
        const writeText = vi.fn().mockRejectedValue(error);
        globalThis.wwLib.getFrontWindow = () => ({ navigator: { clipboard: { writeText } } });
        const execution = await executeWorkflow({
            id: 'clipboard-workflow',
            firstAction: 'copy',
            actions: { copy: { id: 'copy', type: 'copy-clipboard', value: 'test' } },
        });

        expect(execution.error).toBe(error);
        expect(dispatch).toHaveBeenCalledWith(
            'data/setWorkflowError',
            expect.objectContaining({
                workflowId: 'clipboard-workflow',
                value: expect.objectContaining({ name: 'NotAllowedError' }),
            })
        );
    });

    it.each([
        ['editor', executeWorkflow],
        ['published', executePublishedWorkflow],
    ])(
        'uses the appropriate upload client in the %s build without sending editor credentials to S3',
        async (target, run) => {
            const originalAxios = globalThis.axios;
            const originalWwAxios = globalThis.wwAxios;
            const data = {
                signedRequest: 'https://upload.example/fixture',
                url: 'https://storage.example/fixture',
                name: 'photo',
                ext: 'png',
                size: 3,
            };
            const publicPost = vi.fn().mockResolvedValue({ data });
            const editorPost = vi.fn().mockResolvedValue({ data });
            const put = vi.fn().mockResolvedValue({});
            globalThis.axios = { post: publicPost, put };
            globalThis.wwAxios = { post: editorPost };
            globalThis.wwLib.wwApiRequests = { _getApiUrl: () => 'https://api.example/v1' };
            globalThis.wwLib.$store.getters['websiteData/getDesignInfo'] = { id: 'project-id' };
            const file = { name: 'photo.png', type: 'image/png', size: 3 };
            try {
                const execution = await run({
                    id: 'upload-workflow',
                    firstAction: 'upload',
                    actions: { upload: { id: 'upload', type: 'upload-file', varId: file } },
                });
                expect(execution.error).toBeUndefined();
                const expectedPost = target === 'editor' ? editorPost : publicPost;
                const unusedPost = target === 'editor' ? publicPost : editorPost;
                expect(expectedPost).toHaveBeenCalledWith(
                    'https://api.example/v1/designs/project-id/user-files',
                    expect.objectContaining({ name: 'photo.png', type: 'image/png', size: 3 })
                );
                expect(unusedPost).not.toHaveBeenCalled();
                expect(put).toHaveBeenCalledWith(
                    data.signedRequest,
                    file,
                    expect.objectContaining({ skipAuthorization: true })
                );
            } finally {
                globalThis.axios = originalAxios;
                globalThis.wwAxios = originalWwAxios;
            }
        }
    );

    it('delegates Table View load-more pagination to the store', async () => {
        const execution = await executeWorkflow({
            id: 'workflow-load-more-table-view',
            firstAction: 'load-more-action',
            actions: {
                'load-more-action': {
                    id: 'load-more-action',
                    type: 'fetch-table-view-load-more',
                    tableViewId: 'table-view-id',
                    limit: 10,
                    group: { __wwtype: 'js', code: "return { id: 'parent-group' }" },
                },
            },
        });

        expect(execution.error).toBeUndefined();
        expect(mockBackTableViewsStore.fetchMore).toHaveBeenCalledWith('table-view-id', {
            parameters: { limit: 10 },
            group: { id: 'parent-group' },
            noLog: true,
        });
        expect(mockBackTableViewsStore.fetchData).not.toHaveBeenCalled();
    });

    it('keeps results from individual tests with their owner and repeated instance', async () => {
        const workflow = {
            id: 'shared',
            firstAction: 'previous',
            actions: {
                previous: { id: 'previous', type: 'return', value: 'first row' },
                read: {
                    id: 'read',
                    type: 'return',
                    value: { __wwtype: 'f', code: 'context.workflow.previous?.result' },
                },
            },
        };
        const first = workflowTestPanel(crypto.randomUUID(), workflow, null).store;
        const second = workflowTestPanel(crypto.randomUUID(), workflow, null).store;
        await executeWorkflow(workflow, { context: { [workflowTestState]: first } });
        await executeWorkflowAction(workflow, 'read', { context: { [workflowTestState]: second } });
        expect(first.workflowResultsById.shared.previous.result).toBe('first row');
        expect(second.workflowResultsById.shared.previous).toBeUndefined();
        expect(second.workflowResultsById.shared.read.result).toBeUndefined();
        await executeWorkflowAction(workflow, 'read', { context: { [workflowTestState]: first } });
        expect(first.workflowResultsById.shared.read.result).toBe('first row');
    });

    it('keeps legacy workflows non-fatal when a config formula fails', async () => {
        const execution = await executeWorkflow({
            id: 'workflow-v1',
            firstAction: 'return-action',
            actions: {
                'return-action': {
                    id: 'return-action',
                    type: 'return',
                    value: {
                        __wwtype: 'f',
                        code: 'missing.value',
                    },
                },
            },
        });

        expect(execution.error).toBeUndefined();
        expect(execution.result).toBeUndefined();
        expect(dispatch).not.toHaveBeenCalledWith('data/setWorkflowError', expect.anything());
    });

    it('fails v2 workflows when a config formula fails', async () => {
        const execution = await executeWorkflow({
            id: 'workflow-v2',
            version: 2,
            firstAction: 'return-action',
            actions: {
                'return-action': {
                    id: 'return-action',
                    type: 'return',
                    value: {
                        __wwtype: 'f',
                        code: 'missing.value',
                    },
                },
            },
        });

        expect(execution.error).toMatchObject({
            name: 'FormulaError',
            message: expect.stringContaining('Formula evaluation error'),
        });
        expect(dispatch).toHaveBeenCalledWith('data/setWorkflowError', {
            workflowId: 'workflow-v2',
            value: expect.objectContaining({
                name: 'FormulaError',
                message: expect.stringContaining('Formula evaluation error'),
            }),
        });
    });

    it('evaluates update-variable formulas once before writing the result', async () => {
        globalThis.wwLib.globalVariables.customCodeVariables.list = [];
        mockVariablesStore.getConfiguration.mockImplementation(variableId =>
            variableId === 'list' ? { id: 'list', type: 'array' } : null
        );

        await executeWorkflow(
            {
                id: 'workflow-update-variable',
                firstAction: 'update-variable-action',
                actions: {
                    'update-variable-action': {
                        id: 'update-variable-action',
                        type: 'update-variable',
                        varId: 'list',
                        varValue: {
                            __wwtype: 'js',
                            code: `
                                const items = variables.list || [];
                                const value = context.item.data;
                                const index = items.indexOf(value);

                                if (index > -1) items.splice(index, 1);
                                else items.push(value);

                                return items;
                            `,
                        },
                    },
                },
            },
            {
                context: {
                    item: {
                        data: 1,
                    },
                },
            }
        );

        expect(updateValue).toHaveBeenCalledWith(
            'list',
            [1],
            expect.objectContaining({
                path: null,
                index: 0,
                arrayUpdateType: undefined,
            })
        );
    });

    it('stores the execution-resolved config for workflow action results', async () => {
        await executeWorkflow({
            id: 'workflow-config',
            firstAction: 'return-action',
            actions: {
                'return-action': {
                    id: 'return-action',
                    type: 'return',
                    value: {
                        __wwtype: 'js',
                        code: 'return "resolved value";',
                    },
                },
            },
        });

        const actionResultCall = dispatch.mock.calls.find(
            ([type, payload]) => type === 'data/setWorkflowActionResult' && payload.actionId === 'return-action'
        );

        expect(actionResultCall).toBeTruthy();
        expect(actionResultCall[1]).toMatchObject({
            workflowId: 'workflow-config',
            actionId: 'return-action',
            result: 'resolved value',
            config: {
                value: 'resolved value',
            },
        });
    });

    describe.each([false, true])('Chromium Preview with new tab %s', openInNewTab => {
        function chromium(tab) {
            const open = preview(true, tab);
            const { navigator } = wwLib.getFrontWindow();
            navigator.userAgentData = { brands: [{ brand: 'Chromium' }] };
            return open;
        }

        it('detaches a reserved tab before navigating so a delayed success never prompts again', async () => {
            // The reserved tab inherits the canvas referrer policy: only a noreferrer link keeps it empty.
            const link = {
                click: vi.fn(() =>
                    expect([tab.opener, link.href, link.rel]).toEqual([null, destination, 'noreferrer'])
                ),
            };
            const tab = { opener: {}, document: { createElement: vi.fn(() => link) }, location: { replace: vi.fn() } };
            const open = chromium(tab);
            // Chrome can open a delayed cross-origin destination without returning a handle.
            open.mockImplementation(url => (url === 'about:blank' ? tab : null));
            const execution = await executeWorkflow(navigate(openInNewTab));
            expect(execution.error).toBeUndefined();
            expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank');
            expect(tab.document.createElement).toHaveBeenCalledExactlyOnceWith('a');
            expect(link.click).toHaveBeenCalledOnce();
            expect(tab.location.replace).not.toHaveBeenCalled();
            expect(wwLib.$emit).not.toHaveBeenCalledWith('canvas:externalLink', expect.anything());
            expect(wwLib.wwNotification.open).toHaveBeenCalledTimes(openInNewTab ? 0 : 1);
        });

        it('offers the destination when the browser blocks the reserved tab', async () => {
            const open = chromium(null);
            await executeWorkflow(navigate(openInNewTab));
            expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank');
            expect(wwLib.$emit).toHaveBeenCalledWith('canvas:externalLink', new URL(destination));
            expect(wwLib.wwNotification.open).not.toHaveBeenCalled();
        });
    });
});
