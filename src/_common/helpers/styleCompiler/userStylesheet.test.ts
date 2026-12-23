import { describe, expect, it } from 'vitest';

import { STYLE_LAYER_ORDER, STYLE_RULE_GROUP_LAYERS, STYLE_USER_LAYER, STYLE_USER_OVER_LAYER } from './types';
import {
    collectUsedClasses,
    compileUserStylesheet,
    DEFAULT_USER_CSS_LAYERS,
    getSelectorRequiredClasses,
    getUserCssRuleError,
    isUserCssRuleUsed,
    normalizeUserCssLayers,
    resolveUserCssLayers,
} from './userStylesheet';

describe('user stylesheet', () => {
    it('places user layers below and above the element styles', () => {
        const order = STYLE_LAYER_ORDER as readonly string[];
        expect(order.indexOf(STYLE_USER_LAYER)).toBeLessThan(order.indexOf(STYLE_RULE_GROUP_LAYERS.library));
        expect(order.indexOf(STYLE_USER_OVER_LAYER)).toBeGreaterThan(order.indexOf(STYLE_RULE_GROUP_LAYERS.element));
    });

    it('defaults, dedupes and validates layers', () => {
        expect(normalizeUserCssLayers(null)).toEqual(DEFAULT_USER_CSS_LAYERS);
        expect(
            normalizeUserCssLayers([
                { name: 'a' },
                { name: 'a', zone: 'above' },
                { name: 'bad name' },
                { name: 'b', zone: 'above' },
            ])
        ).toEqual([
            { name: 'a', zone: 'below' },
            { name: 'b', zone: 'above' },
        ]);
    });

    it('adds layers only linked libraries use at the lowest priority', () => {
        expect(
            resolveUserCssLayers(
                [{ name: 'mine', zone: 'below' }],
                [{ id: '1', selector: 'a', css: '', layer: 'theirs' }]
            )
        ).toEqual([
            { name: 'theirs', zone: 'below' },
            { name: 'mine', zone: 'below' },
        ]);
    });

    it('wraps each rule in its layer, ordered by layer then linked libraries first then order', () => {
        const { css, diagnostics } = compileUserStylesheet({
            ownLibraryId: 'own',
            layers: [
                { name: 'base', zone: 'below' },
                { name: 'components', zone: 'below' },
                { name: 'overrides', zone: 'above' },
            ],
            rules: [
                { id: 'r3', libraryId: 'own', selector: '.hidden', layer: 'overrides', css: 'display: none;' },
                {
                    id: 'r2',
                    libraryId: 'own',
                    selector: '.btn',
                    layer: 'components',
                    css: 'padding: 8px;\n&:hover {\n  color: red;\n}',
                    order: 1,
                },
                {
                    id: 'r1',
                    libraryId: 'linked',
                    selector: '.btn',
                    layer: 'components',
                    css: 'padding: 4px;',
                    order: 5,
                },
                { id: 'r0', libraryId: 'own', selector: 'a', layer: 'base', css: 'color: inherit;' },
            ],
        });
        expect(diagnostics).toEqual([]);
        expect(css).toBe(
            [
                `@layer ${STYLE_USER_LAYER} {\n    @layer base, components;\n}`,
                `@layer ${STYLE_USER_OVER_LAYER} {\n    @layer overrides;\n}`,
                `@layer ${STYLE_USER_LAYER}.base {\n    a {\n        color: inherit;\n    }\n}`,
                `@layer ${STYLE_USER_LAYER}.components {\n    .btn {\n        padding: 4px;\n    }\n}`,
                `@layer ${STYLE_USER_LAYER}.components {\n    .btn {\n        padding: 8px;\n        &:hover {\n          color: red;\n        }\n    }\n}`,
                `@layer ${STYLE_USER_OVER_LAYER}.overrides {\n    .hidden {\n        display: none;\n    }\n}`,
            ].join('\n\n') + '\n'
        );
    });

    it('accepts any selector and wrapping at-rules', () => {
        for (const selector of [
            '.card > a:first-child',
            ':root',
            '[data-x="{"]',
            '.a, .b:has(img)',
            '@keyframes fade',
            '@font-palette-values --brand',
            '@position-try --below',
            '@font-face',
            '@media print',
        ])
            expect(getUserCssRuleError({ selector, css: 'color: red;' })).toBeNull();
    });

    it('refuses rules that would escape their wrapper or change the stylesheet', () => {
        expect(getUserCssRuleError({ selector: '', css: '' })).toBe('The selector is empty.');
        expect(getUserCssRuleError({ selector: '.a { }', css: '' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '@import url(x)', css: '' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '@layer x', css: '' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '.a', css: 'color: red; } body { display: none;' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '.a', css: '&:hover { color: red;' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '.a', css: 'content: "}"; /* } */' })).toBeNull();
        expect(getUserCssRuleError({ selector: '.a', css: 'content: "unclosed;' })).not.toBeNull();
    });

    it('reads an unquoted url() as one token, like the browser', () => {
        expect(getUserCssRuleError({ selector: '.a', css: 'background: url(data:x{y});' })).toBeNull();
        expect(
            getUserCssRuleError({ selector: '.a', css: 'x: url({) url({) } } body { display: none' })
        ).not.toBeNull();
        // Any whitespace before the url, and only a url( that starts a name.
        expect(getUserCssRuleError({ selector: '.a', css: 'x: url(  {) } body { color: red }' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '.a', css: 'x: aurl({) {}' })).not.toBeNull();
        expect(getUserCssRuleError({ selector: '.a', css: 'background: url(   data:x{y}  );' })).toBeNull();
        // An escaped parenthesis does not end the url.
        expect(
            getUserCssRuleError({ selector: '.a', css: 'background: url(x\\){) } body { display: none }' })
        ).not.toBeNull();
    });

    it('tokenizes like the browser, so no body or selector escapes its wrapper', () => {
        const escapes = [
            'x: \\75 rl({{); } } .pwn{color:red}',
            'x: u\\72 l({{); } } .pwn{color:red}',
            'x: #url(a"b)c" ) } } .pwn{color:red} .y{ "',
            'x: @url(a"b)c" ) } } .pwn{color:red} .y{ "',
            'x: \u00e9url(a"b)c" ) } } .pwn{color:red} .y{ "',
            'x: \\31 url(a"b)c" ) } } .pwn{color:red} .y{ "',
            'x: url(\u00a0"a) } } .pwn{color:red} .y{ "',
            'x: "a\r} } .pwn{color:red} .y{ "',
            'x: f({) } .pwn{color:red}',
            'x: f(}) } .pwn{color:red} {',
        ];
        for (const css of escapes) expect(getUserCssRuleError({ selector: '.a', css }), css).not.toBeNull();
        expect(getUserCssRuleError({ selector: '.a "\r}} .pwn{color:red} .c{"', css: '' })).not.toBeNull();

        // NUL is a name code point for the browser.
        expect(
            getUserCssRuleError({ selector: '.a', css: 'x: \u0000url(a") x" ) } } .pwn{color:red} "' })
        ).not.toBeNull();

        const valid = [
            'background: url( "a.png" );',
            'background: URL(data:x{y});',
            'content: "\\"}"; grid-template-areas: "a b";',
            'width: calc(100% - var(--gap, 8px));',
            'background: image-set(url(a.png) 1x, url("b.png") 2x);',
            '&.md\\:flex { display: flex; }',
            '@media (min-width: 640px) { &:hover { color: red; } }',
            // A stray closer only breaks its declaration for the browser: the rule stays.
            'width: calc(100% - 10px)); color: red;',
            'grid-template-columns: [a] 1fr [b]]; color: red;',
            '--x: { a: b }; color: red;',
        ];
        for (const css of valid) expect(getUserCssRuleError({ selector: '.a', css }), css).toBeNull();
        for (const selector of ['.md\\:flex', '.w-1\\/2', '.\\31 0px', '[data-x="}"] > a', ':is(.a, .b)'])
            expect(getUserCssRuleError({ selector, css: '' }), selector).toBeNull();
    });

    it('reports invalid rules and leaves them out', () => {
        const { css, diagnostics } = compileUserStylesheet({ rules: [{ id: 'bad', selector: '.a', css: '}' }] });
        expect(diagnostics).toEqual([{ ruleId: 'bad', message: expect.any(String) }]);
        expect(css).not.toContain('.a');
    });
});

