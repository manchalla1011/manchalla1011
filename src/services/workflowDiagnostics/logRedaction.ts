// Synchronized from services/weweb-editor/src/_common/helpers/code/workflowDiagnostics/logRedaction.ts.
// Regenerate: node services/weweb-editor/scripts/sync-workflow-diagnostics.mjs
// Masks passwords, tokens and secrets in workflow logs (WW-6128). Only the copies sent to logs and debug
// panels are masked: live workflow results keep their real values. Keys stay, values become REDACTED_VALUE;
// null, undefined, empty strings and booleans are kept so "not set" stays visible.

export const REDACTED_VALUE = '***';

// Rule 1: sensitive key names, case-insensitive, at any depth.
const SENSITIVE_KEYS = new Set(
    [
        'password',
        'currentPassword',
        'oldPassword',
        'newPassword',
        'token',
        'accessToken',
        'access_token',
        'refreshToken',
        'refresh_token',
        'idToken',
        'id_token',
        'provider_token',
        'provider_refresh_token',
        'authToken',
        'tokenHash',
        'token_hash',
        'otp',
        'verificationCode',
        'nonce',
        'signature',
        'secret',
        'clientSecret',
        'client_secret',
        'apiKey',
        'api_key',
        'Authorization',
        'Proxy-Authorization',
        'Cookie',
        'Set-Cookie',
        'X-API-Key',
        // Signed upload form fields (S3 presigned POST, GCS signed policy), also masked as URL parameters (rule 4).
        'X-Amz-Signature',
        'X-Amz-Security-Token',
        'X-Goog-Signature',
    ].map(key => key.toLowerCase())
);

// Rule 2: header containers and the header names masked inside them.
const HEADER_CONTAINER_KEYS = new Set(['headers', 'webhook_headers']);
const SENSITIVE_HEADER_NAME = /auth|token|key|secret|cookie|session|signature/i;

// Rule 4: query parameters of signed URLs, magic links and presigned uploads.
const SENSITIVE_URL_PARAMETERS = [
    'token',
    'access_token',
    'api_key',
    'apikey',
    'key',
    'signature',
    'sig',
    'X-Amz-Signature',
    'X-Amz-Credential',
    'X-Amz-Security-Token',
    'X-Goog-Signature',
];
const SENSITIVE_URL_PARAMETER = new RegExp(
    `([?&#;](?:${SENSITIVE_URL_PARAMETERS.map(name => name.replace(/[-]/g, '\\-')).join('|')})=)[^&#\\s"'<>]+`,
    'gi'
);

// `code` is a one-time code only in authentication and verification actions (it is an error code elsewhere).
const AUTH_ACTION_TYPE = /auth|otp|verif/i;
// Actions whose whole result is a bare secret, with no key name to match.
const BARE_SECRET_RESULT_ACTIONS = new Set(['auth0/get-token-silently']);

export type ActionRedaction = { code?: boolean; result?: boolean };

export type RedactionOptions = {
    // Exact values to mask in strings (secure env values, password input values): see findSecretRanges for where.
    secretValues?: readonly string[];
    // Per action id (top-level key of the logs): extra rules from the action's type.
    actions?: Readonly<Record<string, ActionRedaction>>;
    // Rules of the single action whose config or result is redacted (display of one action).
    scope?: ActionRedaction;
};

export type Redactor = {
    // The parent object's key (or null at the root) and the key being read, for one entry.
    isSensitiveEntry: (parentKey: string | number | null, key: string, scope: ActionRedaction | null) => boolean;
    // Masks secrets inside a string.
    redactString: (value: string) => string;
    // A number or bigint whose digits contain a secret becomes a masked string; otherwise it is returned as it is.
    redactNumber: <T extends number | bigint>(value: T) => T | string;
    // Masks secrets in a prefix of at least `limit` characters when the string is longer (`cut`); the rest is dropped.
    redactPrefix: (value: string, limit: number) => { text: string; cut: boolean };
    secretValues: readonly string[];
    actions: Readonly<Record<string, ActionRedaction>>;
    longestSecret: number;
};

export function isSensitiveKey(key: string): boolean {
    return SENSITIVE_KEYS.has(key.toLowerCase());
}

export function isHeaderContainer(key: string | number | null): boolean {
    return typeof key === 'string' && HEADER_CONTAINER_KEYS.has(key.toLowerCase());
}

