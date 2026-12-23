import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasRunningCanvasAction } from '@/_common/editor/canvas/workflowActivity';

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

vi.mock('@/_front/use/editor/projectTransport', () => ({ requestProjectTransport: vi.fn() }));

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

import { executeWorkflow } from './workflows.js';
import { debugSecretValues, redactWorkflowTestResults } from './workflowLogSecrets.js';
import { workflowTestPanel, workflowTestState, clearWorkflowTestPanels } from '@/_front/use/editor/workflowTestState';
import { discardWorkflowRuns, mirrorWorkflowRuns } from '@/_front/use/editor/mirrorWorkflowRuns';
import { executeBackendWorkflow } from '@/_common/helpers/code/backendWorkflows.js';

import api from '@/_manager/services/newApi';
import { requestProjectTransport } from '@/_front/use/editor/projectTransport';
import * as workflowTracking from './workflowTracking.js';

// Optional access keeps this suite meaningful against the pre-WW-6080 module shape.
const { resetWorkflowLogSenderForTests, workflowLogSenderStats } = workflowTracking;
import {
    WORKFLOW_DIAGNOSTICS_CONTRACT,
    buildPathologicalFixtures,
    containsForbiddenMarker,
    utf8Bytes,
} from '../../../../../../tests/diagnostics/workflowDiagnosticsContract.mjs';

const DESIGN_ID = '7f1b6c1e-1d3c-4b3a-9c55-7c0ad2a3c111';
const fixtures = buildPathologicalFixtures();

function returnWorkflow(id = 'workflow-diagnostics') {
    return {
        id,
        firstAction: 'return-action',
        actions: {
            'return-action': { id: 'return-action', type: 'return', value: 'business-result' },
        },
    };
}