describe('on-demand layers', () => {
    it('reads the classes a selector requires, outside functional pseudo-classes and comments', () => {
        expect(getSelectorRequiredClasses('.btn')).toEqual([['btn']]);
        expect(getSelectorRequiredClasses('.card .title:hover, h2')).toEqual([['card', 'title'], []]);
        expect(getSelectorRequiredClasses('.a:not(.b) :is(.c, .d)')).toEqual([['a']]);
        expect(getSelectorRequiredClasses('[data-x=".y"], a.z')).toEqual([[], ['z']]);
        expect(getSelectorRequiredClasses('.md\\:flex, .\\31 0, .w-1\\/2')).toEqual([['md:flex'], ['10'], ['w-1/2']]);
        expect(getSelectorRequiredClasses('/* .legacy */ h1')).toEqual([[]]);
    });

    it('collects the classes of static and bound class attributes and presets, written in full', () => {
        const used = collectUsedClasses([
            { _state: { class: 'btn  [&>a]:flex\n!mt-2' } },
            { _state: { class: { code: "variables.big ? 'p-8 text-lg' : `p-4 ${variables.extra}`", __wwtype: 'f' } } },
            { _state: { class: { code: "`btn ${variables.on ? 'btn-on' : ''} ${a ? `t2` : 't3'}`", __wwtype: 'f' } } },
            { _state: { class: { en: 'lang-en', fr: 'lang-fr' } } },
            {
                _state: {
                    attributes: [
                        { name: 'Class', value: 'from-attribute' },
                        { name: 'id', value: 'not-a-class' },
                    ],
                },
            },
            { _state: { class: 'preset-class' }, subClasses: { sub: { _state: { class: 'sub-preset-class' } } } },
            { _state: {} },
            undefined,
            null,
        ]);
        for (const name of [
            'btn',
            '[&>a]:flex',
            '!mt-2',
            'p-8',
            'text-lg',
            'p-4',
            'btn-on',
            't2',
            't3',
            'lang-en',
            'lang-fr',
            'from-attribute',
            'preset-class',
            'sub-preset-class',
        ])
            expect(used.has(name), name).toBe(true);
        expect(used.has('not-a-class')).toBe(false);
    });

    it('keeps a rule when one selector of its list can match', () => {
        const used = new Set(['btn']);
        expect(isUserCssRuleUsed({ selector: '.btn' }, used)).toBe(true);
        expect(isUserCssRuleUsed({ selector: '.ghost' }, used)).toBe(false);
        expect(isUserCssRuleUsed({ selector: '.ghost, h1' }, used)).toBe(true);
        expect(isUserCssRuleUsed({ selector: '.btn .ghost' }, used)).toBe(false);
        expect(isUserCssRuleUsed({ selector: ':not(.ghost)' }, used)).toBe(true);
        expect(isUserCssRuleUsed({ selector: '@font-face' }, used)).toBe(true);
    });

    it('leaves out the unused rules of on-demand layers only, and only when usage is given', () => {
        const layers = [
            { name: 'utilities', zone: 'below', onDemand: true },
            { name: 'components', zone: 'below' },
        ];
        const rules = [
            { id: 'used', selector: '.p-4', layer: 'utilities', css: 'padding: 16px;' },
            { id: 'unused', selector: '.p-8', layer: 'utilities', css: 'padding: 32px;' },
            { id: 'normal', selector: '.unused-card', layer: 'components', css: 'color: red;' },
        ];
        const pruned = compileUserStylesheet({ rules, layers, usedClasses: new Set(['p-4']) });
        expect(pruned.css).toContain('.p-4');
        expect(pruned.css).not.toContain('.p-8');
        expect(pruned.css).toContain('.unused-card');
        expect(pruned.unusedRuleIds).toEqual(['unused']);
        expect(compileUserStylesheet({ rules, layers }).css).toContain('.p-8');
        expect(
            normalizeUserCssLayers([
                { name: 'a', onDemand: true },
                { name: 'b', onDemand: 'yes' },
            ])
        ).toEqual([
            { name: 'a', zone: 'below', onDemand: true },
            { name: 'b', zone: 'below' },
        ]);
    });
});
