/**
 * User stylesheet: the real CSS rules of the project libraries (a selector, its body and the user cascade layer it
 * belongs to), compiled into one stylesheet.
 *
 * User layers are nested in two compiler layers: `ww-style-user` sits below the element styles (library components,
 * sections and elements, presets included), `ww-style-user-over` above them. Inside each, the user layers keep their
 * library order, lowest priority first. Rule bodies are kept verbatim: the browser parses them, so any declaration,
 * nesting or at-rule it supports works. Only rules that would escape their wrapper are rejected.
 *
 * A layer can be "on demand": its rules are emitted only when an element uses the classes they require, written in
 * full in its class attribute (`isUserCssRuleUsed`). Other layers emit every rule.
 *
 * Mirrored in `weweb-lambda-publisher/src/styleCompiler/userStylesheet.ts` and `weweb-back/core/new/userCss/`.
 */
import { STYLE_USER_LAYER, STYLE_USER_OVER_LAYER } from './types';

export type UserCssLayerZone = 'below' | 'above';

export interface UserCssLayer {
    name: string;
    zone: UserCssLayerZone;
    /** Its rules are emitted only when an element uses their classes. */
    onDemand?: boolean;
}

export interface UserCssRule {
    id: string;
    libraryId?: string;
    selector: string;
    layer?: string;
    css: string;
    order?: number;
}

export interface UserStylesheetDiagnostic {
    ruleId: string;
    message: string;
}

export interface UserStylesheet {
    css: string;
    layers: UserCssLayer[];
    diagnostics: UserStylesheetDiagnostic[];
    /** Rules of on-demand layers left out: no element uses their classes. */
    unusedRuleIds: string[];
}

export const DEFAULT_USER_CSS_LAYER = 'components';

export const DEFAULT_USER_CSS_LAYERS: readonly UserCssLayer[] = [
    { name: 'base', zone: 'below' },
    { name: 'components', zone: 'below' },
    { name: 'utilities', zone: 'below' },
    { name: 'overrides', zone: 'above' },
];

const LAYER_NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const MAX_LAYERS = 32;
const MAX_SELECTOR_LENGTH = 2000;
const MAX_BODY_LENGTH = 200000;

/**
 * At-rules a rule may use as its selector, wrapping its body (`@keyframes fade`, `@font-face`, `@media print`…).
 * `@import`, `@charset`, `@layer` and `@namespace` would change the stylesheet itself and are refused.
 */
const WRAPPING_AT_RULES = [
    'keyframes',
    'font-face',
    'property',
    'media',
    'container',
    'supports',
    'scope',
    'starting-style',
    'counter-style',
    'font-feature-values',
    'font-palette-values',
    'position-try',
    'page',
    'view-transition',
];

export function isUserCssLayerName(name: unknown): name is string {
    return typeof name === 'string' && LAYER_NAME.test(name);
}

/**
 * The library's ordered user layers, lowest priority first. Invalid and duplicate layers are dropped; a missing list
 * gives the default layers.
 */
export function normalizeUserCssLayers(layers: unknown): UserCssLayer[] {
    if (!Array.isArray(layers)) return DEFAULT_USER_CSS_LAYERS.map(layer => ({ ...layer }));
    const names = new Set<string>();
    const normalized: UserCssLayer[] = [];
    for (const layer of layers) {
        const name = typeof layer?.name === 'string' ? layer.name.trim() : '';
        if (!isUserCssLayerName(name) || names.has(name)) continue;
        names.add(name);
        normalized.push({
            name,
            zone: layer.zone === 'above' ? 'above' : 'below',
            ...(layer.onDemand === true ? { onDemand: true } : {}),
        });
        if (normalized.length >= MAX_LAYERS) break;
    }
    return normalized;
}

/**
 * The layers the rules are emitted in: the library's layers, preceded (lowest priority) by layers that only rules
 * of linked libraries use.
 */
export function resolveUserCssLayers(layers: unknown, rules: readonly UserCssRule[]): UserCssLayer[] {
    const resolved = normalizeUserCssLayers(layers);
    const known = new Set(resolved.map(layer => layer.name));
    const missing: UserCssLayer[] = [];
    for (const rule of rules) {
        const name = getUserCssRuleLayer(rule);
        if (known.has(name)) continue;
        known.add(name);
        missing.push({ name, zone: 'below' });
    }
    return [...missing, ...resolved];
}

