import { describe, expect, it } from 'vitest';

import { createStringStyleSheetAdapter, createStyleCompiler, STYLE_RUNTIME_DISPLAY_VISIBILITY } from './index';
import { createReader, type TestSourceData } from './styleCompiler.testUtils';

const TABLET_RANGE = '@media (min-width: 768px) and (max-width: 991px)';
const MOBILE_RANGE = '@media (max-width: 767px)';
const RELEASE = `${STYLE_RUNTIME_DISPLAY_VISIBILITY}: initial !important;`;
const formula = (code: string) => ({ code, __wwtype: 'f' });

/** The CSS of one element whose display is set per breakpoint, and the media blocks that release its gate. */
function compileDisplay(styles: Record<string, Record<string, unknown>>) {
    const element: TestSourceData = { uid: 'element', styles: { base: styles } };
    const run = createStyleCompiler().compileStylesheet({
        scope: { elementUids: ['element'], sectionUids: [], libraryComponentIds: [] },
        reader: createReader({ elements: { element } }),
        stylesheet: createStringStyleSheetAdapter(),
    });
    const css = run.result as string;
    run.stop();
    const releasedIn = (range: string) => {
        let from = css.indexOf(range);
        while (from !== -1) {
            const block = css.slice(from, css.indexOf('}', css.indexOf('{', css.indexOf('{', from) + 1)) + 1);
            if (block.includes(RELEASE)) return true;
            from = css.indexOf(range, from + range.length);
        }
        return false;
    };
    return { css, tablet: releasedIn(TABLET_RANGE), mobile: releasedIn(MOBILE_RANGE) };
}

describe('display gate release', () => {
    it('releases the gate of a desktop formula on a tablet with a fixed display, and on the mobile under it', () => {
        const result = compileDisplay({ default: { display: formula("'none'") }, tablet: { display: 'flex' } });

        expect(result.tablet).toBe(true);
        expect(result.mobile).toBe(true);
    });

    it('releases it on a mobile with its own fixed display too', () => {
        const result = compileDisplay({
            default: { display: formula("'none'") },
            tablet: { display: 'flex' },
            mobile: { display: 'none' },
        });

        expect(result.tablet).toBe(true);
        expect(result.mobile).toBe(true);
    });

    it('releases it under a grid display as well', () => {
        const result = compileDisplay({
            default: { display: formula("variables['show'] ? 'grid' : 'none'") },
            tablet: { display: 'grid' },
        });

        expect(result.tablet).toBe(true);
        expect(result.mobile).toBe(true);
    });

    it('keeps the gate where no narrower breakpoint sets its own display', () => {
        const result = compileDisplay({ default: { display: formula("'none'") } });

        expect(result.css).not.toContain(STYLE_RUNTIME_DISPLAY_VISIBILITY);
    });

    it('keeps the gate of a formula on the tablet itself', () => {
        const result = compileDisplay({ default: { display: 'none' }, tablet: { display: formula("'flex'") } });

        expect(result.css).not.toContain(STYLE_RUNTIME_DISPLAY_VISIBILITY);
    });

    it('keeps the gate of a mobile formula under a fixed tablet display', () => {
        const result = compileDisplay({
            default: { display: formula("'none'") },
            tablet: { display: 'flex' },
            mobile: { display: formula("'none'") },
        });

        expect(result.tablet).toBe(true);
        expect(result.mobile).toBe(false);
    });

    it('keeps the gate on a breakpoint whose display is cleared', () => {
        const result = compileDisplay({ default: { display: formula("'none'") }, tablet: { display: '' } });

        expect(result.css).not.toContain(STYLE_RUNTIME_DISPLAY_VISIBILITY);
    });

    it('emits nothing when no breakpoint binds its display', () => {
        const result = compileDisplay({ default: { display: 'flex' }, tablet: { display: 'none' } });

        expect(result.css).not.toContain(STYLE_RUNTIME_DISPLAY_VISIBILITY);
    });
});
