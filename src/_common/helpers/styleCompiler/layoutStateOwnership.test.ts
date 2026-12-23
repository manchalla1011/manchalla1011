import { describe, expect, it } from 'vitest';
import { createStyleCompiler, createStringStyleSheetAdapter } from './index';
import { getStateRuleSelectors } from './states';
import { createReader, type TestSourceData } from './styleCompiler.testUtils';
import type { StyleCompilerMode, StyleSurface } from './types';

const owner = '.ww-e-sZWxlbWVudEE';
const internalLayout = '[data-ww-ls~="sZWxlbWVudEE"]';
const layoutSurface: StyleSurface = {
    key: 'elementA-layout',
    kind: 'element-layout',
    selector: `${owner}.ww-layout, ${owner} ${internalLayout}`,
    runtimeScopeSelector: owner,
    group: 'element',
};

function compile(element: TestSourceData, classes = {}, mode: StyleCompilerMode = 'static') {
    return createStyleCompiler().compileStylesheet({
        mode,
        scope: { elementUids: ['elementA'], sectionUids: [], libraryComponentIds: [] },
        reader: createReader({ elements: { elementA: element }, classes }),
        stylesheet: createStringStyleSheetAdapter(),
    }).result;
}

describe('layout state ownership', () => {
    for (const mode of ['static', 'editor'] as const) {
        it(`applies a custom-state class to the owner and its internal layout in ${mode} mode`, () => {
            const css = compile(
                {
                    uid: 'elementA',
                    capabilities: { inherits: ['ww-layout'] },
                    stateNames: ['open'],
                    classIds: { open: ['openClass'] },
                    styles: { base: { default: { display: 'flex' } } },
                },
                {
                    openClass: {
                        uid: 'openClass',
                        content: {
                            base: {
                                default: { '_ww-layout_justifyContent': 'center' },
                                mobile: { '_ww-layout_justifyContent': 'end' },
                            },
                        },
                    },
                },
                mode
            );
            expect(css).toContain(`${owner}.ww-layout:where([data-ww-states~="open"])`);
            expect(css).toContain(`${owner}:where([data-ww-states~="open"]) ${internalLayout}`);
            expect(css).not.toContain(`${internalLayout}:where([data-ww-states`);
            expect(css).toContain('justify-content: center;');
            expect(css.slice(css.indexOf('@media'))).toContain('justify-content: end;');
            if (mode === 'editor') {
                expect(css).toContain(`${owner}:where([data-ww-forced-states~="open"]) ${internalLayout}`);
            } else {
                expect(css).not.toContain('data-ww-forced-states');
            }
        });
    }

    it('preserves native pseudo-class selectors while forcing editor states on the owner', () => {
        const source = createReader({ elements: { elementA: { uid: 'elementA' } } }).element('elementA')!;
        for (const [id, pseudoClass] of [
            ['_wwHover', ':hover'],
            ['_wwFocus', ':focus-within'],
            ['_wwFocusVisible', ':focus-visible'],
        ]) {
            const selectors = getStateRuleSelectors({
                state: { id, label: id },
                surface: layoutSurface,
                source,
                mode: 'editor',
            }).selector!;
            expect(selectors).toContain(`${internalLayout}:where(${pseudoClass})`);
            expect(selectors).not.toContain('data-ww-states');
            expect(selectors).toContain(`${owner}:where([data-ww-forced-states~="${id}"]) ${internalLayout}`);
        }
    });

    it('keeps the state condition when a layout target omits its runtime scope selector', () => {
        const source = createReader({ elements: { elementA: { uid: 'elementA' } } }).element('elementA')!;
        const selectors = getStateRuleSelectors({
            state: { id: 'open', label: 'Open' },
            surface: { ...layoutSurface, selector: internalLayout },
            source,
            mode: 'editor',
        }).selector!;

        expect(selectors.split(',').map(selector => selector.trim())).toEqual([
            `${internalLayout}:where([data-ww-states~="open"])`,
            `${internalLayout}:where([data-ww-forced-states~="open"])`,
        ]);
    });

    it('preserves configured descendant and pseudo-element targets', () => {
        const source = createReader({ elements: { elementA: { uid: 'elementA' } } }).element('elementA')!;
        for (const selector of ['& > .label', '&::before']) {
            const selectors = getStateRuleSelectors({
                state: { id: 'custom', label: 'Custom', selectors: [selector] },
                surface: layoutSurface,
                source,
                mode: 'static',
            }).selector!;
            expect(selectors).toContain(selector.replace('&', `${owner} ${internalLayout}`));
            expect(selectors).toContain(`${owner}:where([data-ww-states~="custom"]) ${internalLayout}`);
        }
    });

    it('keeps grid align-items values inactive while retaining flex class alignment', () => {
        const classes = {
            shared: {
                uid: 'shared',
                content: {
                    base: {
                        default: { '_ww-layout_alignItems': 'center' },
                        mobile: { '_ww-layout_alignItems': 'end' },
                    },
                },
            },
        };
        const element = { uid: 'elementA', capabilities: { inherits: ['ww-layout'] }, classIds: { base: ['shared'] } };
        const grid = compile({ ...element, styles: { base: { default: { display: 'grid' } } } }, classes);
        const flex = compile({ ...element, styles: { base: { default: { display: 'flex' } } } }, classes);
        expect(grid).not.toContain('align-items:');
        expect(flex).toContain('align-items: center;');
        expect(flex).toContain('align-items: end;');
    });

    it.each(['fixed', 'absolute'])('preserves automatic section-root sizing for %s elements', position => {
        const css = compile({
            uid: 'elementA',
            isDirectSectionChild: true,
            styles: { base: { default: { position, top: '0px', right: '0px', bottom: '0px', left: '0px' } } },
        });
        expect(css).toContain('width: var(--ww-section-root-auto-width, revert-layer);');
        expect(css).toContain('align-self: var(--ww-section-root-auto-align, unset);');
        expect(css).not.toContain('--ww-section-root-auto-width: initial;');
        expect(css).not.toContain('--ww-section-root-auto-align: initial;');
    });
});
