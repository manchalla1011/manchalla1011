/**
 * Reads and edits the body of a CSS rule (declarations and nested blocks) as text, so the visual editor and the code
 * view share one source: an edit only rewrites the declaration or the nested block it touches, everything else
 * (unknown properties, comments, other nested rules) is kept as written.
 *
 * A context is the path of nested block preludes from the rule body: `[]` is the rule itself,
 * `['@media (max-width: 991px)', '&:hover']` its hover state on tablet.
 */
import { walkCssStructure } from './userStylesheet';

export interface CssBodyDeclaration {
    type: 'declaration';
    property: string;
    value: string;
    important: boolean;
    /** Index of the property name. */
    start: number;
    /** Index after the declaration, its `;` included. */
    end: number;
}

export interface CssBodyBlock {
    type: 'block';
    prelude: string;
    start: number;
    end: number;
    bodyStart: number;
    bodyEnd: number;
}

export type CssBodyNode = CssBodyDeclaration | CssBodyBlock;

const INDENT = '  ';
/** A custom property name (escapes and non-ASCII included) and its colon, after comments. */
const CUSTOM_PROPERTY_START =
    /^\s*(?:\/\*[\s\S]*?\*\/\s*)*--(?:[\w-]|[\u0080-\uffff]|\\[0-9a-fA-F]{1,6}\s?|\\[\s\S])*\s*:/;

export function normalizeCssPrelude(prelude: string): string {
    return prelude
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeProperty(property: string): string {
    const trimmed = property.trim();
    return trimmed.startsWith('--') ? trimmed : trimmed.toLowerCase();
}

function firstContentIndex(css: string, from: number, to: number): number {
    let index = from;
    while (index < to) {
        if (/\s/.test(css[index])) index++;
        else if (css[index] === '/' && css[index + 1] === '*') {
            const end = css.indexOf('*/', index + 2);
            index = end === -1 ? to : end + 2;
        } else break;
    }
    return index;
}

function parseDeclaration(css: string, from: number, end: number): CssBodyDeclaration | null {
    const start = firstContentIndex(css, from, end);
    if (start >= end) return null;
    const text = css.slice(start, end);
    const colon = text.indexOf(':');
    if (colon <= 0) return null;
    const property = text.slice(0, colon).trim();
    if (!/^(--)?[a-zA-Z-][\w-]*$/.test(property)) return null;
    let value = text
        .slice(colon + 1)
        .replace(/;\s*$/, '')
        .trim();
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/\s*!\s*important\s*$/i, '');
    return { type: 'declaration', property: normalizeProperty(property), value, important, start, end };
}

/**
 * The top-level declarations and nested blocks of a rule body, in order. Unparseable text is skipped.
 */
export function parseCssBody(css: string): CssBodyNode[] {
    const nodes: CssBodyNode[] = [];
    let segmentStart = 0;
    let preludeStart = 0;
    let blockStart = -1;
    walkCssStructure(css, (char, index, depth) => {
        if (depth !== 0) return;
        if (char === ';') {
            const declaration = parseDeclaration(css, segmentStart, index + 1);
            if (declaration) nodes.push(declaration);
            segmentStart = index + 1;
        } else if (char === '{') {
            // A custom property value may hold braces (`--x: { a: b }`): it stays a declaration.
            if (CUSTOM_PROPERTY_START.test(css.slice(segmentStart, index))) return;
            preludeStart = firstContentIndex(css, segmentStart, index);
            blockStart = index;
        } else if (char === '}' && blockStart !== -1) {
            nodes.push({
                type: 'block',
                prelude: normalizeCssPrelude(css.slice(preludeStart, blockStart)),
                start: preludeStart,
                end: index + 1,
                bodyStart: blockStart + 1,
                bodyEnd: index,
            });
            segmentStart = index + 1;
            blockStart = -1;
        }
    });
    if (blockStart === -1) {
        const declaration = parseDeclaration(css, segmentStart, css.length);
        if (declaration) nodes.push(declaration);
    }
    return nodes;
}

/** Removes the common leading indentation of a block body, and its surrounding blank lines. */
export function dedentCss(css: string): string {
    const lines = css
        .replace(/^\s*\n/, '')
        .replace(/\n\s*$/, '')
        .split('\n');
    const indents = lines.filter(line => line.trim()).map(line => /^[ \t]*/.exec(line)![0].length);
    const common = indents.length ? Math.min(...indents) : 0;
    return lines
        .map(line => line.slice(Math.min(common, /^[ \t]*/.exec(line)![0].length)))
        .join('\n')
        .trim();
}

function indentCss(css: string, indent = INDENT): string {
    return css
        .split('\n')
        .map(line => (line.trim() ? indent + line : ''))
        .join('\n');
}

function findBlock(css: string, prelude: string): CssBodyBlock | undefined {
    const normalized = normalizeCssPrelude(prelude);
    return parseCssBody(css).find((node): node is CssBodyBlock => node.type === 'block' && node.prelude === normalized);
}

