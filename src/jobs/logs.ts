import { Console } from 'node:console';
import { Writable } from 'node:stream';
import {
    createRedactor,
    redactDeep,
    REDACT_DEEP_LIMITS,
    type Redactor,
    type RedactionOptions,
} from '../services/workflowDiagnostics/logRedaction.ts';
import { diagnostic, diagnosticText, LOG_LIMIT, RESULT_LIMIT } from './validation.ts';
import type { Diagnostic } from './types.ts';

/**
 * Values copied at most to be masked: the copy of a task holding tens of MB stays small. `redactDeep` gets the same
 * node bound, so it never leaves out a value the copy kept (it visits at most the copy's values). A stored result
 * holds at most 1 MB, a log 100 kB.
 */
const MASKED_COPY_NODES = REDACT_DEEP_LIMITS.maxNodes * 2;
const MASK_LIMITS = { maxDepth: REDACT_DEEP_LIMITS.maxDepth, maxNodes: MASKED_COPY_NODES };

/**
 * Whether `redactDeep` would leave values out of this JSON value (QA of WW-7350, F-1): an object deeper than
 * `maxDepth`, or more values than `maxNodes`. It counts every value, so it can only say yes too early, never miss
 * a cut. Iterative: a deep value can't overflow the stack.
 */
function masksWouldCut(value: unknown, { maxDepth, maxNodes }: typeof MASK_LIMITS): boolean {
    const stack: Array<[unknown, number]> = [[value, 0]];
    let nodes = 0;
    while (stack.length) {
        const [current, depth] = stack.pop()!;
        if (++nodes > maxNodes) return true;
        if (!current || typeof current !== 'object') continue;
        if (depth > maxDepth) return true;
        for (const child of Object.values(current)) stack.push([child, depth + 1]);
    }
    return false;
}

/**
 * Masked copy of a value kept with an attempt (WW-7350): secure env values, passwords, tokens and secret headers
 * become `***`, as in the workflow logs (WW-6128). The value is first turned into JSON, so that an Error's message
 * is masked too, then masked. Values past the copy's or the masking's bounds are left out, never kept unmasked, and
 * `cut` says so (the stored diagnostic is then marked truncated). The value itself is never changed.
 */
function maskedJson(value: unknown, redaction: RedactionOptions): { value?: unknown; cut: boolean } {
    if (value === undefined) return { cut: false };
    try {
        const { text, cut } = diagnosticText(value, MASKED_COPY_NODES);
        if (text === undefined) return { cut };
        const copy: unknown = JSON.parse(text);
        return {
            // The bounds are typed from REDACT_DEEP_LIMITS' literal values; any number works.
            value: redactDeep(copy, redaction, MASK_LIMITS as Parameters<typeof redactDeep>[2]),
            cut: cut || masksWouldCut(copy, MASK_LIMITS),
        };
    } catch {
        return { cut: false };
    }
}

export function maskedDiagnostic(value: unknown, redaction: RedactionOptions, limit = RESULT_LIMIT): Diagnostic {
    if (value === undefined) return diagnostic(value, limit);
    const masked = maskedJson(value, redaction);
    if (!Object.hasOwn(masked, 'value')) return { unavailable: true, truncated: false };
    const result = diagnostic(masked.value, limit);
    result.truncated ||= masked.cut;
    return result;
}

/** Masks the console output; when the capture stopped mid-stream, a secret cut at the end is dropped, not kept in part. */
function maskConsole(text: string, redactor: Redactor, cut: boolean): string {
    if (!cut || !redactor.longestSecret) return redactor.redactString(text);
    const limit = text.length - redactor.longestSecret - 1;
    return limit > 0 ? redactor.redactPrefix(text, limit).text : '';
}

/** Each attempt keeps its own bounded console output alongside workflow diagnostics. */
export function captureAttemptLogs() {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let truncated = false;
    const output = new Writable({
        write(chunk: Buffer, _encoding, done) {
            const remaining = LOG_LIMIT - bytes;
            truncated ||= chunk.byteLength > remaining;
            if (remaining > 0) {
                const value = Buffer.from(chunk.subarray(0, remaining));
                chunks.push(value);
                bytes += value.byteLength;
            }

            done();
        },
    });

    return {
        console: new Console({ stdout: output, stderr: output }),
        /** `redaction`: what to mask (the workflow's rules, from `getWorkflowLogRedaction`). Action ids are the top-level keys of `workflow`. */
        read(workflow: unknown, redaction: RedactionOptions = {}) {
            const text = Buffer.concat(chunks).toString('utf8');
            const masked = maskedJson(workflow, redaction);
            const value = diagnostic(
                {
                    workflow: masked.value,
                    console: maskConsole(text, createRedactor(redaction), truncated),
                },
                LOG_LIMIT
            );
            value.truncated ||= truncated || masked.cut;

            return value;
        },
        close() {
            output.end();
        },
    };
}