// Rule 3: a {key, value} pair (legacy REST, GraphQL, SOAP, Xano, Supabase edge function headers). The broad
// header-name pattern applies only inside a header container: elsewhere {name: 'Author', value} is ordinary data.
export function isSensitivePairName(name: unknown, inHeaders = false): boolean {
    return typeof name === 'string' && (isSensitiveKey(name) || (inHeaders && SENSITIVE_HEADER_NAME.test(name)));
}

// Keeps "not set" visible: null, undefined, empty strings and booleans are never secrets.
export function isRedactableValue(value: unknown): boolean {
    return value !== null && value !== undefined && value !== '' && typeof value !== 'boolean';
}

/** Extra rules of one action, from its type. */
export function getActionRedaction(type: unknown): ActionRedaction | null {
    if (typeof type !== 'string') return null;
    const rule: ActionRedaction = {};
    if (AUTH_ACTION_TYPE.test(type)) rule.code = true;
    if (BARE_SECRET_RESULT_ACTIONS.has(type)) rule.result = true;
    return rule.code || rule.result ? rule : null;
}

/** Rules to apply per action id, from the workflow's actions ({ [id]: { type } }). */
export function getActionRedactions(actions: unknown): Record<string, ActionRedaction> {
    const rules: Record<string, ActionRedaction> = {};
    if (!actions || typeof actions !== 'object') return rules;
    for (const id in actions) {
        let type: unknown;
        try {
            type = (actions as Record<string, { type?: unknown }>)[id]?.type;
        } catch {
            continue;
        }
        const rule = getActionRedaction(type);
        if (rule) rules[id] = rule;
    }
    return rules;
}

/**
 * Keeps distinct non-empty string values, longest first. Every length is masked when a value equals the secret;
 * inside a longer text, short and common secrets follow `findSecretRanges`' rules (QA of WW-7350, F-2).
 */
export function normalizeSecretValues(values: Iterable<unknown>): string[] {
    const unique = new Set<string>();
    for (let value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
        if (typeof value !== 'string' || !value) continue;
        unique.add(value);
    }
    return [...unique].sort((a, b) => b.length - a.length);
}

// Secrets shorter than this are masked inside a text only as a whole word (QA of WW-7350, F-2): a secure value "q"
// no longer turns "quick question" into "***uick ***uestion". A value equal to the secret is always masked.
export const SHORT_SECRET_LENGTH = 8;
// Common values never masked inside a text, only when a value equals them: masking "true" or "12" wherever they
// appear would make the log unreadable ("is_active=true", "status 200").
const COMMON_VALUE = /^(?:true|false|null|yes|no|[+-]?\d{1,3})$/i;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

type SecretMatch = 'anywhere' | 'word' | 'equal';
type Secret = { value: string; match: SecretMatch };

function classifySecret(value: string): Secret {
    if (COMMON_VALUE.test(value)) return { value, match: 'equal' };
    return { value, match: value.length < SHORT_SECRET_LENGTH ? 'word' : 'anywhere' };
}

// An escape sequence ending right before a secret separates it from the text before (QA of WW-7350, F-5): a URL
// encoded character ("?x%3Dq", "Bearer%20q") or a printed JSON escape ("\nq", "\tq", "éq") ends with a letter
// or digit that is not part of the secret's word. The one-letter escapes are the five JSON.stringify writes:
// \b \f \n \r \t.
const ESCAPE_BEFORE = /(?:%[0-9A-Fa-f]{2}|\\[bfnrt]|\\u[0-9A-Fa-f]{4})$/;
const ESCAPE_LOOKBEHIND = 6;

function codePointBefore(text: string, index: number): string {
    if (index > 1 && /[\uDC00-\uDFFF]/.test(text[index - 1]) && /[\uD800-\uDBFF]/.test(text[index - 2]))
        return text.slice(index - 2, index);
    return text[index - 1];
}

function codePointAt(text: string, index: number): string {
    return String.fromCodePoint(text.codePointAt(index)!);
}

// Word characters are letters and digits of any script; everything else separates words, `_` included (unlike \b).
// A side is checked only when the secret's own edge there is a word character: a secret that starts or ends with
// punctuation or a space ("!Qa9z" in "admin!Qa9z") already stands apart on that side.
function isWordBoundary(text: string, start: number, stop: number): boolean {
    if (
        start > 0 &&
        WORD_CHARACTER.test(codePointAt(text, start)) &&
        WORD_CHARACTER.test(codePointBefore(text, start))
    ) {
        if (!ESCAPE_BEFORE.test(text.slice(Math.max(0, start - ESCAPE_LOOKBEHIND), start))) return false;
    }
    if (
        stop < text.length &&
        WORD_CHARACTER.test(codePointBefore(text, stop)) &&
        WORD_CHARACTER.test(codePointAt(text, stop))
    )
        return false;
    return true;
}