export function getUserCssRuleLayer(rule: Pick<UserCssRule, 'layer'>): string {
    return isUserCssLayerName(rule.layer) ? rule.layer : DEFAULT_USER_CSS_LAYER;
}

/* CSS Syntax tokenization (https://www.w3.org/TR/css-syntax-3/#tokenization), only as far as structure needs. */
const isCssNewline = (char: string | undefined) => char === '\n' || char === '\r' || char === '\f';
const isCssWhitespace = (char: string | undefined) => char === ' ' || char === '\t' || isCssNewline(char);
const isDigit = (char: string | undefined) => !!char && char >= '0' && char <= '9';
const isHexDigit = (char: string | undefined) => !!char && /[0-9a-fA-F]/.test(char);
// NUL is read as U+FFFD by the browser: a name code point.
const isNameStart = (char: string | undefined) => !!char && (/[a-zA-Z_\0]/.test(char) || char.charCodeAt(0) >= 0x80);
const isNameChar = (char: string | undefined) => isNameStart(char) || isDigit(char) || char === '-';
const isValidEscape = (css: string, index: number) =>
    css[index] === '\\' && index + 1 < css.length && !isCssNewline(css[index + 1]);

function startsIdentifier(css: string, index: number): boolean {
    if (css[index] === '-')
        return isNameStart(css[index + 1]) || css[index + 1] === '-' || isValidEscape(css, index + 1);
    return isNameStart(css[index]) || isValidEscape(css, index);
}

function startsNumber(css: string, index: number): boolean {
    const char = css[index];
    if (char === '+' || char === '-')
        return isDigit(css[index + 1]) || (css[index + 1] === '.' && isDigit(css[index + 2]));
    if (char === '.') return isDigit(css[index + 1]);
    return isDigit(char);
}

/** The code point of the escape at `index` (a backslash), and the index after it. */
function consumeEscape(css: string, index: number): [string, number] {
    let cursor = index + 1;
    if (!isHexDigit(css[cursor])) return [css[cursor] ?? '\uFFFD', cursor + 1];
    let hex = '';
    while (hex.length < 6 && isHexDigit(css[cursor])) hex += css[cursor++];
    if (css[cursor] === '\r' && css[cursor + 1] === '\n') cursor += 2;
    else if (isCssWhitespace(css[cursor])) cursor++;
    const codePoint = parseInt(hex, 16);
    const valid = codePoint > 0 && codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff);
    return [valid ? String.fromCodePoint(codePoint) : '\uFFFD', cursor];
}

/** The decoded name at `index`, and the index after it. */
function consumeName(css: string, index: number): [string, number] {
    let name = '';
    let cursor = index;
    while (cursor < css.length) {
        if (isNameChar(css[cursor])) name += css[cursor++];
        else if (isValidEscape(css, cursor)) {
            const [char, next] = consumeEscape(css, cursor);
            name += char;
            cursor = next;
        } else break;
    }
    return [name, cursor];
}

function consumeNumber(css: string, index: number): number {
    let cursor = index;
    if (css[cursor] === '+' || css[cursor] === '-') cursor++;
    while (isDigit(css[cursor])) cursor++;
    if (css[cursor] === '.' && isDigit(css[cursor + 1])) {
        cursor++;
        while (isDigit(css[cursor])) cursor++;
    }
    if (
        (css[cursor] === 'e' || css[cursor] === 'E') &&
        (isDigit(css[cursor + 1]) || (/[+-]/.test(css[cursor + 1] || '') && isDigit(css[cursor + 2])))
    ) {
        cursor += 2;
        while (isDigit(css[cursor])) cursor++;
    }
    return cursor;
}

/**
 * Walks CSS text the way the browser tokenizes it: strings, comments, escapes, url() tokens and nested `()`, `[]`,
 * `{}` blocks. `visit` receives each structural `{`, `}` and `;` (outside parentheses and brackets) with its index
 * and the current block depth; it returns false to stop. Returns 0 when every block, string and comment is
 * closed, -1 otherwise (and for a bad string), or the depth where `visit` stopped.
 */