describe('executeWorkflow remote diagnostics', () => {
    let workflowResults;
    let saveWorkflowLogs;
    let getMe;

    beforeEach(() => {
        globalThis.FileList = class FileList {};
        workflowResults = {};
        saveWorkflowLogs = vi.fn((_target, body) =>
            Promise.resolve({ version: 2, accepted: JSON.parse(body).entries.map(entry => entry.id) })
        );
        api.projects = { saveWorkflowLogBatch: saveWorkflowLogs };
        getMe = vi.fn().mockResolvedValue({ id: 'editor-user', isEmailVerified: true });
        api.users = { getMe };
        resetWorkflowLogSenderForTests?.();
        globalThis.wwLib = {
            WW_SAFE_MODE_HARD: 'hard',
            $pinia: {},
            store: {
                manager: {
                    user: { id: 'editor-user' },
                    safeMode: null,
                    setWorkflowLoadingStatus: vi.fn(),
                    setWorkflowActionLoadingStatus: vi.fn(),
                },
                websiteData: { designInfo: { id: DESIGN_ID } },
                data: {
                    workflowResultsById: new Proxy({}, { get: () => workflowResults }),
                    formulas: {},
                    pluginFormulas: {},
                    collections: {},
                    resetWorkflowResult: vi.fn(),
                    setWorkflowActionResult: vi.fn(),
                    setWorkflowError: vi.fn(),
                },
                libraries: { components: {} },
                debugger: { startWorkflow: vi.fn(() => 'execution-id'), stopWorkflow: vi.fn(), log: vi.fn() },
                integrations: { getCodeBindings: () => ({}) },
            },
            globalVariables: { customCodeVariables: {} },
            wwVariable: { updateValue: vi.fn((_, value) => value) },
        };
    });

    it('keeps the canvas busy during a delay and releases it after the next action', async () => {
        const workflow = returnWorkflow();
        workflow.firstAction = 'pause';
        workflow.actions.pause = { id: 'pause', type: 'wait', value: 30, next: 'return-action' };
        const run = executeWorkflow(workflow, {});
        expect(hasRunningCanvasAction()).toBe(true);
        expect(await run).toEqual({ error: undefined, result: 'business-result' });
        expect(hasRunningCanvasAction()).toBe(false);
    });

    it('persists one bounded encoded envelope without the raw workflow context', async () => {
        workflowResults = {
            'return-action': { result: fixtures.wideArray },
            huge: { result: fixtures.wideObject },
            cyclic: { result: fixtures.cyclic },
            text: { result: fixtures.unicode },
        };
        const context = {
            parameters: { email: 'user@example.com' },
            component: { token: 'secret-session-token', props: fixtures.wideObject },
            auth: { password: 'secret-password' },
        };

        const execution = await executeWorkflow(returnWorkflow(), { context });

        expect(execution).toEqual({ error: undefined, result: 'business-result' });
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        expect(saveWorkflowLogs).toHaveBeenCalledTimes(1);
        const [designId, body, options] = saveWorkflowLogs.mock.calls[0];
        expect(designId).toBe(DESIGN_ID);
        expect(typeof body).toBe('string');
        expect(utf8Bytes(body)).toBeLessThanOrEqual(WORKFLOW_DIAGNOSTICS_CONTRACT.storedSender.maxBatchBytes);
        expect(options.signal).toBeInstanceOf(globalThis.AbortSignal);
        expect(containsForbiddenMarker(body)).toBe(false);

        const parsed = JSON.parse(body).entries[0];
        expect(parsed).toMatchObject({
            designId: DESIGN_ID,
            workflowId: 'workflow-diagnostics',
            traceId: context.traceId,
            type: 'global',
            origin: 'front',
            hasError: false,
        });
        expect(parsed.context.parameters).toEqual({ email: 'user@example.com' });
        expect(parsed.context.component).toBeUndefined();
        expect(parsed.context.diagnostics.truncationCount).toBeGreaterThan(0);
    });

    it('masks passwords, session tokens and typed secret values in the stored log, not in the live results (WW-6128)', async () => {
        const session = { access_token: 'jwt-access', refresh_token: 'jwt-refresh' };
        workflowResults = {
            'return-action': {
                config: { args: { email: 'user@example.com', password: 'Typed-Pa55' } },
                result: { user: { id: 'user-1', email: 'user@example.com' }, session },
            },
            note: { config: { varValue: 'my password is Typed-Pa55' }, result: null },
        };
        globalThis.wwLib.store.websiteData.wwObjects = {
            'password-input': { content: { default: { type: 'password' } } },
        };
        globalThis.wwLib.store.variables = {
            components: { 'password-input-value': { name: 'value', componentUid: 'password-input' } },
            values: { 'password-input-value': 'Typed-Pa55' },
        };
        globalThis.wwLib.getFrontDocument = () => ({ querySelectorAll: () => [] });

        await executeWorkflow(returnWorkflow(), {
            event: { value: 'Typed-Pa55' },
            executionContext: { type: 'e', uid: 'password-input' },
        });
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });

        const body = saveWorkflowLogs.mock.calls[0][1];
        expect(body).not.toContain('Typed-Pa55');
        expect(body).not.toContain('jwt-access');
        const parsed = JSON.parse(body).entries[0];
        expect(parsed.logs['return-action'].config.args).toEqual({ email: 'user@example.com', password: '***' });
        expect(parsed.logs['return-action'].result).toEqual({
            user: { id: 'user-1', email: 'user@example.com' },
            session: { access_token: '***', refresh_token: '***' },
        });
        expect(parsed.logs.note.config.varValue).toBe('my password is ***');
        expect(parsed.context.event).toEqual({ value: '***' });
        // Formulas reading the result during the run still get the real values.
        expect(workflowResults['return-action'].result.session).toBe(session);
        expect(session.access_token).toBe('jwt-access');
    });

    it('keeps the run secrets for the debug panels after the form clears, without touching the results (WW-6128)', async () => {
        const result = { echo: 'received Typed-Pa55' };
        workflowResults = { 'return-action': { config: { body: 'pwd=Typed-Pa55' }, result } };
        const values = { 'password-input-value': 'Typed-Pa55' };
        globalThis.wwLib.store.websiteData.wwObjects = {
            'password-input': { content: { default: { type: 'password' } } },
        };
        globalThis.wwLib.store.variables = {
            components: { 'password-input-value': { name: 'value', componentUid: 'password-input' } },
            values,
        };
        globalThis.wwLib.getFrontDocument = () => ({ querySelectorAll: () => [] });
        // The form clears its password while the run ends.
        globalThis.wwLib.store.manager.setWorkflowLoadingStatus = vi.fn(({ value }) => {
            if (!value) values['password-input-value'] = '';
        });
        const component = { workflowsResults: {} };

        await executeWorkflow(returnWorkflow('app-login'), {});
        values['password-input-value'] = 'Typed-Pa55';
        await executeWorkflow(returnWorkflow('component-login'), { context: { component }, internal: 'component-uid' });
        values['password-input-value'] = '';

        expect(debugSecretValues({ workflowId: 'app-login' })).toEqual(['Typed-Pa55']);
        expect(debugSecretValues({ workflowId: 'component-login', component })).toEqual(['Typed-Pa55']);
        expect(debugSecretValues({ workflowId: 'component-login' })).toEqual([]);
        expect(workflowResults['return-action'].result).toBe(result);
        expect(result.echo).toBe('received Typed-Pa55');

        // The next run of the workflow, with an empty form, starts from its own values.
        await executeWorkflow(returnWorkflow('app-login'), {});
        expect(debugSecretValues({ workflowId: 'app-login' })).toEqual([]);
    });

    it('does not send a workflow that finishes after Preview switched accounts', async () => {
        const peer = { postMessage: vi.fn() };
        const scope = { project: crypto.randomUUID(), page: 'home', session: crypto.randomUUID(), revision: 0 };
        const mirror = mirrorWorkflowRuns({ peer, origin: 'https://canvas.example.test', scope });
        try {
            const workflow = returnWorkflow('previous');
            workflow.firstAction = 'pause';
            workflow.actions.pause = { id: 'pause', type: 'wait', value: 10, next: 'return-action' };
            const running = executeWorkflow(workflow);
            discardWorkflowRuns();
            await running;
            await executeWorkflow(returnWorkflow('current'));
            await new Promise(resolve => setTimeout(resolve, 250));
            expect(peer.postMessage.mock.calls.map(([data]) => JSON.parse(data).workflow)).toEqual(['current']);
        } finally {
            mirror.stop();
        }
    });

    it('sends the workflow panel the masked last run of a live workflow, not of a canvas Test (WW-7420)', async () => {
        const session = { access_token: 'jwt-access' };
        workflowResults = { 'return-action': { config: { body: 'pwd=Typed-Pa55' }, result: { session } } };
        const values = { 'password-input-value': 'Typed-Pa55' };
        globalThis.wwLib.store.websiteData.wwObjects = {
            'password-input': { content: { default: { type: 'password' } } },
        };
        globalThis.wwLib.store.variables = {
            components: { 'password-input-value': { name: 'value', componentUid: 'password-input' } },
            values,
        };
        globalThis.wwLib.getFrontDocument = () => ({ querySelectorAll: () => [] });
        // The form clears its password while the run ends.
        globalThis.wwLib.store.manager.setWorkflowLoadingStatus = vi.fn(({ value }) => {
            if (!value) values['password-input-value'] = '';
        });
        const peer = { postMessage: vi.fn() };
        const scope = { project: crypto.randomUUID(), page: 'home', session: crypto.randomUUID(), revision: 0 };
        const mirror = mirrorWorkflowRuns({ peer, origin: 'https://canvas.example.test', scope });
        clearWorkflowTestPanels();
        const panel = workflowTestPanel('panel-login', returnWorkflow('tested'), null);
        try {
            await executeWorkflow(returnWorkflow('login'), { executionContext: { type: 'e', uid: 'button' } });
            await executeWorkflow(returnWorkflow('tested'), { context: { [workflowTestState]: panel.store } });
            await new Promise(resolve => setTimeout(resolve, 250));
        } finally {
            mirror.stop();
            clearWorkflowTestPanels();
        }

        expect(peer.postMessage).toHaveBeenCalledTimes(1);
        const message = JSON.parse(peer.postMessage.mock.calls[0][0]);
        expect(message).toMatchObject({ ...scope, operation: 'workflowRunResult', workflow: 'login', component: null });
        expect(message.sample).not.toContain('Typed-Pa55');
        expect(message.sample).not.toContain('jwt-access');
        expect(JSON.parse(message.sample)['return-action']).toBeTruthy();
        expect(session.access_token).toBe('jwt-access');
    });

    it('masks a password an earlier run kept in a workflow variable when the next run fails before setting it (WW-6128)', async () => {
        const values = { 'password-input-value': 'Typed-Pa55' };
        globalThis.wwLib.store.websiteData.wwObjects = {
            'password-input': { content: { default: { type: 'password' } } },
        };
        globalThis.wwLib.store.variables = {
            components: { 'password-input-value': { name: 'value', componentUid: 'password-input' } },
            values,
        };
        globalThis.wwLib.getFrontDocument = () => ({ querySelectorAll: () => [] });
        // The app's results keep only the workflow variables when a run starts, as the data store does.
        globalThis.wwLib.store.data.resetWorkflowResult = vi.fn(() => {
            workflowResults = workflowResults.variables ? { variables: workflowResults.variables } : {};
        });
        // Run A stored the typed password in a workflow variable, then the form was cleared.
        workflowResults = {};
        await executeWorkflow(returnWorkflow('login'), {});
        workflowResults.variables = { 'set-var': { value: 'Typed-Pa55' } };
        values['password-input-value'] = '';
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        saveWorkflowLogs.mockClear();

        // Run B fails before it sets the variable again.
        const execution = await executeWorkflow(
            {
                id: 'login',
                version: 2,
                firstAction: 'fail',
                actions: { fail: { id: 'fail', type: 'return', value: { __wwtype: 'f', code: 'missing.value' } } },
            },
            {}
        );

        expect(execution.error).toMatchObject({ name: 'FormulaError' });
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        const body = saveWorkflowLogs.mock.calls[0][1];
        expect(body).not.toContain('Typed-Pa55');
        expect(JSON.parse(body).entries[0].logs.variables['set-var'].value).toBe('***');
        // The debug panels and the Logs panel mask it too; the workflow still reads the real value.
        expect(debugSecretValues({ workflowId: 'login' })).toEqual(['Typed-Pa55']);
        expect(workflowResults.variables['set-var'].value).toBe('Typed-Pa55');

        // Same for a component's internal workflow, whose results the component keeps.
        values['password-input-value'] = 'Typed-Pa55';
        const component = { workflowsResults: {} };
        await executeWorkflow(returnWorkflow('component-login'), { context: { component }, internal: 'component-uid' });
        component.workflowsResults['component-login'].variables = { 'set-var': { value: 'Typed-Pa55' } };
        values['password-input-value'] = '';
        await executeWorkflow(returnWorkflow('component-login'), { context: { component }, internal: 'component-uid' });
        expect(debugSecretValues({ workflowId: 'component-login', component })).toEqual(['Typed-Pa55']);
    });

    it('keeps the live run’s masks when the same workflow is tested in the isolated canvas, and the reverse (WW-6128)', async () => {
        const values = { 'password-input-value': 'Typed-Pa55' };
        globalThis.wwLib.store.websiteData.wwObjects = {
            'password-input': { content: { default: { type: 'password' } } },
        };
        globalThis.wwLib.store.variables = {
            components: { 'password-input-value': { name: 'value', componentUid: 'password-input' } },
            values,
        };
        globalThis.wwLib.getFrontDocument = () => ({ querySelectorAll: () => [] });
        // The app's results keep only the workflow variables when a run starts, as the data store does.
        globalThis.wwLib.store.data.resetWorkflowResult = vi.fn(() => {
            workflowResults = workflowResults.variables ? { variables: workflowResults.variables } : {};
        });
        const failing = {
            id: 'login',
            version: 2,
            firstAction: 'fail',
            actions: { fail: { id: 'fail', type: 'return', value: { __wwtype: 'f', code: 'missing.value' } } },
        };
        clearWorkflowTestPanels();
        // The canvas keeps a test's results in the panel's own store, apart from the app's.
        const panel = workflowTestPanel('panel-login', failing, null);
        const testContext = () => ({ [workflowTestState]: panel.store });

        // A live run stored the typed password in a workflow variable, then the form was cleared.
        workflowResults = {};
        await executeWorkflow(returnWorkflow('login'), {});
        workflowResults.variables = { 'set-var': { value: 'Typed-Pa55' } };
        values['password-input-value'] = '';

        // A full test of the same workflow in the canvas starts a new run of the test store only.
        await executeWorkflow(returnWorkflow('login'), { context: testContext() });
        expect(debugSecretValues({ workflowId: 'login' })).toEqual(['Typed-Pa55']);
        expect(debugSecretValues({ workflowId: 'login', results: panel.store })).toEqual([]);
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        saveWorkflowLogs.mockClear();

        // The next live run fails before it sets the variable again: its stored trace still masks the kept value.
        await executeWorkflow(failing, {});
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        const body = saveWorkflowLogs.mock.calls[0][1];
        expect(body).not.toContain('Typed-Pa55');
        expect(JSON.parse(body).entries[0].logs.variables['set-var'].value).toBe('***');
        expect(workflowResults.variables['set-var'].value).toBe('Typed-Pa55');

        // The reverse: a canvas test kept the password in its own store, then the form was cleared and a live run of
        // the same workflow started. The test panel's sample and the test store's next trace still mask it.
        values['password-input-value'] = 'Typed-Pa55';
        await executeWorkflow(returnWorkflow('login'), { context: testContext() });
        panel.store.setWorkflowVariable({
            workflowId: 'login',
            actionId: 'set-var',
            value: 'Typed-Pa55',
            type: 'string',
        });
        values['password-input-value'] = '';
        workflowResults = {};
        await executeWorkflow(returnWorkflow('login'), {});
        expect(debugSecretValues({ workflowId: 'login' })).toEqual([]);
        expect(debugSecretValues({ workflowId: 'login', results: panel.store })).toEqual(['Typed-Pa55']);
        const sample = redactWorkflowTestResults(panel.store.workflowResultsById.login, failing, {
            workflowId: 'login',
            component: null,
            results: panel.store,
        });
        expect(sample.variables['set-var'].value).toBe('***');
        expect(panel.store.workflowResultsById.login.variables['set-var'].value).toBe('Typed-Pa55');

        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        saveWorkflowLogs.mockClear();
        await executeWorkflow(failing, { context: testContext() });
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        const testBody = saveWorkflowLogs.mock.calls[0][1];
        expect(testBody).not.toContain('Typed-Pa55');
        expect(JSON.parse(testBody).entries[0].logs.variables['set-var'].value).toBe('***');
        clearWorkflowTestPanels();
    });

    it('masks a password the calling workflow saw in a called workflow’s stored log after the form cleared it (WW-6128)', async () => {
        const values = { 'password-input-value': 'Typed-Pa55' };
        globalThis.wwLib.store.websiteData.wwObjects = {
            'password-input': { content: { default: { type: 'password' } } },
        };
        globalThis.wwLib.store.variables = {
            components: { 'password-input-value': { name: 'value', componentUid: 'password-input' } },
            values,
        };
        globalThis.wwLib.getFrontDocument = () => ({ querySelectorAll: () => [] });
        const live = {};
        globalThis.wwLib.store.data.setWorkflowActionResult = vi.fn(({ workflowId, actionId, result, config }) => {
            live[workflowId] = { ...live[workflowId], [actionId]: { result, config } };
        });
        const child = {
            id: 'child',
            firstAction: 'child-return',
            actions: { 'child-return': { id: 'child-return', type: 'return', value: 'child-done' } },
        };
        // The parent waits, the form is cleared, then it calls the child. The parameter name says nothing secret:
        // only the value the parent saw can mask it.
        const parent = type => ({
            id: 'parent',
            firstAction: 'wait',
            actions: {
                wait: { id: 'wait', type: 'wait', value: 0, next: 'call-child' },
                'call-child': { id: 'call-child', type, workflowId: 'child', parameters: { userInput: 'Typed-Pa55' } },
            },
        });
        const runClearingTheForm = async (workflow, options) => {
            values['password-input-value'] = 'Typed-Pa55';
            const execution = executeWorkflow(workflow, options);
            values['password-input-value'] = '';
            await execution;
            await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
            return saveWorkflowLogs.mock.calls.flatMap(([, body]) => JSON.parse(body).entries);
        };
        globalThis.wwLib.store.data.frontendWorkflows = { child };

        const entries = await runClearingTheForm(parent('execute-workflow'), { executionContext: { type: 'a' } });

        const childEntry = entries.find(entry => entry.workflowId === 'child');
        expect(childEntry.context.parameters).toEqual({ userInput: '***' });
        expect(JSON.stringify(entries)).not.toContain('Typed-Pa55');
        // The child's debug panels mask it too; the live parameters and results keep the real value.
        expect(debugSecretValues({ workflowId: 'child' })).toEqual(['Typed-Pa55']);
        expect(live.parent['call-child'].config.parameters).toEqual({ userInput: 'Typed-Pa55' });
        expect(live.child['child-return'].result).toBe('child-done');

        // Same for a component's internal workflow calling one of its inner workflows.
        saveWorkflowLogs.mockClear();
        const component = { baseUid: 'library-component', workflowsResults: {} };
        globalThis.wwLib.store.libraries.components = {
            'library-component': { inner: { workflows: { child } } },
        };
        const internalEntries = await runClearingTheForm(parent('execute-inner-workflow'), {
            context: { component },
            internal: 'component-uid',
        });
        expect(internalEntries.find(entry => entry.workflowId === 'child').context.parameters).toEqual({
            userInput: '***',
        });
        expect(JSON.stringify(internalEntries)).not.toContain('Typed-Pa55');
        expect(debugSecretValues({ workflowId: 'child', component })).toEqual(['Typed-Pa55']);
        expect(component.workflowsResults.parent['call-child'].config.parameters).toEqual({ userInput: 'Typed-Pa55' });
    });

    it('keeps the local debugger results untouched', async () => {
        const result = { rows: Array.from({ length: 1000 }, (_, i) => ({ i })) };
        workflowResults = { 'return-action': { result } };

        await executeWorkflow(returnWorkflow(), {});

        expect(workflowResults['return-action'].result).toBe(result);
        expect(result.rows).toHaveLength(1000);
    });

    it('does not let a rejected log request reach the business result or unhandled rejections', async () => {
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            saveWorkflowLogs.mockImplementation(() => Promise.reject(new Error('Back unavailable')));

            const execution = await executeWorkflow(returnWorkflow(), {});
            await new Promise(resolve => setTimeout(resolve, 10));

            expect(execution).toEqual({ error: undefined, result: 'business-result' });
            await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
            expect(saveWorkflowLogs).toHaveBeenCalledTimes(1);
            expect(workflowLogSenderStats?.()).toMatchObject({ failures: 1, pending: 1, inFlight: false });
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    it('pauses after a session 401, discards the old batches and resumes only new diagnostics', async () => {
        let rejectUpload;
        saveWorkflowLogs.mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    rejectUpload = reject;
                })
        );

        await executeWorkflow(returnWorkflow('refused-workflow'));
        const firstFlush = workflowTracking.flushWorkflowLogs();
        await vi.waitFor(() => expect(saveWorkflowLogs).toHaveBeenCalledTimes(1));
        await executeWorkflow(returnWorkflow('queued-before-refusal'));
        rejectUpload({ response: { status: 401, data: { code: 'NOT_FOUND' } } });
        await firstFlush;

        const execution = await executeWorkflow(returnWorkflow('executed-while-paused'));
        expect(execution).toEqual({ error: undefined, result: 'business-result' });

        getMe.mockRejectedValueOnce({ response: { status: 401 } });
        await workflowTracking.revalidateWorkflowLogSession();
        getMe.mockResolvedValueOnce({ id: 'different-user', isEmailVerified: true });
        await workflowTracking.revalidateWorkflowLogSession();
        await executeWorkflow(returnWorkflow('wrong-account-while-paused'));
        await workflowTracking.flushWorkflowLogs();
        expect(saveWorkflowLogs).toHaveBeenCalledTimes(1);
        expect(workflowLogSenderStats().abandoned).toBe(2);

        await workflowTracking.revalidateWorkflowLogSession();
        await executeWorkflow(returnWorkflow('new-session-workflow'));
        await workflowTracking.flushWorkflowLogs();

        expect(saveWorkflowLogs).toHaveBeenCalledTimes(2);
        expect(JSON.parse(saveWorkflowLogs.mock.calls[1][1]).entries.map(entry => entry.workflowId)).toEqual([
            'new-session-workflow',
        ]);
    });

    it('stops relaying new preview diagnostics after the manager returns 401', async () => {
        wwLib.editor = { isolatedCanvas: true };
        requestProjectTransport.mockRejectedValueOnce({ status: 401 });
        await executeWorkflow(returnWorkflow('expired-preview-session'));
        await workflowTracking.flushWorkflowLogs();

        await workflowTracking.revalidateWorkflowLogSession();
        await expect(executeWorkflow(returnWorkflow('still-runs'))).resolves.toMatchObject({
            result: 'business-result',
        });
        await workflowTracking.flushWorkflowLogs();

        expect(requestProjectTransport).toHaveBeenCalledTimes(1);
        expect(getMe).not.toHaveBeenCalled();
        expect(saveWorkflowLogs).not.toHaveBeenCalled();
    });

    it('shares overlapping session checks and ignores a verification for a previous editor account', async () => {
        saveWorkflowLogs.mockRejectedValueOnce({ response: { status: 401 } });
        await executeWorkflow(returnWorkflow());
        await workflowTracking.flushWorkflowLogs();

        let confirmSession;
        getMe.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    confirmSession = resolve;
                })
        );
        const firstCheck = workflowTracking.revalidateWorkflowLogSession();
        await workflowTracking.revalidateWorkflowLogSession();
        expect(getMe).toHaveBeenCalledTimes(1);

        wwLib.store.manager.user = { id: 'different-user' };
        confirmSession({ id: 'editor-user', isEmailVerified: true });
        await firstCheck;
        await executeWorkflow(returnWorkflow('old-verification'));
        await workflowTracking.flushWorkflowLogs();
        expect(saveWorkflowLogs).toHaveBeenCalledTimes(1);

        getMe.mockResolvedValueOnce({ id: 'different-user', isEmailVerified: false });
        await workflowTracking.revalidateWorkflowLogSession();
        await executeWorkflow(returnWorkflow('unverified-account'));
        await workflowTracking.flushWorkflowLogs();
        expect(saveWorkflowLogs).toHaveBeenCalledTimes(1);
    });

    it('revalidates a visible editor when a delayed 401 arrives after the user returns', async () => {
        let rejectUpload;
        saveWorkflowLogs.mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    rejectUpload = reject;
                })
        );
        await executeWorkflow(returnWorkflow('delayed-refusal'));
        const firstFlush = workflowTracking.flushWorkflowLogs();
        await vi.waitFor(() => expect(saveWorkflowLogs).toHaveBeenCalledTimes(1));

        // The old request is still in flight when the reauthenticated editor becomes visible.
        await workflowTracking.revalidateWorkflowLogSession();
        expect(getMe).not.toHaveBeenCalled();

        const originalDocument = globalThis.document;
        globalThis.document = { visibilityState: 'visible' };
        try {
            rejectUpload({ response: { status: 401 } });
            await firstFlush;
            expect(getMe).toHaveBeenCalledTimes(1);
            await executeWorkflow(returnWorkflow('after-delayed-refusal'));
            await workflowTracking.flushWorkflowLogs();
            expect(saveWorkflowLogs).toHaveBeenCalledTimes(2);
        } finally {
            if (originalDocument === undefined) delete globalThis.document;
            else globalThis.document = originalDocument;
        }
    });

    it('checks again when the editor returns during an earlier failed session check', async () => {
        saveWorkflowLogs.mockRejectedValueOnce({ response: { status: 401 } });
        await executeWorkflow(returnWorkflow());
        await workflowTracking.flushWorkflowLogs();

        let rejectSessionCheck;
        getMe.mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    rejectSessionCheck = reject;
                })
        );
        const firstCheck = workflowTracking.revalidateWorkflowLogSession();
        await workflowTracking.revalidateWorkflowLogSession();
        expect(getMe).toHaveBeenCalledTimes(1);

        rejectSessionCheck({ response: { status: 401 } });
        await firstCheck;
        expect(getMe).toHaveBeenCalledTimes(2);
        await executeWorkflow(returnWorkflow('after-second-check'));
        await workflowTracking.flushWorkflowLogs();
        expect(saveWorkflowLogs).toHaveBeenCalledTimes(2);
    });

    it('ignores a visibility check before the editor store is initialized', async () => {
        delete globalThis.wwLib;
        await expect(workflowTracking.revalidateWorkflowLogSession()).resolves.toBeUndefined();
        expect(getMe).not.toHaveBeenCalled();
    });

    it('does not let a capture failure alter the business result', async () => {
        workflowResults = new Proxy(
            {},
            {
                ownKeys() {
                    throw new Error('hostile results');
                },
            }
        );

        const execution = await executeWorkflow(returnWorkflow(), {});

        expect(execution).toEqual({ error: undefined, result: 'business-result' });
    });

    it('gives the catch of a try what a failed server call answered: its status and its body', async () => {
        const refused = Object.assign(new Error('Conflict'), {
            status: 409,
            data: { message: 'Only 2 seats left', seatsLeft: 2 },
        });
        vi.mocked(executeBackendWorkflow).mockRejectedValueOnce(refused);
        const workflow = {
            id: 'workflow-try',
            version: 2,
            firstAction: 'try',
            actions: {
                try: {
                    id: 'try',
                    type: 'trycatch',
                    catch: true,
                    branches: [
                        { value: 'try', id: 'call' },
                        { value: 'catch', id: 'caught' },
                    ],
                },
                call: { id: 'call', type: 'execute-backend-workflow:endpoint', args: {} },
                caught: { id: 'caught', type: 'return', value: 'handled' },
            },
        };

        await executeWorkflow(workflow, {});

        const kept = wwLib.store.data.setWorkflowActionResult.mock.calls
            .map(([saved]) => saved)
            .find(saved => saved.actionId === 'try' && saved.result?.caughtError);
        expect(kept.result.caughtError).toEqual({
            name: 'Error',
            message: 'Conflict',
            cause: undefined,
            status: 409,
            data: { message: 'Only 2 seats left', seatsLeft: 2 },
        });
    });

    it('keeps the caught error of anything else as it was: a name, a message and a cause', async () => {
        const workflow = {
            id: 'workflow-try-plain',
            version: 2,
            firstAction: 'try',
            actions: {
                try: {
                    id: 'try',
                    type: 'trycatch',
                    catch: true,
                    branches: [
                        { value: 'try', id: 'fails' },
                        { value: 'catch', id: 'caught' },
                    ],
                },
                fails: { id: 'fails', type: 'return', value: { __wwtype: 'f', code: 'missing.value' } },
                caught: { id: 'caught', type: 'return', value: 'handled' },
            },
        };

        await executeWorkflow(workflow, {});

        const kept = wwLib.store.data.setWorkflowActionResult.mock.calls
            .map(([saved]) => saved)
            .find(saved => saved.actionId === 'try' && saved.result?.caughtError);
        expect(Object.keys(kept.result.caughtError)).toEqual(['name', 'message', 'cause']);
    });

    it('persists workflow errors with a reserved error budget', async () => {
        workflowResults = { 'return-action': { result: fixtures.wideArray } };
        const workflow = {
            id: 'workflow-error',
            version: 2,
            firstAction: 'return-action',
            actions: {
                'return-action': {
                    id: 'return-action',
                    type: 'return',
                    value: { __wwtype: 'f', code: 'missing.value' },
                },
            },
        };

        const execution = await executeWorkflow(workflow, {});

        expect(execution.error).toMatchObject({ name: 'FormulaError' });
        await workflowTracking.flushWorkflowLogs({ timeoutMs: 50 });
        const parsed = JSON.parse(saveWorkflowLogs.mock.calls[0][1]).entries[0];
        expect(parsed.hasError).toBe(true);
        expect(parsed.context.isError).toBe(true);
        expect(parsed.errorSummary).toMatch(/^FormulaError: /);
        expect(parsed.context.errors[0]).toMatchObject({ name: 'FormulaError' });
    });
});
