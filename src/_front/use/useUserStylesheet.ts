import { computed, onBeforeUnmount, watchEffect } from 'vue';

import { collectUsedClasses, compileUserStylesheet, normalizeUserCssLayers } from '@/_common/helpers/styleCompiler';

const USER_STYLESHEET_ATTRIBUTE = 'data-ww-user-stylesheet';

/**
 * Writes the libraries' CSS rules (`userStylesheet.ts`) into the canvas document, kept in sync with the editor store.
 * Published apps link the same CSS, compiled by the publisher. The rules of on-demand layers are emitted once an
 * element uses their classes, as the publisher does.
 */
export function useUserStylesheet() {
    let styleElement: HTMLStyleElement | null = null;

    // The classes of the loaded elements, sections (library component elements included) and presets: collected
    // apart from the rules, so editing a rule does not walk every element again.
    const layers = computed(() => normalizeUserCssLayers(wwLib.store.libraries?.library?.cssLayers ?? null));
    const usedClasses = computed(() => {
        if (!layers.value.some(layer => layer.onDemand)) return undefined;
        const data = wwLib.store.websiteData;
        return collectUsedClasses([
            ...Object.values(data.wwObjects || {}),
            ...Object.values(data.sections || {}),
            ...Object.values(wwLib.store.libraries?.classes || {}),
        ]);
    });

    const stop = watchEffect(() => {
        const libraries = wwLib.store.libraries;
        if (!libraries) return;
        const { css } = compileUserStylesheet({
            rules: Object.values(libraries.cssRules || {}),
            layers: libraries.library?.cssLayers,
            ownLibraryId: libraries.library?.id,
            usedClasses: usedClasses.value,
        });
        const doc: Document = wwLib.getFrontDocument?.() || document;
        if (!styleElement || styleElement.ownerDocument !== doc || !styleElement.isConnected) {
            styleElement?.remove();
            styleElement = doc.createElement('style');
            styleElement.setAttribute(USER_STYLESHEET_ATTRIBUTE, '');
            doc.head.appendChild(styleElement);
        }
        // Text, not HTML: the CSS cannot end the style element.
        if (styleElement.textContent !== css) styleElement.textContent = css;
    });

    onBeforeUnmount(() => {
        stop();
        styleElement?.remove();
        styleElement = null;
    });
}