export function walkCssStructure(
    css: string,
    visit?: (char: string, index: number, depth: number) => boolean | void
): number {
    // The closers expected, innermost last. `}*` closes a `{` nested in parentheses or brackets: not structure.
    const stack: string[] = [];
    let depth = 0;
    let index = 0;
    const isStructural = () => !stack.length || stack[stack.length - 1] === '}';
    while (index < css.length) {
        const char = css[index];
        if (char === '/' && css[index + 1] === '*') {
            const end = css.indexOf('*/', index + 2);
            if (end === -1) return -1;
            index = end + 2;
        } else if (char === '"' || char === "'") {
            let cursor = index + 1;
            while (cursor < css.length && css[cursor] !== char) {
                // A newline ends a string badly: the browser and this walker would disagree on what follows.
                if (isCssNewline(css[cursor])) return -1;
                if (css[cursor] === '\\') cursor += css[cursor + 1] === '\r' && css[cursor + 2] === '\n' ? 3 : 2;
                else cursor++;
            }
            if (cursor >= css.length) return -1;
            index = cursor + 1;
        } else if (char === '#') {
            index =
                isNameChar(css[index + 1]) || isValidEscape(css, index + 1)
                    ? consumeName(css, index + 1)[1]
                    : index + 1;
        } else if (char === '@') {
            index = startsIdentifier(css, index + 1) ? consumeName(css, index + 1)[1] : index + 1;
        } else if (startsNumber(css, index)) {
            index = consumeNumber(css, index);
            if (startsIdentifier(css, index)) index = consumeName(css, index)[1];
        } else if (startsIdentifier(css, index)) {
            const [name, next] = consumeName(css, index);
            index = next;
            if (css[index] !== '(') continue;
            let cursor = index + 1;
            while (isCssWhitespace(css[cursor])) cursor++;
            if (name.toLowerCase() !== 'url' || css[cursor] === '"' || css[cursor] === "'") {
                stack.push(')');
                index++;
                continue;
            }
            // An unquoted url is one token up to its ")": braces and semicolons inside are not structure.
            while (cursor < css.length && css[cursor] !== ')')
                cursor = isValidEscape(css, cursor) ? consumeEscape(css, cursor)[1] : cursor + 1;
            if (cursor >= css.length) return -1;
            index = cursor + 1;
        } else if (char === '(' || char === '[') {
            stack.push(char === '(' ? ')' : ']');
            index++;
        } else if (char === '{') {
            const structural = isStructural();
            if (structural && visit?.(char, index, depth) === false) return depth;
            stack.push(structural ? '}' : '}*');
            if (structural) depth++;
            index++;
        } else if (char === ')' || char === ']' || char === '}') {
            // A closer that does not match the innermost block is a plain token for the browser; only a "}" with
            // nothing open would close the wrapper.
            const innermost = stack[stack.length - 1];
            if (!innermost) {
                if (char === '}') return -1;
                index++;
                continue;
            }
            if (innermost[0] !== char) {
                index++;
                continue;
            }
            const expected = stack.pop()!;
            if (expected === '}') {
                depth--;
                if (visit?.(char, index, depth) === false) return depth;
            }
            index++;
        } else if (char === ';') {
            if (isStructural() && visit?.(char, index, depth) === false) return depth;
            index++;
        } else {
            index++;
        }
    }
    return stack.length ? -1 : 0;
}

/**
 * Why a rule cannot be emitted, or null when it can. The body must not close its wrapper, and the selector must be
 * one prelude: a selector list or a wrapping at-rule.
 */
