import { createSSRApp, defineComponent, h, provide, reactive, ref } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/_front/use/useElementLocalContext', () => ({ useRegisterElementLocalContext: vi.fn() }));
vi.mock('@/_common/helpers/component/component.js', () => ({ getComponentLabel: vi.fn() }));

// @ts-expect-error Vitest strips published code for the editor target.
import wwElementService from './wwElement.js?ww-target=editor';

describe('wwElement public layout compatibility helper', () => {
    it('renders the provided legacy layout values for coded component roots', async () => {
        const Consumer = defineComponent({
            setup() {
                const style = wwElementService.useLayoutStyle();
                return () => h('div', { style: style.value });
            },
        });
        const app = createSSRApp({
            setup() {
                provide(
                    'componentContent',
                    reactive({
                        '_ww-layout_flexDirection': 'row',
                        '_ww-layout_justifyContent': 'space-between',
                        '_ww-layout_reverse': true,
                    })
                );
                provide('componentLayoutRuntime', {
                    inheritsLayout: true,
                    display: () => 'flex',
                    textAlign: () => undefined,
                    rawDisplay: () => 'flex',
                    displayValue: () => 'flex',
                    rawTextAlign: () => undefined,
                });
                return () => h(Consumer, { class: 'ww-element' });
            },
        });

        const html = await renderToString(app);

        expect(html).toContain('style="display:flex;flex-direction:row-reverse;justify-content:space-between;"');
    });

    it('does not force legacy fill height on the coded element root', async () => {
        const Consumer = defineComponent({
            setup() {
                const style = wwElementService.useLayoutStyle();
                return () => h('div', { style: style.value });
            },
        });
        const app = createSSRApp({
            setup() {
                provide('componentContent', reactive({}));
                provide('componentLayoutRuntime', {
                    inheritsLayout: true,
                    display: () => 'block',
                    textAlign: () => 'center',
                    rawDisplay: () => 'block',
                    displayValue: () => 'block',
                    rawTextAlign: () => 'center',
                });
                return () => h(Consumer, { class: 'ww-element' });
            },
        });

        const html = await renderToString(app);

        expect(html).toContain('style="display:block;text-align:center;"');
        expect(html).not.toContain('height:100%');
    });
});

describe('element links in Preview', () => {
    const click = async (href: string, anchors: Record<string, unknown>, targetBlank = false, blocked = false) => {
        const scrollIntoView = vi.fn();
        const scrollTop = vi.fn();
        const tab = { opener: {} };
        const open = vi.fn(() => (blocked ? null : tab));
        const notify = vi.fn();
        const emit = vi.fn();
        const globals = globalThis as any;
        const before = { window: globals.window, wwLib: globals.wwLib };
        globals.window = { open, location: '' };
        globals.wwLib = {
            $emit: emit,
            editor: { isolatedCanvas: true },
            wwNotification: { open: notify },
            editorUXStore: { isEditing: { value: false } },
            getFrontDocument: () => ({ getElementById: (id: string) => anchors[id] || null }),
            getFrontWindow: () => ({ scroll: scrollTop, open }),
            wwApp: { scrollIntoView },
            store: {
                websiteData: {
                    page: { id: 'page' },
                    designInfo: { publishedHost: 'shop.example.test', publishedBaseHref: 'app' },
                },
                data: {},
                front: {},
            },
            globalContext: { pageParameters: {}, browser: { url: 'https://editor.test/qa/deep/links/' } },
        };
        try {
            let link: any;
            const Consumer = defineComponent({
                setup() {
                    link = wwElementService.useLink({ forcedLinkRef: ref({ type: 'external', href, targetBlank }) });
                    return () => h('div');
                },
            });
            await renderToString(createSSRApp(Consumer));
            link.properties.value.onClick({ stopPropagation: vi.fn() });
        } finally {
            globals.window = before.window;
            globals.wwLib = before.wwLib;
        }
        return { scrollIntoView, scrollTop, open, notify, emit, tab };
    };

    it('scrolls to the element that has this id, as the published app does, and opens nothing', async () => {
        const pricing = { id: 'pricing' };
        const { scrollIntoView, open } = await click('#pricing', { pricing });
        expect(scrollIntoView).toHaveBeenCalledWith(pricing);
        expect(open).not.toHaveBeenCalled();
    });

    it('goes back to the top for `#` alone, and does nothing for an id the page does not have', async () => {
        const top = await click('#', {});
        expect(top.scrollTop).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'smooth' });
        const unknown = await click('#nowhere', {});
        expect(unknown.scrollIntoView).not.toHaveBeenCalled();
        expect(unknown.scrollTop).not.toHaveBeenCalled();
        expect(unknown.open).not.toHaveBeenCalled();
    });

    it.each([false, true])('uses the public page and the Preview tab policy (targetBlank %s)', async targetBlank => {
        const { open, notify, tab } = await click('page-two', {}, targetBlank);
        expect(open).toHaveBeenCalledExactlyOnceWith('https://shop.example.test/app/qa/deep/links/page-two', '_blank');
        expect(tab.opener).toBeNull();
        expect(notify).toHaveBeenCalledTimes(targetBlank ? 0 : 1);
    });

    it.each([
        // Routed under the Base Tag (`app`) with a trailing slash on the path. The published app appends the slash
        // after the query or hash (`?tab=1/`); Preview keeps the query and hash intact.
        ['/page-two', 'https://shop.example.test/app/page-two/'],
        ['/page-two?tab=1#top', 'https://shop.example.test/app/page-two/?tab=1#top'],
        ['//other.test/page', 'https://other.test/page'],
        ['https://weweb.io', 'https://weweb.io/'],
        ['#x', 'https://shop.example.test/app/qa/deep/links/app#x'],
    ])('offers the resolved destination for a blocked new tab to %s', async (href, expected) => {
        const { open, emit, notify } = await click(href, {}, true, true);
        expect(open).toHaveBeenCalledExactlyOnceWith(expected, '_blank');
        expect(emit).toHaveBeenCalledWith('canvas:externalLink', new URL(expected));
        expect(notify).not.toHaveBeenCalled();
    });
});
