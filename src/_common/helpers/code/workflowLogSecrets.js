// Editor only: what the page knows is secret, so workflow logs mask it (WW-6128). The workflow itself always
// gets the real values; only the copies sent to the logs and shown in the debug panels are masked.
import { shallowReactive, toRaw } from 'vue';
import { REDACTED_VALUE, getActionRedactions, redactDeep } from './workflowDiagnostics/logRedaction.ts';

// Marks a trigger event whose key was typed in a password or one-time-code field. A symbol property: formulas
// and JSON never see it, and spreading the event keeps it.
export const SENSITIVE_EVENT = Symbol.for('ww-sensitive-log-event');

const SENSITIVE_AUTOCOMPLETE = /\b(current-password|new-password|one-time-code)\b/i;
const SENSITIVE_INPUT_SELECTOR =
    'input[type="password"], input[autocomplete~="current-password"], input[autocomplete~="new-password"], input[autocomplete~="one-time-code"]';
// Trigger event fields that carry what was typed.
const TYPED_EVENT_FIELDS = ['value', 'character', 'key', 'keyCode', 'code'];
const MAX_SCANNED_VARIABLES = 5000;

function readContent(uid) {
    try {
        return wwLib.store.websiteData.wwObjects?.[uid]?.content?.default || null;
    } catch {
        return null;
    }
}

/**
 * Inputs whose value is secret: a password input (ww-input-basic, ww-input-advanced-placeholder, ww-input-mask
 * with type "password"), an OTP input (ww-input-otp: format + maskInput) or a verification code (nbrOfCode).
 */
export function isSensitiveElement(uid) {
    const content = readContent(uid);
    if (!content || typeof content !== 'object') return false;
    if (content.type === 'password') return true;
    if (Object.hasOwn(content, 'maskInput') && Object.hasOwn(content, 'format')) return true;
    return Object.hasOwn(content, 'nbrOfCode');
}

export function isSensitiveInputTarget(target) {
    try {
        if (!target || target.tagName !== 'INPUT') return false;
        if (String(target.type).toLowerCase() === 'password') return true;
        if (SENSITIVE_AUTOCOMPLETE.test(target.getAttribute?.('autocomplete') || '')) return true;
        const uid = target.closest?.('[data-ww-uid]')?.getAttribute('data-ww-uid');
        return !!uid && isSensitiveElement(uid);
    } catch {
        return false;
    }
}

function addValue(values, value) {
    if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
    if (typeof value === 'string' && value) values.add(value);
}

/** Current non-empty values of the page's password and one-time-code inputs, to mask wherever they appear. */
export function collectSensitiveInputValues() {
    const values = new Set();
    try {
        const variables = wwLib.store.variables;
        let scanned = 0;
        for (const id in variables.components) {
            if (scanned++ >= MAX_SCANNED_VARIABLES) break;
            const variable = variables.components[id];
            if (variable?.name !== 'value' || !isSensitiveElement(variable.componentUid)) continue;
            addValue(values, variables.values[id]);
        }
    } catch {
        // best effort
    }
    try {
        for (const input of wwLib.getFrontDocument().querySelectorAll(SENSITIVE_INPUT_SELECTOR))
            addValue(values, input.value);
    } catch {
        // best effort
    }
    return [...values];
}

// The secret values seen by each run, for the debug panels: a form can clear its inputs when the run ends, while
// the results the panels show and copy still hold what was typed. Kept per results holder and per workflow, never in
// the results: formulas and actions keep reading the real values. A new run of the workflow replaces them, as it
// resets the results. The holder is the store the run writes its results to: the app's workflow results, the
// component that holds an internal workflow's results, or the results of a workflow tested in the isolated canvas
// (kept apart from the live run's, so a test never resets what masks a live run's results, nor the reverse).
const APP_RESULTS = Object.freeze({});
const MAX_RUN_SECRET_VALUES = 200;
const runSecretsByHolder = shallowReactive(new WeakMap());