export function getUserCssRuleError(rule: Pick<UserCssRule, 'selector' | 'css'>): string | null {
    const selector = typeof rule.selector === 'string' ? rule.selector.trim() : '';
    if (!selector) return 'The selector is empty.';
    if (selector.length > MAX_SELECTOR_LENGTH) return 'The selector is too long.';
    let hasStructure = false;
    const selectorEnd = walkCssStructure(selector, () => {
        hasStructure = true;
        return false;
    });
    if (hasStructure || selectorEnd !== 0) return 'The selector cannot contain "{", "}" or ";".';
    if (selector.startsWith('@')) {
        const name = /^@([a-zA-Z-]+)/.exec(selector)?.[1]?.toLowerCase();
        if (!name || !WRAPPING_AT_RULES.includes(name.replace(/^-[a-z]+-/, '')))
            return `"@${name ?? ''}" cannot be used as a selector.`;
    }
    const css = typeof rule.css === 'string' ? rule.css : '';
    if (css.length > MAX_BODY_LENGTH) return 'The CSS is too long.';
    if (walkCssStructure(css) !== 0) return 'The CSS has an unclosed or extra "{", "}", string or comment.';
    return null;
}

function compareRules(ownLibraryId: string | undefined) {
    return (a: UserCssRule, b: UserCssRule) => {
        // Linked libraries' rules first: the project's own rules win their ties.
        const aOwn = !ownLibraryId || !a.libraryId || a.libraryId === ownLibraryId ? 1 : 0;
        const bOwn = !ownLibraryId || !b.libraryId || b.libraryId === ownLibraryId ? 1 : 0;
        if (aOwn !== bOwn) return aOwn - bOwn;
        const order = (a.order ?? 0) - (b.order ?? 0);
        if (order) return order;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    };
}

/**
 * Sorts rules the way they are emitted: by layer (lowest priority first), then linked libraries before the project,
 * then `order`.
 */
export function sortUserCssRules(
    rules: readonly UserCssRule[],
    layers: readonly UserCssLayer[],
    ownLibraryId?: string
): UserCssRule[] {
    const layerIndex = new Map(layers.map((layer, index) => [layer.name, index]));
    const compare = compareRules(ownLibraryId);
    return [...rules].sort(
        (a, b) =>
            (layerIndex.get(getUserCssRuleLayer(a)) ?? 0) - (layerIndex.get(getUserCssRuleLayer(b)) ?? 0) ||
            compare(a, b)
    );
}

function indent(css: string): string {
    return css
        .split('\n')
        .map(line => (line.trim() ? `    ${line}` : ''))
        .join('\n');
}

/**
 * The classes each selector of a rule's list requires: those outside functional pseudo-classes (`:is()`, `:not()`…),
 * unescaped. An empty list for a selector that requires none.
 */
export function getSelectorRequiredClasses(selector: string): string[][] {
    const branches: string[][] = [[]];
    let depth = 0;
    let quote = '';
    for (let index = 0; index < selector.length; index++) {
        const char = selector[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '\\') {
            index++;
        } else if (char === '/' && selector[index + 1] === '*') {
            const end = selector.indexOf('*/', index + 2);
            index = end === -1 ? selector.length : end + 1;
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '(' || char === '[') depth++;
        else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
        else if (char === ',' && depth === 0) branches.push([]);
        else if (char === '.' && depth === 0) {
            const { name, end } = readClassName(selector, index + 1);
            if (name) branches[branches.length - 1].push(name);
            index = end - 1;
        }
    }
    return branches;
}

function readClassName(text: string, start: number): { name: string; end: number } {
    let name = '';
    let index = start;
    while (index < text.length) {
        const char = text[index];
        if (/[\w-]/.test(char) || char.charCodeAt(0) >= 0x80) {
            name += char;
            index++;
        } else if (char === '\\' && index + 1 < text.length) {
            const hex = /^[0-9a-fA-F]{1,6}\s?/.exec(text.slice(index + 1));
            if (hex) {
                const codePoint = parseInt(hex[0], 16);
                name += String.fromCodePoint(codePoint > 0 && codePoint <= 0x10ffff ? codePoint : 0xfffd);
                index += 1 + hex[0].length;
            } else {
                name += text[index + 1];
                index += 2;
            }
        } else break;
    }
    return { name, end: index };
}

/**
 * Whether a rule can match given the classes used: an at-rule, or a selector requiring no class, always can; a
 * selector requiring classes can when one of its list's selectors has all of them.
 */
export function isUserCssRuleUsed(rule: Pick<UserCssRule, 'selector'>, usedClasses: ReadonlySet<string>): boolean {
    const selector = rule.selector.trim();
    if (selector.startsWith('@')) return true;
    return getSelectorRequiredClasses(selector).some(branch => branch.every(name => usedClasses.has(name)));
}