/** The body of a context (dedented), or null when the rule has no such nested block. */
export function getCssContextBody(css: string, path: readonly string[]): string | null {
    let body = css;
    for (const prelude of path) {
        const block = findBlock(body, prelude);
        if (!block) return null;
        body = dedentCss(body.slice(block.bodyStart, block.bodyEnd));
    }
    return body;
}

/** The declarations of a context, the last one of each property winning. */
export function getCssContextDeclarations(css: string, path: readonly string[] = []): CssBodyDeclaration[] {
    const body = getCssContextBody(css, path);
    if (body === null) return [];
    const byProperty = new Map<string, CssBodyDeclaration>();
    for (const node of parseCssBody(body)) if (node.type === 'declaration') byProperty.set(node.property, node);
    return [...byProperty.values()];
}

/** Every nested block path of a rule, depth first. */
export function listCssContexts(css: string, path: string[] = []): string[][] {
    const contexts: string[][] = [];
    for (const node of parseCssBody(css)) {
        if (node.type !== 'block') continue;
        const childPath = [...path, node.prelude];
        contexts.push(childPath);
        contexts.push(...listCssContexts(dedentCss(css.slice(node.bodyStart, node.bodyEnd)), childPath));
    }
    return contexts;
}

function removeRange(css: string, start: number, end: number): string {
    // Also drop the rest of the line when it is only whitespace.
    let to = end;
    while (to < css.length && (css[to] === ' ' || css[to] === '\t')) to++;
    if (css[to] === '\n') to++;
    let from = start;
    while (from > 0 && (css[from - 1] === ' ' || css[from - 1] === '\t')) from--;
    return css.slice(0, from) + css.slice(to);
}

function formatDeclaration(property: string, value: string, important = false): string {
    return `${property}: ${value}${important ? ' !important' : ''};`;
}

/**
 * Sets (or removes, with an empty value) a declaration of the body itself. An existing declaration is replaced in
 * place, its duplicates removed; a new one goes after the last declaration, before nested blocks.
 */
export function setCssBodyDeclaration(
    css: string,
    property: string,
    value: string | null,
    important?: boolean
): string {
    const name = normalizeProperty(property);
    const nodes = parseCssBody(css);
    const matches = nodes.filter(
        (node): node is CssBodyDeclaration => node.type === 'declaration' && node.property === name
    );
    const nextValue = value?.trim() ?? '';

    let result = css;
    // From the end, so earlier indexes stay valid.
    const [kept, ...duplicates] = [...matches].reverse();
    if (nextValue && kept) {
        // The duplicates are earlier declarations: removing them shifts the kept one back.
        for (const duplicate of duplicates) result = removeRange(result, duplicate.start, duplicate.end);
        const shift = css.length - result.length;
        const keptName = property.trim().startsWith('--') ? property.trim() : name;
        return (
            result.slice(0, kept.start - shift) +
            formatDeclaration(keptName, nextValue, important ?? kept.important) +
            result.slice(kept.end - shift)
        );
    }
    if (!nextValue) {
        for (const match of [...matches].reverse()) result = removeRange(result, match.start, match.end);
        return result.replace(/^\s*\n/, '');
    }

    const declaration = formatDeclaration(name, nextValue, important);
    const lastDeclaration = [...nodes].reverse().find(node => node.type === 'declaration');
    if (lastDeclaration) {
        const before = result.slice(0, lastDeclaration.end);
        const needsSemicolon = !before.trimEnd().endsWith(';');
        return `${before}${needsSemicolon ? ';' : ''}\n${declaration}${result.slice(lastDeclaration.end)}`;
    }
    const firstBlock = nodes.find(node => node.type === 'block');
    if (firstBlock) return `${result.slice(0, firstBlock.start)}${declaration}\n${result.slice(firstBlock.start)}`;
    return result.trim() ? `${result.trimEnd()}\n${declaration}` : declaration;
}

/**
 * Rewrites the body of a context with `edit`, creating the nested blocks it needs and removing the ones it empties.
 * Only the touched blocks are reformatted.
 */
export function editCssContext(css: string, path: readonly string[], edit: (body: string) => string): string {
    if (!path.length) return edit(css);
    const [prelude, ...rest] = path;
    const block = findBlock(css, prelude);
    const innerBody = block ? dedentCss(css.slice(block.bodyStart, block.bodyEnd)) : '';
    const nextInner = editCssContext(innerBody, rest, edit).trim();

    if (block) {
        if (!nextInner)
            return removeRange(css, block.start, block.end)
                .replace(/\n{3,}/g, '\n\n')
                .trim();
        return `${css.slice(0, block.bodyStart)}\n${indentCss(nextInner)}\n${css.slice(block.bodyEnd)}`;
    }
    if (!nextInner) return css;
    const newBlock = `${normalizeCssPrelude(prelude)} {\n${indentCss(nextInner)}\n}`;
    return css.trim() ? `${css.trimEnd()}\n\n${newBlock}` : newBlock;
}

/** Sets (or removes, with an empty value) a declaration in a context. */
export function setCssDeclaration(
    css: string,
    path: readonly string[],
    property: string,
    value: string | null,
    important?: boolean
): string {
    return editCssContext(css, path, body => setCssBodyDeclaration(body, property, value, important));
}