/**
 * @typedef {{ workflowId: string, component?: object | null, results?: object | null }} SecretTarget
 * `component`: the component holding an internal workflow's results. `results`: the results store of a non-internal
 * workflow when it isn't the app's (a workflow tested in the isolated canvas). Neither: the app's workflow results.
 */
function resultsHolder(target) {
    const component = target?.component;
    if (component && typeof component === 'object') {
        // The executor and the panels share the component's results object, maybe through different wrappers.
        const results = component.workflowsResults;
        return toRaw(results && typeof results === 'object' ? results : component);
    }
    const store = target?.results;
    if (store && typeof store === 'object') return toRaw(store);
    return APP_RESULTS;
}

function runSecrets(target, create) {
    const holder = resultsHolder(target);
    let byWorkflow = runSecretsByHolder.get(holder);
    if (!byWorkflow && create) {
        byWorkflow = shallowReactive(new Map());
        runSecretsByHolder.set(holder, byWorkflow);
    }
    return byWorkflow;
}

// What a new run keeps of the last run's results (its workflow variables) can still hold the secret values that run
// saw: those values stay masked. Looked for in the kept results only, within bounds; past them, every value is kept.
const MAX_KEPT_NODES = 100000;
const MAX_KEPT_DEPTH = 100;

function valuesStillIn(values, kept) {
    if (!values.length || kept == null) return [];
    const missing = new Set(values);
    const seen = new WeakSet();
    let nodes = 0;
    let complete = true;
    const check = text => {
        for (const value of missing) if (text.includes(value)) missing.delete(value);
    };
    const visit = (node, depth) => {
        if (!missing.size || !complete) return;
        if (++nodes > MAX_KEPT_NODES || depth > MAX_KEPT_DEPTH) {
            complete = false;
            return;
        }
        if (typeof node === 'string') return check(node);
        if (typeof node === 'number' || typeof node === 'bigint') return check(String(node));
        if (!node || typeof node !== 'object') return;
        const raw = toRaw(node);
        if (seen.has(raw)) return;
        seen.add(raw);
        for (const key of Object.keys(raw)) {
            check(key);
            visit(raw[key], depth + 1);
        }
    };
    try {
        visit(kept, 0);
    } catch {
        complete = false;
    }
    return complete ? values.filter(value => !missing.has(value)) : values;
}

/**
 * Remembers the secret values of a workflow run for its debug panels. `reset` starts a new run (its results were
 * just reset); otherwise the values are added to the run's. On a reset, `kept` is what the new run keeps of the last
 * run's results (its workflow variables): the last run's values still found there stay, after the new run's own.
 * @param {SecretTarget} target
 * @param {string[]} values
 * @param {{ reset?: boolean, kept?: unknown }} [options]
 */
export function rememberRunSecretValues(target, values, { reset = false, kept } = {}) {
    const workflowId = target?.workflowId;
    if (!workflowId) return;
    try {
        const byWorkflow = runSecrets(target, true);
        const previous = byWorkflow.get(workflowId) || [];
        const merged = new Set(reset ? [] : previous);
        const add = list => {
            for (const value of list || []) {
                if (merged.size >= MAX_RUN_SECRET_VALUES) break;
                if (typeof value === 'string' && value) merged.add(value);
            }
        };
        add(values);
        if (reset)
            add(
                valuesStillIn(
                    previous.filter(value => !merged.has(value)),
                    kept
                )
            );
        byWorkflow.set(workflowId, Object.freeze([...merged]));
    } catch {
        // best effort
    }
}

// The secret values seen by each execution, for what it writes to the Logs panel (its error and its Log actions).
// Several executions of the same workflow can overlap (a trigger fires again while the first run waits on a request),
// and each new run resets the workflow's values above: an execution's entries must only depend on what it saw itself.
// Keyed by the execution's own executionContext object (executeWorkflow gives each run a fresh copy).
const executionSecrets = new WeakMap();

