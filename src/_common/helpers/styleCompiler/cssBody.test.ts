import { describe, expect, it } from 'vitest';

import {
    getCssContextBody,
    getCssContextDeclarations,
    listCssContexts,
    parseCssBody,
    setCssDeclaration,
} from './cssBody';

const body = `padding: 12px 20px;
mask-image: linear-gradient(#000, transparent); /* kept */
color: red;

&:hover {
  color: blue;
}

@media (max-width: 991px) {
  padding: 8px;
  &:hover {
    color: green;
  }
}`;

describe('css body', () => {
    it('parses declarations and nested blocks, strings and comments included', () => {
        const nodes = parseCssBody('content: "a;}"; /* x; } */ color: red;\n&:hover { color: blue; }');
        expect(
            nodes.map(node => (node.type === 'declaration' ? `${node.property}=${node.value}` : node.prelude))
        ).toEqual(['content="a;}"', 'color=red', '&:hover']);
    });

    it('reads the declarations of a context', () => {
        expect(getCssContextDeclarations(body).map(d => `${d.property}: ${d.value}`)).toEqual([
            'padding: 12px 20px',
            'mask-image: linear-gradient(#000, transparent)',
            'color: red',
        ]);
        expect(getCssContextDeclarations(body, ['@media (max-width:  991px)', '&:hover'])[0].value).toBe('green');
        expect(getCssContextBody(body, ['&:focus'])).toBeNull();
        expect(listCssContexts(body)).toEqual([
            ['&:hover'],
            ['@media (max-width: 991px)'],
            ['@media (max-width: 991px)', '&:hover'],
        ]);
    });

    it('replaces a declaration in place and keeps everything else', () => {
        const next = setCssDeclaration(body, [], 'color', 'purple');
        expect(next).toBe(body.replace('color: red;', 'color: purple;'));
    });

    it('adds a declaration after the last one, before nested blocks', () => {
        const next = setCssDeclaration(body, [], 'gap', '4px');
        expect(next).toContain('color: red;\ngap: 4px;\n\n&:hover');
    });

    it('removes a declaration, and a nested block it empties', () => {
        expect(setCssDeclaration(body, [], 'mask-image', '')).not.toContain('mask-image');
        const next = setCssDeclaration(body, ['&:hover'], 'color', null);
        expect(next).not.toContain('color: blue');
        expect(getCssContextBody(next, ['&:hover'])).toBeNull();
        expect(next).toContain('@media (max-width: 991px)');
    });

    it('creates the nested blocks of a new context', () => {
        const next = setCssDeclaration(
            'color: red;',
            ['@media (max-width: 767px)', '&:focus-visible'],
            'outline',
            '2px solid'
        );
        expect(next).toBe(
            'color: red;\n\n@media (max-width: 767px) {\n  &:focus-visible {\n    outline: 2px solid;\n  }\n}'
        );
        expect(getCssContextDeclarations(next, ['@media (max-width: 767px)', '&:focus-visible'])[0].value).toBe(
            '2px solid'
        );
    });

    it('keeps !important and custom property names', () => {
        const next = setCssDeclaration('display: none !important;\n--Brand: red;', [], 'display', 'block');
        expect(next).toContain('display: block !important;');
        expect(setCssDeclaration(next, [], '--Brand', 'blue')).toContain('--Brand: blue;');
    });

    it('collapses duplicates to the declaration that wins', () => {
        expect(setCssDeclaration('color: red;\ncolor: blue;', [], 'color', 'green')).toBe('color: green;');
    });

    it('keeps a custom property whose value holds braces as a declaration', () => {
        const body = '--x: { a: b };\ncolor: red;';
        expect(listCssContexts(body)).toEqual([]);
        expect(getCssContextDeclarations(body).map(d => `${d.property}=${d.value}`)).toEqual([
            '--x={ a: b }',
            'color=red',
        ]);
        expect(setCssDeclaration(body, [], '--x', '{ c: d }')).toBe('--x: { c: d };\ncolor: red;');
        // Non-ASCII and escaped names too.
        expect(listCssContexts('--é: {a};\n--\\31 x: {b};\n&:hover { color: red; }')).toEqual([['&:hover']]);
    });

    it('handles a body without a final semicolon', () => {
        expect(setCssDeclaration('color: red', [], 'gap', '2px')).toBe('color: red;\ngap: 2px;');
        expect(setCssDeclaration('color: red', [], 'color', 'blue')).toBe('color: blue;');
    });
});
