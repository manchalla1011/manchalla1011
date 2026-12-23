import { describe, expect, it } from 'vitest';

import { diffUserStylesheetText, formatUserStylesheetText, parseUserStylesheetText } from './userStylesheetText';

const layers = [
    { name: 'base', zone: 'below' as const },
    { name: 'components', zone: 'below' as const },
];

describe('user stylesheet text', () => {
    it('formats rules by layer and reads them back', () => {
        const rules = [
            {
                id: '2',
                selector: '.btn',
                layer: 'components',
                css: 'padding: 8px;\n&:hover {\n  color: red;\n}',
                order: 0,
            },
            { id: '1', selector: 'a', layer: 'base', css: 'color: inherit;', order: 0 },
        ];
        const text = formatUserStylesheetText(rules, layers);
        expect(text).toBe(
            '@layer base {\n  a {\n    color: inherit;\n  }\n}\n\n@layer components {\n  .btn {\n    padding: 8px;\n    &:hover {\n      color: red;\n    }\n  }\n}\n'
        );
        expect(parseUserStylesheetText(text)).toEqual({
            rules: [
                { selector: 'a', layer: 'base', css: 'color: inherit;' },
                { selector: '.btn', layer: 'components', css: 'padding: 8px;\n&:hover {\n  color: red;\n}' },
            ],
            errors: [],
        });
    });

    it('puts rules outside layers in the default layer and reports what it cannot read', () => {
        expect(parseUserStylesheetText('.a { color: red; }').rules).toEqual([
            { selector: '.a', layer: 'components', css: 'color: red;' },
        ]);
        expect(parseUserStylesheetText('color: red;').errors).toHaveLength(1);
        expect(parseUserStylesheetText('@layer bad name { .a {} }').errors).toHaveLength(1);
        expect(parseUserStylesheetText('@import url(x) { }').errors).toHaveLength(1);
    });

    it('refuses a text it would only read in part, so no rule is deleted by mistake', () => {
        for (const text of [
            '@layer components { .a { color: red; } } }\n@layer utilities { .x { color: blue; } }',
            '@layer components { .a { color: red; } .b { color: blue; }',
            '@layer components { .a { color: red; } } /* oops @layer utilities { .x { color: blue; } }',
            '@import url(x.css);\n.a { color: red; }',
            '@layer components; .a { color: red; }',
        ]) {
            const { rules, errors } = parseUserStylesheetText(text);
            expect(errors.length, text).toBeGreaterThan(0);
            expect(diffUserStylesheetText([], rules).create.length + errors.length).toBeGreaterThan(0);
        }
    });

    it('diffs by layer and selector, keeping ids', () => {
        const existing = [
            { id: 'keep', selector: '.a', layer: 'components', css: 'color: red;', order: 0 },
            { id: 'change', selector: '.b', layer: 'components', css: 'color: red;', order: 1 },
            { id: 'gone', selector: '.c', layer: 'components', css: '', order: 2 },
        ];
        const { rules } = parseUserStylesheetText(
            '@layer components { .a { color: red; } .b { color: blue; } .d { gap: 1px; } }'
        );
        const changes = diffUserStylesheetText(existing, rules);
        expect(changes.update.map(rule => [rule.id, rule.css])).toEqual([['change', 'color: blue;']]);
        expect(changes.create).toEqual([{ selector: '.d', layer: 'components', css: 'gap: 1px;', order: 2 }]);
        expect(changes.delete.map(rule => rule.id)).toEqual(['gone']);
    });
});