// The executions still running, per results holder and workflow, with the values each one saw. Overlapping runs
// share the workflow's results: a run still in progress can already have written its result or evaluated config
// there, and every other reader (another run's Logs panel entries, the debug panels) must mask its values until it
// ends. When it ends, its values are merged back into the workflow's run values above, which stay until the next run
// resets the results. Kept as replaced (never mutated) maps, so the debug panels recompute when a run starts or ends.
const MAX_ACTIVE_EXECUTIONS = 50;
const activeExecutionsByHolder = shallowReactive(new WeakMap());
const executionTargets = new WeakMap();

function activeExecutions(holder, create) {
    let byWorkflow = activeExecutionsByHolder.get(holder);
    if (!byWorkflow && create) {
        byWorkflow = shallowReactive(new Map());
        activeExecutionsByHolder.set(holder, byWorkflow);
    }
    return byWorkflow;
}

function activeExecutionSecretValues(target) {
    const workflowId = target?.workflowId;
    if (!workflowId) return [];
    const running = activeExecutions(resultsHolder(target), false)?.get(workflowId);
    if (!running) return [];
    const values = [];
    for (const executionValues of running.values()) values.push(...executionValues);
    return values;
}

/**
 * Remembers the secret values an execution saw when it started, for its Logs panel entries. With its target, the
 * execution is also running for the workflow's other readers until endExecutionSecretValues().
 * @param {object} executionContext the execution's own context object
 * @param {string[]} values
 * @param {SecretTarget} [target]
 */
export function rememberExecutionSecretValues(executionContext, values, target) {
    if (!executionContext || typeof executionContext !== 'object') return;
    try {
        const kept = new Set();
        for (const value of values || []) {
            if (kept.size >= MAX_RUN_SECRET_VALUES) break;
            if (typeof value === 'string' && value) kept.add(value);
        }
        const execution = toRaw(executionContext);
        const frozen = Object.freeze([...kept]);
        executionSecrets.set(execution, frozen);
        if (!target?.workflowId) return;
        const holder = resultsHolder(target);
        const byWorkflow = activeExecutions(holder, true);
        const running = new Map(byWorkflow.get(target.workflowId));
        running.delete(execution);
        running.set(execution, frozen);
        // A run that never ended (an unexpected throw) must not grow the list forever: drop the oldest.
        while (running.size > MAX_ACTIVE_EXECUTIONS) running.delete(running.keys().next().value);
        byWorkflow.set(target.workflowId, running);
        executionTargets.set(execution, { holder, workflowId: target.workflowId });
    } catch {
        // best effort
    }
}

/**
 * The execution ended: its values stop counting as running (call it after they were merged into the workflow's run
 * values, when its logs were saved).
 * @param {object} executionContext the execution's own context object
 */
export function endExecutionSecretValues(executionContext) {
    if (!executionContext || typeof executionContext !== 'object') return;
    try {
        const execution = toRaw(executionContext);
        const target = executionTargets.get(execution);
        if (!target) return;
        executionTargets.delete(execution);
        const byWorkflow = activeExecutions(target.holder, false);
        const running = byWorkflow?.get(target.workflowId);
        if (!running?.has(execution)) return;
        const rest = new Map(running);
        rest.delete(execution);
        if (rest.size) byWorkflow.set(target.workflowId, rest);
        else byWorkflow.delete(target.workflowId);
    } catch {
        // best effort
    }
}

function executionSecretValues(executionContext) {
    if (!executionContext || typeof executionContext !== 'object') return null;
    return executionSecrets.get(toRaw(executionContext)) || null;
}

// A workflow called by another one (Execute workflow, a component's inner workflow, a dropzone workflow) gets its
// parameters from the caller: they can hold a password the caller saw before a form cleared it. The called run masks
// what its caller masked when it called it, and passes it on to the workflows it calls in turn. Kept per child
// execution context object, never in it: actions and plugins read that object.
const inheritedSecretsByChild = new WeakMap();

