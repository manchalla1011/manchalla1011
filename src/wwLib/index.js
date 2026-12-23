import emitter from 'tiny-emitter/instance';
import { shallowReactive } from 'vue';
import services from './services/index.js';
import { pageSanitizer } from './pageSanitizer.js';

 /* wwFront:start */
// eslint-disable-next-line no-undef
;
// The token maps of the newer types: `typeof` keeps an empty map when a publisher older than this code leaves the
// placeholder in place.
// eslint-disable-next-line no-undef
const LIBRARY_RADIUS = typeof {"938bf2c3-8417-4243-9803-203ae8d04d01":"6px","0375de0e-1123-4b7c-a1bf-ef75dece78d1":"10px","546d34b3-4990-433a-848d-1ba4ec45ec8c":"14px","6df30e4d-cb15-48c7-9845-db90daed5265":"999px"} === 'undefined' ? {} : {"938bf2c3-8417-4243-9803-203ae8d04d01":"6px","0375de0e-1123-4b7c-a1bf-ef75dece78d1":"10px","546d34b3-4990-433a-848d-1ba4ec45ec8c":"14px","6df30e4d-cb15-48c7-9845-db90daed5265":"999px"};
// eslint-disable-next-line no-undef
const LIBRARY_SHADOWS = typeof {"1a85e28d-993c-4756-af33-939bee381537":"0 1px 2px var(--cd61d231-d179-41f5-99e5-23d8be79cd22,#00000040), 0 8px 24px var(--c300413e-fc88-4f48-96a0-bd7c95ef1f7b,#00000070)","6099918b-df90-4868-8bb3-387676cd86ff":"0 12px 32px var(--c300413e-fc88-4f48-96a0-bd7c95ef1f7b,#00000070), 0 2px 6px var(--cd61d231-d179-41f5-99e5-23d8be79cd22,#00000040)"} === 'undefined' ? {} : {"1a85e28d-993c-4756-af33-939bee381537":"0 1px 2px var(--cd61d231-d179-41f5-99e5-23d8be79cd22,#00000040), 0 8px 24px var(--c300413e-fc88-4f48-96a0-bd7c95ef1f7b,#00000070)","6099918b-df90-4868-8bb3-387676cd86ff":"0 12px 32px var(--c300413e-fc88-4f48-96a0-bd7c95ef1f7b,#00000070), 0 2px 6px var(--cd61d231-d179-41f5-99e5-23d8be79cd22,#00000040)"};
// eslint-disable-next-line no-undef
const LIBRARY_BORDERS = typeof {"2607b0f2-6654-4c9c-90ab-8e8bb47ac169":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--571bf6e7-8d8c-4828-b1d3-aab1702a6419,#14B8A6)","0eb41683-3acc-4fcf-a710-71f8dda9b18c":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--ef27f306-5202-4746-b976-323597e27725,#1E3250)","fada1325-9059-4fda-8648-1200472227e8":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--9ea9d5f8-6b3f-4cb7-ba8d-05c16a074379,#2B466E)","8ffca78f-ac33-443f-888d-89b5b7f41ba5":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--cca6b96c-0965-47a0-9838-7c93dd8a0ff3,#EF4444)"} === 'undefined' ? {} : {"2607b0f2-6654-4c9c-90ab-8e8bb47ac169":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--571bf6e7-8d8c-4828-b1d3-aab1702a6419,#14B8A6)","0eb41683-3acc-4fcf-a710-71f8dda9b18c":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--ef27f306-5202-4746-b976-323597e27725,#1E3250)","fada1325-9059-4fda-8648-1200472227e8":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--9ea9d5f8-6b3f-4cb7-ba8d-05c16a074379,#2B466E)","8ffca78f-ac33-443f-888d-89b5b7f41ba5":"var(--2361800b-bf07-4df4-8faa-6a01d0b1146d,1px) solid var(--cca6b96c-0965-47a0-9838-7c93dd8a0ff3,#EF4444)"};
/* wwFront:end */

import { computed, reactive } from 'vue';

import { getRuntimeEnvironment } from '@/helpers/frontEnv.js';

import { createEnvironmentVariablesContext } from './services/environmentVariables';
import { createStoreRegistry } from '@/pinia/storeRegistry';
import { disposePinia } from 'pinia';

let runtimeActivationError;

export default {
    // Components can mount before a plugin bundle finishes loading.
    wwPlugins: shallowReactive({}),
    /** @type {import('@/pinia/storeRegistry').StoreRegistry} */
    store: undefined,
    /** @internal Install native store references for this application instance. */
    initializeStores(pinia) {
        this.$pinia = pinia;
        this.store = createStoreRegistry(pinia);
    },
    /** @internal Dispose the runtime after its pending operations have completed. */
    disposeStores() {
         if (this.$pinia) disposePinia(this.$pinia);
        this.$pinia = undefined;
        this.store = undefined;
    },
    ...services,
     $on(event, fn) {
        emitter.on(event, fn);
    },
    $once(event, fn) {
        emitter.once(event, fn);
    },
    $emit(event, ...args) {
        if (!event) {
            return;
        }
        emitter.emit(event, ...args);
    },
    $off(event, fn) {
        emitter.off(event, fn);
    },
     front: {},
    $focus: null,
    env: process.env.NODE_ENV,
    runtimeActivated: false,
    async initFront({ router, store, staticRendering = false }) {
        this.front.router = router;
        /* wwFront:start */
        this.$store = store;
        /* wwFront:end */

        //Init services
        this.wwLog.init();

        /* wwFront:start */
        await this.wwWebsiteData.init();
        /* wwFront:end */
        this.wwLang.init(router);

        /* wwFront:start */
        // eslint-disable-next-line no-undef
        ;
        /* wwFront:end */

 
        if (!staticRendering) this.activateRuntime();
    },
    activateRuntime() {
        if (this.runtimeActivated) return;
        if (runtimeActivationError) throw runtimeActivationError;

        try {
            void this.wwPluginHelper.activatePlugins();
            services.scrollStore.start();
            services.keyboardEventStore.start();
            services.pwaStore.start();
            this.runtimeActivated = true;
        } catch (error) {
            runtimeActivationError = error;
            throw error;
        }
    },
     // TODO: Verify with Alexis, still uses wwImageMultiLang
    /** @PUBLIC_API The active responsive breakpoint name. */
    get currentBreakpoint() {
        return wwLib.store.front.activeScreenSize;
    },
    /** @PUBLIC_API Reactive breakpoint definitions. */
    get breakpoints() {
        return wwLib.store.front.screenSizes;
    },
    /** @PUBLIC_API Historical method retained for distributed components. */
    getCurrentBreakpoint() {
        return wwLib.currentBreakpoint;
    },
    /** @PUBLIC_API Reactive definitions of the project's responsive breakpoints. */
    getBreakpoints() {
        return wwLib.breakpoints;
    },
    getResponsiveStyleProp({ style, uid, states = [], prop }) {
        if (!style && uid) {
            const wwObject = wwLib.store.websiteData.wwObjects[uid];
            if (!wwObject) return '';
            style = (wwObject._state || {}).style || {};
        }

        const screenSizes = wwLib.store.front.screenSizes;
        const screenSize = wwLib.store.front.activeScreenSize;

        let value = '';

        for (const media in screenSizes) {
            if (style[media] && typeof style[media][prop] !== 'undefined') {
                value = style[media][prop];
            }
            if (media === screenSize) {
                break;
            }
        }
        for (const state of states) {
            for (const media in screenSizes) {
                if (style[`${state}_${media}`] && style[`${state}_${media}`][prop]) {
                    value = style[`${state}_${media}`][prop];
                }
                if (media === screenSize) {
                    break;
                }
            }
        }

        return value;
    },
    globalContext: reactive({
        auth: computed(() => {
            const backAuthStore = wwLib.store.backAuth;
            return {
                user: backAuthStore.user,
                session: backAuthStore.session,
                isAuthenticated: backAuthStore.isAuthenticated,
            };
        }),
        env: computed(() => {
            const envVariablesStore = wwLib.store.envVariables;
            let env = wwLib.getEnvironment();
            if (env === 'preview') env = 'production';
            return createEnvironmentVariablesContext(Object.values(envVariablesStore.values), env);
        }),
        tableViews: computed(() => {
            const backTableViewsStore = wwLib.store.backTableViews;
            return backTableViewsStore?.data;
        }),
        page: computed(() => {
            const page = wwLib.store.websiteData.page;
            if (!page) return {};
            else if (!page.cmsDataSetPath) return { ...pageSanitizer(page) };
            return { ...pageSanitizer(page), data: wwLib.store.data.pageCollectionData };
        }),
        pageParameters: computed(() => {
            const pageParameters = Object.values(wwLib.store.data.pageParameterVariables);
            const pageParametersValueMap = {};
            for (const pageParameter of pageParameters) pageParametersValueMap[pageParameter.id] = pageParameter.value;
            return pageParametersValueMap;
        }),
        pages: computed(() => {
            const pages = wwLib.store.websiteData.pages;
            const pagesValueMap = {};
            for (const page of pages) pagesValueMap[page.id] = pageSanitizer(page);
            return pagesValueMap;
        }),
        colors: computed(() => {
            const theme = wwLib.store.front.resolvedTheme;
             /* wwFront:start */
            // eslint-disable-next-line no-unreachable, no-undef
            return theme === 'dark' ? {"85b21d60-cabe-41f2-a427-20532fde2b69":"#07111F","3d92ac76-ee5c-4246-9e29-ec6404e22724":"#0A1628","99f9bcb6-d4e9-4abc-bbc3-0692c0276b45":"#0F1D32","c9d1f425-7fb2-45fc-9524-efb52463188b":"#162742","74b53f32-a409-4b5f-8745-ff178e4eff31":"#0B1626","ef27f306-5202-4746-b976-323597e27725":"#1E3250","9ea9d5f8-6b3f-4cb7-ba8d-05c16a074379":"#2B466E","5018ead9-dac6-4440-ba05-60fd223b842a":"#F8FAFC","0c498ef1-012b-4465-836d-96ada5f3836b":"#94A3B8","83a76b73-06c5-4ae8-8b2e-c42db3ad2588":"#64748B","571bf6e7-8d8c-4828-b1d3-aab1702a6419":"#14B8A6","3d7e2aa6-01e7-4fcd-9aee-987a2d69c99b":"#0D9488","fdfb1cf2-c03d-48ba-88ec-7b3ac1a26fad":"#0D948826","7306a952-a892-46c6-a47a-70df36e597dc":"#3B82F6","dd644eee-9252-4290-b1a8-c5f14e96e062":"#3B82F626","784073af-46c2-434c-a698-f0b7e029a7bc":"#22C55E","f80a2020-b10a-47ca-b3d3-6d5e918875d5":"#22C55E22","bfa05c01-69b8-4f60-b3fc-5272e04a1f8c":"#F59E0B","abca591c-872f-4811-8605-a789da95964e":"#F59E0B22","cca6b96c-0965-47a0-9838-7c93dd8a0ff3":"#EF4444","ad6a776a-7f21-4014-b58c-454d402b6d8e":"#EF444424","d2aad7d1-8aec-4860-8c74-489478f7e120":"#04121C","cd61d231-d179-41f5-99e5-23d8be79cd22":"#00000040","c300413e-fc88-4f48-96a0-bd7c95ef1f7b":"#00000070","841a81af-3807-43ea-a036-fbee2c9a931a":"#E4E4E7","838e1ac3-0317-4a19-97f6-0c9c71021016":"#A1A1AA","7569c118-7602-4a7c-a29c-6233ed400a19":"#FAFAFA","cea69154-acb6-44ce-81b7-9642c74f451c":"#09090B","8e9f67e2-5bf2-4dab-ba55-f032ff136bea":"#18181B","3325a29f-bf40-42db-ae93-a07dce8b9574":"#27272A","4780ccee-2e76-4787-aed9-6e1cb19b6392":"#FAFAFA"} : {"85b21d60-cabe-41f2-a427-20532fde2b69":"#F1F5F9","3d92ac76-ee5c-4246-9e29-ec6404e22724":"#0F1E36","99f9bcb6-d4e9-4abc-bbc3-0692c0276b45":"#FFFFFF","c9d1f425-7fb2-45fc-9524-efb52463188b":"#F8FAFC","74b53f32-a409-4b5f-8745-ff178e4eff31":"#FFFFFF","ef27f306-5202-4746-b976-323597e27725":"#E2E8F0","9ea9d5f8-6b3f-4cb7-ba8d-05c16a074379":"#CBD5E1","5018ead9-dac6-4440-ba05-60fd223b842a":"#0F172A","0c498ef1-012b-4465-836d-96ada5f3836b":"#475569","83a76b73-06c5-4ae8-8b2e-c42db3ad2588":"#94A3B8","571bf6e7-8d8c-4828-b1d3-aab1702a6419":"#0D9488","3d7e2aa6-01e7-4fcd-9aee-987a2d69c99b":"#0F766E","fdfb1cf2-c03d-48ba-88ec-7b3ac1a26fad":"#14B8A61F","7306a952-a892-46c6-a47a-70df36e597dc":"#2563EB","dd644eee-9252-4290-b1a8-c5f14e96e062":"#3B82F61A","784073af-46c2-434c-a698-f0b7e029a7bc":"#16A34A","f80a2020-b10a-47ca-b3d3-6d5e918875d5":"#22C55E1A","bfa05c01-69b8-4f60-b3fc-5272e04a1f8c":"#D97706","abca591c-872f-4811-8605-a789da95964e":"#F59E0B1A","cca6b96c-0965-47a0-9838-7c93dd8a0ff3":"#DC2626","ad6a776a-7f21-4014-b58c-454d402b6d8e":"#EF44441A","d2aad7d1-8aec-4860-8c74-489478f7e120":"#FFFFFF","cd61d231-d179-41f5-99e5-23d8be79cd22":"#0F172A12","c300413e-fc88-4f48-96a0-bd7c95ef1f7b":"#0F172A24","841a81af-3807-43ea-a036-fbee2c9a931a":"#3F3F46","838e1ac3-0317-4a19-97f6-0c9c71021016":"#71717A","7569c118-7602-4a7c-a29c-6233ed400a19":"#18181B","cea69154-acb6-44ce-81b7-9642c74f451c":"#FFFFFF","8e9f67e2-5bf2-4dab-ba55-f032ff136bea":"#FAFAFA","3325a29f-bf40-42db-ae93-a07dce8b9574":"#E4E4E7","4780ccee-2e76-4787-aed9-6e1cb19b6392":"#09090B"};
            /* wwFront:end */
        }),
        spacings:
         /* wwFront:start */
        // eslint-disable-next-line no-unreachable, no-undef
        {"2361800b-bf07-4df4-8faa-6a01d0b1146d":"1px","3933a4cf-9780-4b31-86dd-d11c18f09a7a":"12px","d09785b1-ba3f-4ed6-b5d2-0baca7ac5eab":"16px","80d79dac-87a1-4690-92f0-a3a19e711c9d":"32px","187f3d4b-2dbe-40a6-ad1c-3302b20e7d2c":"48px","5727f9e3-281a-448e-afed-c3965fd0fb2c":"24px","bc673daf-bc6c-4ea0-8f2f-0877c1f7a76e":"4px","c997e09e-08a4-40ab-895d-00fa011192b0":"8px","3510957c-36dc-4716-bf4b-cfef839a1b73":"9999px","dd035ef3-7cdd-49c7-8455-1fc92feeb15d":"4px","db3358b3-240e-411f-80cb-812cc3a6859c":"24px","995aa9b2-31c9-4873-97d2-54ee2f709a59":"32px","4f07c753-be10-4915-8fb0-45f8378a548f":"10px"},
        /* wwFront:end */
        typographies:
         /* wwFront:start */
        // eslint-disable-next-line no-unreachable, no-undef
        {"94f8d75f-f200-489a-91fe-53584bcac6fc":"600 16px/1.35 'Plus Jakarta Sans', sans-serif","055f4e8f-26f7-4771-8336-c2bcaf20f26b":"400 14px/1.55 'Plus Jakarta Sans', sans-serif","02bf64ee-7519-48f6-a9e6-6e5b366dd935":"700 28px/1.25 'Plus Jakarta Sans', sans-serif","ae45e73d-be9e-408e-8b2f-9b47b8dd8197":"700 30px/1.15 'Plus Jakarta Sans', sans-serif","d9565eef-4281-4a1e-b64c-546475080ed5":"600 13px/1.4 'Plus Jakarta Sans', sans-serif","215b4694-773c-4961-88cc-7b748276deeb":"600 11px/1.2 'Plus Jakarta Sans', sans-serif","42d52edd-51e3-44b6-80bb-708ca7797e0e":"700 20px/1.3 'Plus Jakarta Sans', sans-serif","e65c53e0-d44b-4112-bafc-c4e71ac28133":"500 14px/1.5 'Plus Jakarta Sans', sans-serif","8ccf3501-fcd5-47f6-a376-dc41e0f87ccd":"500 12px/1.4 'Plus Jakarta Sans', sans-serif","87152d61-503e-4d9a-9511-6a20be07bbc3":"700 32px/1.25 var(--ww-default-font-family, sans-serif)","b36bccb0-a178-4941-aa81-77986b717d38":"400 14px/1.5 var(--ww-default-font-family, sans-serif)","468915cb-ac5a-48a5-9e11-9af70bad0aa1":"600 12px/1.4 var(--ww-default-font-family, sans-serif)"},
        /* wwFront:end */
        // The newer token types (see LIBRARY_RADIUS). Shadows and borders keep their var(--color): the CSS resolves it.
        radius:
         /* wwFront:start */
        LIBRARY_RADIUS,
        /* wwFront:end */
        shadows:
         /* wwFront:start */
        LIBRARY_SHADOWS,
        /* wwFront:end */
        borders:
         /* wwFront:start */
        LIBRARY_BORDERS,
        /* wwFront:end */
        browser: computed(() => {
            const router = wwLib.manager ? wwLib.getEditorRouter() : wwLib.getFrontRouter();
            const currentRoute = router.currentRoute.value;
            let currentQueries = currentRoute.query;
             return {
                url: window.location.origin + currentRoute.fullPath,
                path: currentRoute.path,
                domain: window.location.hostname,
                baseUrl: window.location.origin,
                // verify if auth plugin
                 /* wwFront:start */
                // eslint-disable-next-line no-dupe-keys
                source: currentQueries._source,
                /* wwFront:end */
                query:
                           currentQueries,
                breakpoint: wwLib.store.front.activeScreenSize,
                environment: wwLib.getEnvironment(),
                theme: wwLib.store.front.resolvedTheme,
            };
        }),
        pwa: services.pwaStore.pwa,
        screen: services.scrollStore.screen,
        componentPositionInfo: services.scrollStore.componentPositionInfo,
    }),

    pageData: computed(() => {
        const lang = wwLib.store.front.lang;
        const cmsDataSetPath = wwLib.store.websiteData.page.cmsDataSetPath;
        if (!cmsDataSetPath) {
            return { lang };
        }

        return { lang, data: wwLib.store.data.pageCollectionData };
    }),

    getEnvironment() {
        return getRuntimeEnvironment();
    },

    useBaseTag() {
        return (
            wwLib.getEnvironment() === 'production' &&
            window.wwg_designInfo.baseTag &&
            window.wwg_designInfo.baseTag.href
        );
    },

    getBaseTag() {
        let baseTag = window.wwg_designInfo.baseTag?.href || '';
        if (!baseTag.startsWith('/')) {
            baseTag = '/' + baseTag;
        }
        if (!baseTag.endsWith('/')) {
            baseTag += '/';
        }
        return baseTag;
    },

    /**
     * @PUBLIC_API
     */
    getFrontWindow() {
         return window;
    },

    /**
     * @PUBLIC_API
     */
    getFrontDocument() {
        return this.getFrontWindow()?.document ?? null;
    },

    /**
     * @PUBLIC_API
     */
    getFrontRouter() {
        return this.front.router;
    },

    /**
     * @PUBLIC_API
     */
    getEditorWindow() {
         // eslint-disable-next-line no-unreachable
        return null;
    },

    /**
     * @PUBLIC_API
     */
    getEditorDocument() {
         // eslint-disable-next-line no-unreachable
        return null;
    },

    /**
     * @PUBLIC_API
     */
    getEditorRouter() {
        return this.editor.router;
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwApp.goTo
     */
    goTo(...args) {
        wwLib.wwLog.warn('wwLib.goTo is DEPRECATED, use wwLib.wwApp.goTo instead');
        wwLib.wwApp.goTo(...args);
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwUtils.getStyleFromToken
     */
    getStyleFromToken(...args) {
        // wwLib.wwLog.warn('wwLib.getStyleFromToken is DEPRECATED, use wwLib.wwUtils.getStyleFromToken instead');
        return wwLib.wwUtils.getStyleFromToken(...args);
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwUtils.getTypoFromToken
     */
    getTypoFromToken(...args) {
        // wwLib.wwLog.warn('wwLib.getTypoFromToken is DEPRECATED, use wwLib.wwUtils.getTypoFromToken instead');
        return wwLib.wwUtils.getTypoFromToken(...args);
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED
     */
    element(value) {
        wwLib.wwLog.warn('wwLib.element is DEPRECATED');
        if (typeof value === 'object') {
            return { isWwObject: true, ...value };
        } else {
            return { isWwObject: true, type: value };
        }
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwUtils.resolveObjectPropertyPath
     */
    resolveObjectPropertyPath(...args) {
        // wwLib.wwLog.warn(
        //     'wwLib.resolveObjectPropertyPath is DEPRECATED, use wwLib.wwUtils.resolveObjectPropertyPath instead'
        // );
        return wwLib.wwUtils.resolveObjectPropertyPath(...args);
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwWorkflow.executeGlobal
     */
    async executeWorkflow(...args) {
        wwLib.wwLog.warn('wwLib.executeWorkflow is DEPRECATED, use wwLib.wwWorkflow.executeGlobal instead');
        return wwLib.wwWorkflow.executeGlobal(...args);
    },

    /**
     * @PUBLIC_API
     * @EDITOR
     * @DEPRECATED wwLib.wwEditor.findParentUidByFlag
     */
    findParentUidByFlag(...args) {
        wwLib.wwLog.warn('wwLib.wwEditor.findParentUidByFlag is DEPRECATED, use wwLib.findParentUidByFlag instead');
        return wwLib.wwEditor.findParentUidByFlag(...args);
    },

    /**
     * @PUBLIC_API
     * @EDITOR
     * @DEPRECATED wwLib.wwEditor.selectParentByFlag
     */
    selectParentByFlag(...args) {
        wwLib.wwLog.warn('wwLib.wwEditor.selectParentByFlag is DEPRECATED, use wwLib.selectParentByFlag instead');
        return wwLib.wwEditor.selectParentByFlag(...args);
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwElement.useCreate
     */
    useCreateElement() {
        wwLib.wwLog.warn('wwLib.useCreateElement is DEPRECATED, use wwLib.wwElement.useCreate instead');
        return this.wwElement.useCreate();
    },

    /**
     * @PUBLIC_API
     * @DEPRECATED wwLib.wwElement.useLayoutStyle
     */
    useLayoutStyle() {
        wwLib.wwLog.warn('wwLib.useLayoutStyle is DEPRECATED, use wwLib.wwElement.useLayoutStyle instead');
        return wwLib.wwElement.useLayoutStyle();
    },

    /**
     * @PUBLIC_API
     */
    useIcons() {
        const store = wwLib.store.icons;
         return {
            getIcon: store.getIcon,
        };
    },
};

 