// Both masking rules work on the original text: known secret values (rule 5) and the values of sensitive URL
// parameters (rule 4) are found first, then masked together. Replacing one before looking for the other would let a
// secret rewrite a parameter name ("?X-Amz-Signature=…" with the secret "Amz-Signa") so that its value stays readable.

// Spans [start, stop) of every occurrence of a secret starting before `end`, overlapping occurrences included. A text
// equal to a secret is masked whole. Otherwise a long secret is masked wherever it appears, a short one only as a
// whole word, a common one never. The end of `text` counts as a word boundary: a cut text masks more, never less.
function findSecretRanges(text: string, secrets: readonly Secret[], end: number): [number, number][] {
    const ranges: [number, number][] = [];
    for (const { value: secret, match } of secrets) {
        if (secret.length > text.length) continue;
        if (secret === text) {
            ranges.push([0, text.length]);
            continue;
        }
        if (match === 'equal') continue;
        for (let index = text.indexOf(secret); index !== -1 && index < end; index = text.indexOf(secret, index + 1)) {
            if (match === 'word' && !isWordBoundary(text, index, index + secret.length)) continue;
            ranges.push([index, index + secret.length]);
        }
    }
    return ranges;
}

// Spans of the values of sensitive URL parameters starting before `end` (the parameter name and `=` stay readable).
function findUrlParameterRanges(text: string, end: number): [number, number][] {
    const ranges: [number, number][] = [];
    if (!text.includes('=')) return ranges;
    // matchAll() works on a copy of the global expression, so its lastIndex is never shared between calls.
    for (const match of text.matchAll(SENSITIVE_URL_PARAMETER)) {
        const index = match.index ?? 0;
        const start = index + match[1].length;
        if (start >= end) break;
        ranges.push([start, index + match[0].length]);
    }
    return ranges;
}

// Masks every character covered by a range: each run of overlapping ranges becomes one REDACTED_VALUE ("abc" and
// "cde" in "abcde" give "***"), side by side ones one each. Only the text before `end` (a position in `text`) is
// returned; a run starting before `end` is masked whole.
function maskRanges(text: string, ranges: [number, number][], end = text.length): string {
    if (!ranges.length) return end < text.length ? text.slice(0, end) : text;
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    let masked = '';
    let cursor = 0;
    let [runStart, runEnd] = ranges[0];
    for (let index = 1; index < ranges.length; index += 1) {
        const [start, stop] = ranges[index];
        if (start < runEnd) {
            runEnd = Math.max(runEnd, stop);
            continue;
        }
        masked += text.slice(cursor, runStart) + REDACTED_VALUE;
        cursor = runEnd;
        [runStart, runEnd] = [start, stop];
    }
    masked += text.slice(cursor, runStart) + REDACTED_VALUE;
    return runEnd < end ? masked + text.slice(runEnd, end) : masked;
}

// Masks known secret values and sensitive URL parameter values of `text`, both found on the original text.
function maskSecrets(text: string, secrets: readonly Secret[], end = text.length): string {
    const ranges = findSecretRanges(text, secrets, end);
    for (const range of findUrlParameterRanges(text, end)) ranges.push(range);
    return maskRanges(text, ranges, end);
}