/**
 * Gives a child execution the secret values its caller masks: what the calling execution saw (with what its own
 * caller passed it), and what the calling workflow's other readers mask (its last run's values, its runs still in
 * progress). The child's live parameters are not changed.
 * @param {object} childExecutionContext the context object the child execution starts from
 * @param {object | null | undefined} parentExecutionContext the calling execution's own context object
 * @param {SecretTarget} parentTarget the calling workflow
 * @returns {object} childExecutionContext
 */
export function passSecretValuesToChild(childExecutionContext, parentExecutionContext, parentTarget) {
    if (!childExecutionContext || typeof childExecutionContext !== 'object') return childExecutionContext;
    try {
        const values = new Set();
        const add = list => {
            for (const value of list || []) {
                if (values.size >= MAX_RUN_SECRET_VALUES) break;
                if (typeof value === 'string' && value) values.add(value);
            }
        };
        add(executionSecretValues(parentExecutionContext));
        if (parentTarget?.workflowId) {
            add(runSecrets(parentTarget, false)?.get(parentTarget.workflowId));
            add(activeExecutionSecretValues(parentTarget));
        }
        if (values.size) inheritedSecretsByChild.set(toRaw(childExecutionContext), Object.freeze([...values]));
    } catch {
        // best effort
    }
    return childExecutionContext;
}

/**
 * The secret values a calling workflow passed to this execution context (see passSecretValuesToChild).
 * @param {object | null | undefined} executionContext
 * @returns {readonly string[]}
 */
export function inheritedSecretValues(executionContext) {
    if (!executionContext || typeof executionContext !== 'object') return [];
    try {
        return inheritedSecretsByChild.get(toRaw(executionContext)) || [];
    } catch {
        return [];
    }
}

/**
 * Carries what a caller passed from one context object to the one the child execution really starts from (a
 * component builds its own execution context from the options of a dropzone workflow call).
 * @param {object} to
 * @param {object | null | undefined} from
 * @returns {object} to
 */
export function copyInheritedSecretValues(to, from) {
    const values = inheritedSecretValues(from);
    if (values.length && to && typeof to === 'object') {
        try {
            inheritedSecretsByChild.set(toRaw(to), values);
        } catch {
            // best effort
        }
    }
    return to;
}

/**
 * What the debug panels of a workflow mask: the secret values of its last run (seen when it started and ended,
 * even if a form cleared them since), those of its runs still in progress (they can already have written to the
 * shared results) and the page's current ones.
 * @param {SecretTarget} target
 */
export function debugSecretValues(target) {
    const workflowId = target?.workflowId;
    const fromRun = (workflowId && runSecrets(target, false)?.get(workflowId)) || [];
    return [...new Set([...fromRun, ...activeExecutionSecretValues(target), ...collectSensitiveInputValues()])];
}

// Plain copy of what the Logs panel keeps, so the masking reaches inside errors and class instances (the shared
// redactDeep() leaves those as they are). An error keeps its name and own properties, non-enumerable ones too
// (message, stack); another object its own enumerable properties, which is what the panel shows of it.
const DEBUG_LOG_LIMITS = Object.freeze({ maxDepth: 100, maxNodes: 1000000 });

function isErrorLike(value) {
    // Cross-realm: an error thrown in the front's frame is not an instance of this frame's Error.
    return Object.prototype.toString.call(value) === '[object Error]' || value instanceof Error;
}

function keepsItsType(value) {
    return value instanceof Date || (typeof value.arrayBuffer === 'function' && typeof value.size === 'number');
}