/**
 * The class names used by elements, sections and presets (sub-presets included): their class attribute (`_state.class`)
 * and custom attributes named `class`. A static value gives its tokens; a bound value (a formula) the tokens of its
 * code, quotes and `${}` removed, so every string it can return is seen. A class built from pieces (`'card-' + size`)
 * is not: it has to be written in full.
 */
export function collectUsedClasses(sources: Iterable<unknown>): Set<string> {
    const used = new Set<string>();
    const addTokens = (text: string) => {
        for (const token of text.split(/\s+/)) if (token) used.add(token);
    };
    const visitValue = (value: unknown, bound: boolean) => {
        if (typeof value === 'string') addTokens(bound ? value.replace(/[`'"]|\$\{|\}/g, ' ') : value);
        else if (Array.isArray(value)) for (const item of value) visitValue(item, bound);
        else if (value && typeof value === 'object') for (const item of Object.values(value)) visitValue(item, true);
    };
    const visitSource = (source: unknown) => {
        if (!source || typeof source !== 'object') return;
        const { _state: state, subClasses } = source as { _state?: Record<string, unknown>; subClasses?: unknown };
        visitValue(state?.class, false);
        if (Array.isArray(state?.attributes))
            for (const attribute of state.attributes)
                if (typeof attribute?.name === 'string' && attribute.name.replace(/ /g, '').toLowerCase() === 'class')
                    visitValue(attribute.value, false);
        if (subClasses && typeof subClasses === 'object')
            for (const subClass of Object.values(subClasses)) visitSource(subClass);
    };
    for (const source of sources) visitSource(source);
    return used;
}

/**
 * Compiles the rules into one stylesheet: the user layer order statements, then each rule wrapped by its selector in
 * its layer. Invalid rules are left out and reported. With `usedClasses`, the rules of on-demand layers that no
 * element uses are left out too; without it, every rule is emitted.
 */
export function compileUserStylesheet({
    rules,
    layers,
    ownLibraryId,
    usedClasses,
}: {
    rules: readonly UserCssRule[];
    layers?: unknown;
    ownLibraryId?: string;
    usedClasses?: ReadonlySet<string>;
}): UserStylesheet {
    const resolvedLayers = resolveUserCssLayers(layers, rules);
    const diagnostics: UserStylesheetDiagnostic[] = [];
    const below = resolvedLayers.filter(layer => layer.zone === 'below').map(layer => layer.name);
    const above = resolvedLayers.filter(layer => layer.zone === 'above').map(layer => layer.name);
    const zoneOf = new Map(resolvedLayers.map(layer => [layer.name, layer.zone]));
    const onDemand = new Set(resolvedLayers.filter(layer => layer.onDemand).map(layer => layer.name));
    const unusedRuleIds: string[] = [];

    const parts: string[] = [];
    if (below.length) parts.push(`@layer ${STYLE_USER_LAYER} {\n    @layer ${below.join(', ')};\n}`);
    if (above.length) parts.push(`@layer ${STYLE_USER_OVER_LAYER} {\n    @layer ${above.join(', ')};\n}`);

    for (const rule of sortUserCssRules(rules, resolvedLayers, ownLibraryId)) {
        const error = getUserCssRuleError(rule);
        if (error) {
            diagnostics.push({ ruleId: rule.id, message: error });
            continue;
        }
        const layer = getUserCssRuleLayer(rule);
        if (usedClasses && onDemand.has(layer) && !isUserCssRuleUsed(rule, usedClasses)) {
            unusedRuleIds.push(rule.id);
            continue;
        }
        const parent = zoneOf.get(layer) === 'above' ? STYLE_USER_OVER_LAYER : STYLE_USER_LAYER;
        const body = rule.css.trim();
        parts.push(`@layer ${parent}.${layer} {\n    ${rule.selector.trim()} {\n${indent(indent(body))}\n    }\n}`);
    }

    return {
        css: parts.join('\n\n') + (parts.length ? '\n' : ''),
        layers: resolvedLayers,
        diagnostics,
        unusedRuleIds,
    };
}