export function createRedactor(options: RedactionOptions = {}): Redactor {
    const secretValues = normalizeSecretValues(options.secretValues ?? []);
    const actions = options.actions ?? {};
    const secrets = secretValues.map(classifySecret);
    const longestSecret = secretValues.length ? secretValues[0].length : 0;
    return {
        secretValues,
        actions,
        longestSecret,
        isSensitiveEntry(parentKey, key, scope) {
            if (isSensitiveKey(key)) return true;
            if (isHeaderContainer(parentKey) && SENSITIVE_HEADER_NAME.test(key)) return true;
            return !!scope?.code && key.toLowerCase() === 'code';
        },
        redactString(value) {
            return maskSecrets(value, secrets);
        },
        redactNumber(value) {
            if (!secretValues.length) return value;
            const text = String(value);
            const ranges = findSecretRanges(text, secrets, text.length);
            return ranges.length ? maskRanges(text, ranges) : value;
        },
        redactPrefix(value, limit) {
            // Keep enough room to see a whole secret that starts inside the kept prefix.
            const window = limit + longestSecret;
            if (value.length <= window) return { text: maskSecrets(value, secrets), cut: false };
            // A secret crossing the window's end is not matched: it starts in the window's last longestSecret - 1
            // characters, which are dropped. The cut is placed in the original text, since a short secret masked
            // as *** makes the text longer; a run of masked spans crossing the cut is masked whole, so a URL
            // parameter value cut there is never kept in part.
            const end = window - Math.max(0, longestSecret - 1);
            return { text: maskSecrets(value.slice(0, window), secrets, end), cut: true };
        },
    };
}

function readPair(value: Record<string, unknown>, inHeaders: boolean): string | null {
    try {
        if (!Object.hasOwn(value, 'value')) return null;
        const name = Object.hasOwn(value, 'key') ? value.key : Object.hasOwn(value, 'name') ? value.name : undefined;
        return isSensitivePairName(name, inHeaders) ? (name as string) : null;
    } catch {
        return null;
    }
}

/** True when this object is a {key, value} pair whose value must be masked; `inHeaders`: it sits in a header container. */
export function isSensitivePair(value: unknown, inHeaders = false): boolean {
    return (
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        readPair(value as Record<string, unknown>, inHeaders) !== null
    );
}

// Stored rows are at most 128 kB, so far fewer nodes; debug panels pass higher limits for large results.
export const REDACT_DEEP_LIMITS = Object.freeze({ maxDepth: 30, maxNodes: 100000 });

/**
 * Masked deep copy (editor debug panels, stored rows in Back). Plain objects and arrays are copied;
 * other objects (Dates, Errors, class instances) are returned as they are. Bounded in depth and nodes:
 * past the bounds, the remaining values are left out rather than shown unmasked.
 */
export function redactDeep(
    value: unknown,
    options: RedactionOptions = {},
    { maxDepth = REDACT_DEEP_LIMITS.maxDepth, maxNodes = REDACT_DEEP_LIMITS.maxNodes } = {}
): unknown {
    const redactor = createRedactor(options);
    let nodes = 0;
    const seen = new WeakMap<object, unknown>();

    // `key` is the key of `current` in its parent: header containers are recognized by it. `inHeaders`: `current`
    // is a header container or an item of an array inside one.
    function visit(
        current: unknown,
        key: string | number | null,
        depth: number,
        scope: ActionRedaction | null,
        inHeaders: boolean
    ): unknown {
        nodes += 1;
        if (typeof current === 'string') return redactor.redactString(current);
        if (typeof current === 'number' || typeof current === 'bigint') return redactor.redactNumber(current);
        if (!current || typeof current !== 'object') return current;
        if (seen.has(current)) return seen.get(current);
        if (depth > maxDepth || nodes > maxNodes) return undefined;
        if (Array.isArray(current)) {
            const copy: unknown[] = [];
            seen.set(current, copy);
            for (let index = 0; index < current.length; index += 1)
                copy.push(visit(current[index], index, depth + 1, scope, inHeaders));
            return copy;
        }
        const prototype = Object.getPrototypeOf(current);
        if (prototype !== Object.prototype && prototype !== null) return current;
        const copy: Record<string, unknown> = {};
        seen.set(current, copy);
        const pair = readPair(current as Record<string, unknown>, inHeaders) !== null;
        for (const entryKey of Object.keys(current)) {
            const child = (current as Record<string, unknown>)[entryKey];
            const childScope =
                depth === 0 && Object.hasOwn(redactor.actions, entryKey) ? redactor.actions[entryKey] : scope;
            if (
                (redactor.isSensitiveEntry(key, entryKey, childScope) || (pair && entryKey === 'value')) &&
                isRedactableValue(child)
            ) {
                copy[entryKey] = REDACTED_VALUE;
            } else if (depth === 1 && entryKey === 'result' && scope?.result && isRedactableValue(child)) {
                copy[entryKey] = REDACTED_VALUE;
            } else {
                copy[entryKey] = visit(child, entryKey, depth + 1, childScope, isHeaderContainer(entryKey));
            }
        }
        return copy;
    }

    return visit(value, null, 0, options.scope ?? null, false);
}