function toPlainLogValue(value, seen, budget, depth) {
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    if (depth > DEBUG_LOG_LIMITS.maxDepth || --budget.remaining < 0) return undefined;
    if (Array.isArray(value)) {
        const copy = [];
        seen.set(value, copy);
        for (let index = 0; index < value.length; index += 1)
            copy.push(toPlainLogValue(value[index], seen, budget, depth + 1));
        return copy;
    }
    if (keepsItsType(value)) return value;
    const keys = isErrorLike(value) ? [...new Set(['name', ...Object.getOwnPropertyNames(value)])] : Object.keys(value);
    const copy = {};
    seen.set(value, copy);
    for (const key of keys) {
        let child;
        try {
            child = value[key];
        } catch {
            continue;
        }
        if (typeof child === 'function') continue;
        copy[key] = toPlainLogValue(child, seen, budget, depth + 1);
    }
    return copy;
}

/**
 * The copy of a workflow's error or Log action data kept by the editor's Logs panel (debugger store): passwords,
 * tokens and the run's secret values become "***" (WW-6128), as in the stored log and the other debug panels. The
 * error that formulas and the error branch read, and the Log action's own values, are not changed.
 * Inside a workflow execution, the secret values are that execution's own (seen when it started), whatever other runs
 * of the same workflow do meanwhile, plus what the other debug panels mask: the values of the workflow's runs, ended
 * or still in progress (an overlapping run's values reach this one through the shared workflow results), and the
 * page's current ones. Outside one (a Log action tested on its own), only the latter.
 * @param {unknown} value
 * @param {SecretTarget & { executionContext?: object | null }} target
 */
export function redactDebugLogValue(value, target) {
    if (value == null) return value;
    try {
        const fromExecution = executionSecretValues(target?.executionContext);
        const secretValues = fromExecution
            ? [...new Set([...fromExecution, ...debugSecretValues(target)])]
            : debugSecretValues(target);
        const plain = toPlainLogValue(value, new WeakMap(), { remaining: DEBUG_LOG_LIMITS.maxNodes }, 0);
        return redactDeep(plain, { secretValues }, DEBUG_LOG_LIMITS);
    } catch {
        // Never show unmasked details: keep only that something was logged.
        return REDACTED_VALUE;
    }
}

/**
 * The copy of a workflow's results that the canvas sends to the editor's workflow panel after a test or a run
 * (isolated canvas): masked like the stored log (WW-6128). The editor window can't mask by value: the run's secret
 * values and the page's inputs stay in the canvas. The workflow's own results are not changed.
 * @param {unknown} results the workflow's results, keyed by action id
 * @param {{ actions?: object } | null | undefined} workflow
 * @param {SecretTarget} target
 * @param {{ secretValues?: string[], maxNodes?: number }} [options] secret values already known to mask (those a run's
 * stored log masks), and how many objects to copy: past it, values are left out
 */
export function redactWorkflowTestResults(results, workflow, target, options = {}) {
    if (results == null) return results;
    try {
        const maxNodes = Math.min(options.maxNodes ?? DEBUG_LOG_LIMITS.maxNodes, DEBUG_LOG_LIMITS.maxNodes);
        const plain = toPlainLogValue(results, new WeakMap(), { remaining: maxNodes }, 0);
        const secretValues = [...new Set([...(options.secretValues || []), ...debugSecretValues(target)])];
        return redactDeep(plain, { secretValues, actions: getActionRedactions(workflow?.actions) }, DEBUG_LOG_LIMITS);
    } catch {
        // Never send unmasked results: the panel then shows none.
        return {};
    }
}

/** The trigger event as it goes to the logs: what was typed in a secret field becomes "***". */
export function redactTriggerEvent(event, executionContext) {
    if (!event || typeof event !== 'object') return event;
    const sensitive =
        !!event[SENSITIVE_EVENT] ||
        (executionContext?.type === 'e' && !!executionContext.uid && isSensitiveElement(executionContext.uid));
    if (!sensitive) return event;
    const copy = { ...event };
    delete copy[SENSITIVE_EVENT];
    for (const field of TYPED_EVENT_FIELDS) {
        if (copy[field] !== undefined && copy[field] !== null && copy[field] !== '') copy[field] = REDACTED_VALUE;
    }
    return copy;
}
