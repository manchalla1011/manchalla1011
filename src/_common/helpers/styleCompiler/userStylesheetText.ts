/**
 * The text form of a library's CSS rules: one stylesheet where each user layer is an `@layer` block holding its
 * rules, in order. The code view of the whole stylesheet and the AI read and write this form; parsing it back gives
 * the rules to create, update and delete.
 */
import { dedentCss, normalizeCssPrelude, parseCssBody, type CssBodyNode } from './cssBody';
import {
    walkCssStructure,
    DEFAULT_USER_CSS_LAYER,
    getUserCssRuleError,
    getUserCssRuleLayer,
    isUserCssLayerName,
    sortUserCssRules,
    type UserCssLayer,
    type UserCssRule,
} from './userStylesheet';

export interface ParsedUserCssRule {
    selector: string;
    layer: string;
    css: string;
}

export interface UserStylesheetTextChanges {
    create: Array<ParsedUserCssRule & { order: number }>;
    update: Array<UserCssRule & { css: string; order: number }>;
    delete: UserCssRule[];
}

function indent(css: string, prefix: string): string {
    return css
        .split('\n')
        .map(line => (line.trim() ? prefix + line : ''))
        .join('\n');
}

/** The rules as one stylesheet, grouped by layer in priority order. */
export function formatUserStylesheetText(rules: readonly UserCssRule[], layers: readonly UserCssLayer[]): string {
    const sorted = sortUserCssRules(rules, layers);
    const blocks: string[] = [];
    for (const layer of layers) {
        const layerRules = sorted.filter(rule => getUserCssRuleLayer(rule) === layer.name);
        if (!layerRules.length) continue;
        const body = layerRules
            .map(rule => `${rule.selector.trim()} {\n${indent(rule.css.trim(), '  ')}\n}`)
            .join('\n\n');
        blocks.push(`@layer ${layer.name} {\n${indent(body, '  ')}\n}`);
    }
    return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}

/** The text outside the parsed nodes (comments and whitespace aside): statements a rule list cannot hold. */
function getUnreadText(css: string, nodes: readonly CssBodyNode[]): string[] {
    const unread: string[] = [];
    let cursor = 0;
    for (const node of [...nodes].sort((a, b) => a.start - b.start)) {
        unread.push(css.slice(cursor, node.start));
        cursor = node.end;
    }
    unread.push(css.slice(cursor));
    return unread.map(text => text.replace(/\/\*[\s\S]*?\*\//g, '').trim()).filter(Boolean);
}

/**
 * The rules of a stylesheet text, or the errors that prevent reading it. Rules outside an `@layer` block go to the
 * default layer.
 */
export function parseUserStylesheetText(text: string): { rules: ParsedUserCssRule[]; errors: string[] } {
    const rules: ParsedUserCssRule[] = [];
    const errors: string[] = [];
    const addRule = (selector: string, css: string, layer: string) => {
        const error = getUserCssRuleError({ selector, css });
        if (error) errors.push(`${selector || 'Rule'}: ${error}`);
        else rules.push({ selector: normalizeCssPrelude(selector), layer, css });
    };

    if (!text.trim()) return { rules, errors };
    // A stray or missing brace, or an unclosed string or comment, would cut the text short: the rest would be lost.
    if (walkCssStructure(text) !== 0) {
        errors.push('The stylesheet could not be read: check its braces, strings and comments.');
        return { rules, errors };
    }
    const nodes = parseCssBody(text);
    for (const unread of getUnreadText(text, nodes)) errors.push(`"${unread.slice(0, 60)}" is not a rule.`);
    for (const node of nodes) {
        if (node.type === 'declaration') {
            errors.push(`"${node.property}" is outside of any rule.`);
            continue;
        }
        const body = dedentCss(text.slice(node.bodyStart, node.bodyEnd));
        const layerMatch = /^@layer\s+(.+)$/.exec(node.prelude);
        if (!layerMatch) {
            addRule(node.prelude, body, DEFAULT_USER_CSS_LAYER);
            continue;
        }
        const layer = layerMatch[1].trim();
        if (!isUserCssLayerName(layer)) {
            errors.push(`"${layer}" is not a valid layer name.`);
            continue;
        }
        const children = parseCssBody(body);
        for (const unread of getUnreadText(body, children))
            errors.push(`"${unread.slice(0, 60)}" is not a rule in @layer ${layer}.`);
        for (const child of children) {
            if (child.type === 'declaration')
                errors.push(`"${child.property}" is outside of any rule in @layer ${layer}.`);
            else addRule(child.prelude, dedentCss(body.slice(child.bodyStart, child.bodyEnd)), layer);
        }
    }
    return { rules, errors };
}

/**
 * What to change so the library's own rules become the parsed ones: rules are matched by layer and selector in
 * order; their order follows the text.
 */
export function diffUserStylesheetText(
    existing: readonly UserCssRule[],
    parsed: readonly ParsedUserCssRule[]
): UserStylesheetTextChanges {
    const remaining = [...existing];
    const changes: UserStylesheetTextChanges = { create: [], update: [], delete: [] };
    parsed.forEach((rule, order) => {
        const index = remaining.findIndex(
            candidate =>
                getUserCssRuleLayer(candidate) === rule.layer &&
                normalizeCssPrelude(candidate.selector) === rule.selector
        );
        if (index === -1) {
            changes.create.push({ ...rule, order });
            return;
        }
        const [match] = remaining.splice(index, 1);
        if (match.css.trim() !== rule.css.trim() || (match.order ?? 0) !== order)
            changes.update.push({ ...match, css: rule.css, order });
    });
    changes.delete = remaining;
    return changes;
}
