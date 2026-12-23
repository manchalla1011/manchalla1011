import { beforeEach, describe, expect, it } from 'vitest';
import {
    SENSITIVE_EVENT,
    collectSensitiveInputValues,
    copyInheritedSecretValues,
    debugSecretValues,
    endExecutionSecretValues,
    inheritedSecretValues,
    isSensitiveElement,
    passSecretValuesToChild,
    isSensitiveInputTarget,
    redactDebugLogValue,
    redactTriggerEvent,
    rememberExecutionSecretValues,
    rememberRunSecretValues,
} from './workflowLogSecrets.js';

function input(attributes = {}, uid = null) {
    return {
        tagName: 'INPUT',
        type: attributes.type || 'text',
        value: attributes.value || '',
        getAttribute: name => attributes[name] ?? null,
        closest: () => (uid ? { getAttribute: () => uid } : null),
    };
}

describe('workflow log secrets of the page (WW-6128)', () => {
    let domInputs;

    beforeEach(() => {
        domInputs = [];
        globalThis.wwLib = {
            store: {
                websiteData: {
                    wwObjects: {
                        password: { content: { default: { type: 'password' } } },
                        email: { content: { default: { type: 'email' } } },
                        otp: { content: { default: { format: '999999', maskInput: false } } },
                        code: { content: { default: { nbrOfCode: 6 } } },
                    },
                },
                variables: {
                    components: {
                        'password-value': { name: 'value', componentUid: 'password' },
                        'email-value': { name: 'value', componentUid: 'email' },
                        'otp-value': { name: 'value', componentUid: 'otp' },
                        'code-value': { name: 'value', componentUid: 'code' },
                        'password-focus': { name: 'isFocused', componentUid: 'password' },
                    },
                    values: {
                        'password-value': 'hunter22',
                        'email-value': 'a@b.co',
                        'otp-value': '123456',
                        'code-value': '',
                        'password-focus': true,
                    },
                },
            },
            getFrontDocument: () => ({ querySelectorAll: () => domInputs }),
        };
    });

    it('recognizes password, OTP and verification code elements', () => {
        expect(['password', 'email', 'otp', 'code', 'missing'].map(isSensitiveElement)).toEqual([
            true,
            false,
            true,
            true,
            false,
        ]);
    });

    it('collects the non-empty values of secret inputs, from variables and from the page', () => {
        domInputs = [
            input({ type: 'password', value: 'from-dom-1' }),
            input({ autocomplete: 'one-time-code', value: '' }),
        ];
        expect(collectSensitiveInputValues().sort()).toEqual(['123456', 'from-dom-1', 'hunter22']);
    });

    it('recognizes keys typed in secret fields', () => {
        expect(isSensitiveInputTarget(input({ type: 'password' }))).toBe(true);
        expect(isSensitiveInputTarget(input({ autocomplete: 'current-password' }))).toBe(true);
        expect(isSensitiveInputTarget(input({ autocomplete: 'username' }))).toBe(false);
        // A password input shown in clear (type "text") is still known from its element.
        expect(isSensitiveInputTarget(input({}, 'password'))).toBe(true);
        expect(isSensitiveInputTarget({ tagName: 'DIV' })).toBe(false);
        expect(isSensitiveInputTarget(null)).toBe(false);
    });

    it('masks what was typed in the logged trigger event only', () => {
        const keydown = { key: 'a', keyCode: 65, shiftKey: false, [SENSITIVE_EVENT]: true };
        expect(redactTriggerEvent(keydown, { type: 'p' })).toEqual({ key: '***', keyCode: '***', shiftKey: false });
        expect(keydown.key).toBe('a');
        expect(redactTriggerEvent({ key: 'a' }, { type: 'p' })).toEqual({ key: 'a' });
        expect(redactTriggerEvent({ value: 'hunter22' }, { type: 'e', uid: 'password' })).toEqual({ value: '***' });
        expect(redactTriggerEvent({ value: 'a@b.co' }, { type: 'e', uid: 'email' })).toEqual({ value: 'a@b.co' });
    });

    describe('the Logs panel copy (redactDebugLogValue)', () => {
        const target = { workflowId: 'logs-panel-workflow', component: null };

        it('masks tokens and the page secrets inside errors, their causes and class instances', () => {
            class Session {
                constructor() {
                    this.user = 'a@b.co';
                    this.refresh_token = 'refresh-1';
                }
            }
            const cause = new Error('Wrong password hunter22');
            cause.session = new Session();
            const error = new Error('Request failed with 123456');
            error.cause = cause;
            error.data = { access_token: 'access-1', echo: 'sent hunter22', user: 'a@b.co', count: 3 };

            const copy = redactDebugLogValue(error, target);

            expect(copy).toMatchObject({
                name: 'Error',
                message: 'Request failed with ***',
                data: { access_token: '***', echo: 'sent ***', user: 'a@b.co', count: 3 },
                cause: {
                    name: 'Error',
                    message: 'Wrong password ***',
                    session: { user: 'a@b.co', refresh_token: '***' },
                },
            });
            expect(JSON.stringify(copy)).not.toMatch(/hunter22|123456|access-1|refresh-1/);
            // The original error is untouched.
            expect(error.data.access_token).toBe('access-1');
            expect(cause.message).toBe('Wrong password hunter22');
        });

        it("masks the run's secret values after the form cleared them", () => {
            rememberRunSecretValues(target, ['typed-before-reset'], { reset: true });
            globalThis.wwLib.store.variables.values['password-value'] = '';
            expect(redactDebugLogValue({ message: 'Bad login typed-before-reset' }, target)).toEqual({
                message: 'Bad login ***',
            });
        });

        it("keeps masking the last run's values still held by the workflow variables a new run keeps", () => {
            globalThis.wwLib.store.variables.values['password-value'] = '';
            globalThis.wwLib.store.variables.values['otp-value'] = '';
            rememberRunSecretValues(target, ['stored-secret', 'gone-secret'], { reset: true });
            // The new run keeps the workflow variables: one still holds the last run's password, the other value is gone.
            const kept = { 'set-var': { value: { note: 'pwd stored-secret' } } };
            rememberRunSecretValues(target, ['new-secret'], { reset: true, kept });
            expect(debugSecretValues(target)).toEqual(['new-secret', 'stored-secret']);
            expect(redactDebugLogValue({ variables: kept }, target)).toEqual({
                variables: { 'set-var': { value: { note: 'pwd ***' } } },
            });
            // No kept variables: the new run starts from its own values.
            rememberRunSecretValues(target, [], { reset: true });
            expect(debugSecretValues(target)).toEqual([]);
        });

        it('keeps the new run values first within the cap, and every last value when the kept variables are too big', () => {
            globalThis.wwLib.store.variables.values['password-value'] = '';
            globalThis.wwLib.store.variables.values['otp-value'] = '';
            const previous = Array.from({ length: 150 }, (_, i) => `old-${i}`);
            rememberRunSecretValues(target, previous, { reset: true });
            const fresh = Array.from({ length: 150 }, (_, i) => `new-${i}`);
            rememberRunSecretValues(target, fresh, { reset: true, kept: { v: { value: previous.join(',') } } });
            const values = debugSecretValues(target);
            expect(values).toHaveLength(200);
            expect(values.slice(0, 150)).toEqual(fresh);
            expect(values.slice(150)).toEqual(previous.slice(0, 50));

            // Past the scan bounds, absence cannot be proven: the last values all stay.
            rememberRunSecretValues(target, ['big-secret'], { reset: true });
            const big = { v: { value: Array.from({ length: 100001 }, () => 0) } };
            rememberRunSecretValues(target, [], { reset: true, kept: big });
            expect(debugSecretValues(target)).toEqual(['big-secret']);
        });

        it("masks an execution's own values when another run of the workflow resets them", () => {
            globalThis.wwLib.store.variables.values['password-value'] = '';
            const first = { type: 'c' };
            const second = { type: 'c' };
            rememberRunSecretValues(target, ['first-secret'], { reset: true });
            rememberExecutionSecretValues(first, ['first-secret'], target);
            rememberRunSecretValues(target, ['second-secret'], { reset: true });
            rememberExecutionSecretValues(second, ['second-secret'], target);
            const text = 'first-secret / second-secret';
            // Each run masks its own value and the other's (both still running: they share the workflow's results).
            expect(redactDebugLogValue(text, { ...target, executionContext: first })).toBe('*** / ***');
            expect(redactDebugLogValue(text, { ...target, executionContext: second })).toBe('*** / ***');
            // Outside an execution (a Log action tested alone, a debug panel): the same, while both run.
            expect(redactDebugLogValue(text, { ...target, executionContext: {} })).toBe('*** / ***');
            endExecutionSecretValues(first);
            endExecutionSecretValues(second);
        });

        it("masks a still running run's values in an overlapping run's logs, before it writes or ends", () => {
            // The first run can write its result or evaluated config to the shared workflow results at any time
            // while it runs, and the second run (which reset the workflow's run values) can log those results.
            globalThis.wwLib.store.variables.values['password-value'] = '';
            const first = { type: 'c' };
            const second = { type: 'c' };
            rememberRunSecretValues(target, ['first-secret'], { reset: true });
            rememberExecutionSecretValues(first, ['first-secret'], target);
            rememberRunSecretValues(target, ['second-secret'], { reset: true });
            rememberExecutionSecretValues(second, ['second-secret'], target);
            expect(
                redactDebugLogValue({ results: { request: 'first-secret' } }, { ...target, executionContext: second })
            ).toEqual({ results: { request: '***' } });
            // The debug panels (and the stored log) mask it too.
            expect(debugSecretValues(target)).toEqual(expect.arrayContaining(['first-secret', 'second-secret']));
            endExecutionSecretValues(first);
            endExecutionSecretValues(second);
        });

        it("masks the values of an overlapping run that ended in a still running execution's logs", () => {
            // The shared workflow results hold the first run's writes, which the second run can log.
            globalThis.wwLib.store.variables.values['password-value'] = '';
            const first = { type: 'c' };
            const second = { type: 'c' };
            rememberRunSecretValues(target, ['first-secret'], { reset: true });
            rememberExecutionSecretValues(first, ['first-secret'], target);
            rememberRunSecretValues(target, ['second-secret'], { reset: true });
            rememberExecutionSecretValues(second, ['second-secret'], target);
            // The first run ends: its values are merged back into the workflow's list, then it stops running.
            rememberRunSecretValues(target, ['first-secret']);
            endExecutionSecretValues(first);
            expect(
                redactDebugLogValue({ results: { request: 'first-secret' } }, { ...target, executionContext: second })
            ).toEqual({ results: { request: '***' } });
            endExecutionSecretValues(second);
        });

        it('stops counting an ended run, and keeps runs of other workflows and results holders apart', () => {
            globalThis.wwLib.store.variables.values['password-value'] = '';
            const component = { workflowsResults: {} };
            const other = { workflowId: 'other-workflow', component: null };
            const inComponent = { workflowId: target.workflowId, component };
            const running = { type: 'c' };
            rememberRunSecretValues(target, [], { reset: true });
            rememberExecutionSecretValues(running, ['running-secret'], target);
            expect(debugSecretValues(target)).toContain('running-secret');
            expect(debugSecretValues(other)).not.toContain('running-secret');
            expect(debugSecretValues(inComponent)).not.toContain('running-secret');
            endExecutionSecretValues(running);
            // Ended without being merged back (a later run reset the workflow's values): no longer masked here.
            expect(debugSecretValues(target)).not.toContain('running-secret');
            // An execution remembered without a target only masks its own entries.
            const alone = { type: 'c' };
            rememberExecutionSecretValues(alone, ['alone-secret']);
            expect(debugSecretValues(target)).not.toContain('alone-secret');
            expect(redactDebugLogValue('alone-secret', { ...target, executionContext: alone })).toBe('***');
            endExecutionSecretValues(alone);
        });

        it('keeps the app’s results and an isolated canvas test’s results store apart, run values and running executions', () => {
            globalThis.wwLib.store.variables.values['password-value'] = '';
            const testStore = { workflowResultsById: {} };
            const inTest = { workflowId: target.workflowId, component: null, results: testStore };
            // A live run saw a password; a canvas test of the same workflow starts with an empty form.
            rememberRunSecretValues(target, ['live-secret'], { reset: true });
            rememberRunSecretValues(inTest, [], { reset: true });
            expect(debugSecretValues(target)).toContain('live-secret');
            expect(debugSecretValues(inTest)).not.toContain('live-secret');
            // And the reverse: a new live run doesn't reset the test's values.
            rememberRunSecretValues(inTest, ['test-secret'], { reset: true });
            rememberRunSecretValues(target, [], { reset: true });
            expect(debugSecretValues(inTest)).toContain('test-secret');
            expect(debugSecretValues(target)).not.toContain('test-secret');
            // A test still running masks its values in its own store only, and passes them to the workflows it calls.
            const running = { type: 'a' };
            rememberExecutionSecretValues(running, ['running-test-secret'], inTest);
            expect(debugSecretValues(inTest)).toContain('running-test-secret');
            expect(debugSecretValues(target)).not.toContain('running-test-secret');
            const child = passSecretValuesToChild({}, null, inTest);
            expect(inheritedSecretValues(child)).toEqual(
                expect.arrayContaining(['test-secret', 'running-test-secret'])
            );
            endExecutionSecretValues(running);
            expect(debugSecretValues(inTest)).not.toContain('running-test-secret');
        });

        it('passes what a calling workflow masks to the workflows it calls, down the call chain', () => {
            globalThis.wwLib.store.variables.values['password-value'] = '';
            globalThis.wwLib.store.variables.values['otp-value'] = '';
            const parentTarget = { workflowId: 'parent-workflow', component: null };
            const parent = { type: 'a' };
            rememberRunSecretValues(parentTarget, ['last-run-secret'], { reset: true });
            rememberExecutionSecretValues(parent, ['parent-secret'], parentTarget);
            const overlapping = { type: 'a' };
            rememberExecutionSecretValues(overlapping, ['overlapping-secret'], parentTarget);

            const child = { parentExecutionId: 'parent-execution' };
            expect(passSecretValuesToChild(child, parent, parentTarget)).toBe(child);
            expect([...inheritedSecretValues(child)].sort()).toEqual(
                ['last-run-secret', 'overlapping-secret', 'parent-secret'].sort()
            );
            // Kept next to the context object, never in it: actions and plugins read that object.
            expect(Object.keys(child)).toEqual(['parentExecutionId']);
            expect(Object.getOwnPropertySymbols(child)).toEqual([]);
            // A spread copy is a new object: executeWorkflow reads the values before copying the context.
            expect(inheritedSecretValues({ ...child })).toEqual([]);

            // The child's own execution values include what it inherited, so a grandchild gets them too.
            const childTarget = { workflowId: 'child-workflow', component: null };
            rememberExecutionSecretValues(child, inheritedSecretValues(child), childTarget);
            const grandchild = passSecretValuesToChild({}, child, childTarget);
            expect(inheritedSecretValues(grandchild)).toContain('parent-secret');

            // A dropzone workflow builds its own execution context from the call options.
            const options = passSecretValuesToChild({ parentExecutionId: 'parent-execution' }, parent, parentTarget);
            const started = copyInheritedSecretValues({ type: 'c', uid: 'dropzone' }, options);
            expect(inheritedSecretValues(started)).toContain('parent-secret');

            // Nothing to pass, or nothing to pass it to: no entry, no throw.
            expect(inheritedSecretValues(passSecretValuesToChild({}, null, { workflowId: 'unknown' }))).toEqual([]);
            expect(passSecretValuesToChild(null, parent, parentTarget)).toBe(null);
            expect(inheritedSecretValues(undefined)).toEqual([]);
            expect(copyInheritedSecretValues(null, options)).toBe(null);

            for (const execution of [parent, overlapping, child]) endExecutionSecretValues(execution);
        });

        it('keeps strings, empty values and cycles readable', () => {
            expect(redactDebugLogValue('Signed in as a@b.co with hunter22', target)).toBe(
                'Signed in as a@b.co with ***'
            );
            expect(redactDebugLogValue(null, target)).toBe(null);
            expect(redactDebugLogValue(undefined, target)).toBe(undefined);
            const looped = { name: 'loop', password: '' };
            looped.self = looped;
            const copy = redactDebugLogValue(looped, target);
            expect(copy.password).toBe('');
            expect(copy.self).toBe(copy);
        });
    });
});
