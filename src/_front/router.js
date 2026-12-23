import { createMemoryHistory, createRouter, createWebHistory } from 'vue-router';

import wwPage from './views/wwPage.vue';

import {
    initializeData,
    initializePlugins,
    initializeIntegrationInstances,
    onPageUnload,
} from '@/_common/helpers/data';
import { convertPathToRouterFormat } from '@/_common/helpers/urlParametersParsing';
import { getRuntimeEnvironment } from '@/helpers/frontEnv.js';

/* wwFront:start */
import { isStaticRenderingActive } from '@/_front/rendering/staticRenderingContext';
import { redirectToAppAccessSignIn } from '@/_common/helpers/code/appAccessRedirects';
/* wwFront:end */

/**
 * @typedef {import('vue-router').Router} Router
 * @typedef {import('vue-router').RouteRecordRaw} RouteRecordRaw
 * @typedef {import('vue-router').RouterOptions} RouterOptions
 * @typedef {import('vue-router').RouterScrollBehavior} RouterScrollBehavior
 */

/**
 * @typedef {Object} Lang
 * @property {string} lang
 * @property {boolean} [default]
 * @property {boolean} [isDefaultPath]
 */

/**
 * @typedef {Object} PageSecurity
 * @property {'authenticated' | string} [accessRule]
 * @property {string[]} [accessRoles]
 * @property {'AND' | 'OR'} [accessRolesCondition]
 */

/**
 * @typedef {Object} Page
 * @property {string} id
 * @property {Record<string, string> & { default: string }} paths
 * @property {string[]} langs
 * @property {PageSecurity} [security]
 * @property {{ userGroup: string }[]} [pageUserGroups]
 */

/**
 * @typedef {Object} DesignInfo
 * @property {string} homePageId
 * @property {Page[]} pages
 * @property {Lang[]} langs
 * @property {unknown} [auth]
 * @property {{ href?: string }} [baseTag]
 */

/** @type {Router} */
let router;
/** @type {RouteRecordRaw[]} */
const routes = [];

/** @type {RouterScrollBehavior} */
const scrollBehavior = to => {
    if (to.hash) {
        return {
            el: to.hash,
            behavior: 'smooth',
        };
    } else {
        return { top: 0 };
    }
};

 
/* wwFront:start */
import pluginsSettings from '../../plugins-settings.json';

window.wwg_designInfo = {"id":"c1d630aa-e547-4e8e-9578-100a2b1b8445","runtimeStyleIdStart":1480,"homePageId":"2950ec52-d953-46df-bb80-ca3184b8cd96","authPluginId":null,"baseTag":null,"defaultTheme":"dark","langs":[{"lang":"en","default":true}],"background":{"backgroundColor":"var(--85b21d60-cabe-41f2-a427-20532fde2b69,#07111F)"},"workflows":[],"back":{"isServerSetup":{"staging":true,"production":true}},"auth":{"integration":"supabase","connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","unauthenticatedPageId":"fc58c87a-15ee-41d3-bb99-daa8e8839aee","unauthorizedPageId":null},"pages":[{"id":"8f5d98a0-61ef-4e2a-b562-4faf743865e3","linkId":"8f5d98a0-61ef-4e2a-b562-4faf743865e3","name":"404","folder":null,"paths":{"en":"404","default":"404"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"5bab0829-8ccb-42b0-8c67-57a179cd390b","sectionTitle":"404 Section","linkId":"096fd5e2-8237-4f5e-b89c-2377aef01a14"}],"pageUserGroups":[],"title":{},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{}},{"id":"fc58c87a-15ee-41d3-bb99-daa8e8839aee","linkId":null,"name":"Login","folder":"Auth/","paths":{"en":"login","default":"login"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"2a474fe1-ea3c-4499-addc-3aba1b1e7a24","sectionTitle":"Login Page Root","linkId":"497e4f65-b46c-4c3f-983e-81c23e39e55f"}],"pageUserGroups":[],"title":{"en":"Sign In | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{}},{"id":"c68fb136-e650-43f3-b07d-0975109ea670","linkId":null,"name":"Forgot password","folder":"Auth/","paths":{"en":"forgot-password","default":"forgot-password"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"056894d2-13fd-448d-b910-78dc2e2bba3a","sectionTitle":"Forgot Password Page Root","linkId":"c5f0cf89-5ac1-4ffb-82d4-e9e93ce90b91"}],"pageUserGroups":[],"title":{"en":"Reset Password | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{}},{"id":"c4c6c3b0-e144-43ea-976a-887420bc5474","linkId":null,"name":"Signup","folder":"Auth/","paths":{"en":"signup","default":"signup"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"c7cb332c-44bb-481c-9214-14375d184d67","sectionTitle":"Signup Page Root","linkId":"63ed5a5c-07dd-42cf-99d8-d5f26085951d"}],"pageUserGroups":[],"title":{},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{}},{"id":"2950ec52-d953-46df-bb80-ca3184b8cd96","linkId":"2950ec52-d953-46df-bb80-ca3184b8cd96","name":"Overview","folder":null,"paths":{"en":"home","default":"home"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"79470c6e-9a3e-44b1-b11c-f7305f4c7582","sectionTitle":"Overview Header Section","linkId":"1994eb82-3509-4dd3-bfd3-5b84e53d684c"},{"uid":"2c72dd27-a179-492f-b45c-0f3fc8285783","sectionTitle":"Overview KPI Section","linkId":"e3cc8570-471c-4bdc-8771-3fc7567d1abd"},{"uid":"47b3822c-b103-4052-a69b-6fa1fecbdbe8","sectionTitle":"Overview Charts Section","linkId":"35ad2054-09e7-4a35-857b-00681bc42f21"},{"uid":"ac8701b1-b6d9-4075-bb4c-cbb4c169f1b7","sectionTitle":"Overview Operational Grid Section","linkId":"4577e3ac-4838-4f67-b875-0c5d2e5473a6"},{"uid":"97fc0496-e27b-443b-94f6-a2d9d709e70a","sectionTitle":"Overview Recent Enquiries Section","linkId":"3c70e443-1cb9-4fb3-89bb-ec5dc2f6e5fe"}],"pageUserGroups":[],"title":{"en":"Overview | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"90fef7d2-d089-4139-b6fc-356c9f544ef1","linkId":"90fef7d2-d089-4139-b6fc-356c9f544ef1","name":"Enquiries","folder":null,"paths":{"en":"enquiries","default":"enquiries"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"55607fb6-1ce9-486d-aa23-23d01e775fab","sectionTitle":"Enquiries Header Section","linkId":"de27ad55-1878-4658-99e2-e80ba935d980"},{"uid":"9501d253-258f-462d-b88e-9096c14119c8","sectionTitle":"Enquiries Summary Strip","linkId":"c77a9093-0516-4613-97a2-ba8e016333b1"},{"uid":"881734dd-2f8e-40cf-ba6c-d91ff9f34973","sectionTitle":"Enquiries List Section","linkId":"eb03471d-e5a5-4648-9366-7d2dca5868d2"}],"pageUserGroups":[],"title":{"en":"Enquiries | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"53f9ebaa-e8d6-4944-8baa-b8c0278a8c6d","linkId":"53f9ebaa-e8d6-4944-8baa-b8c0278a8c6d","name":"Appointments","folder":null,"paths":{"default":"appointments"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"5f974705-60c2-4434-a941-bded0a7dfa54","sectionTitle":"Appointments Header Section","linkId":"4490f7c7-a931-40ea-b231-3e03952de645"},{"uid":"39d62d18-f93d-420c-99e8-3d4e7837a205","sectionTitle":"Appointments Summary Strip","linkId":"dcd98c7a-0477-4938-8c45-0e79d41b80f8"},{"uid":"7803f1fb-81da-480b-980a-d9e0278bdf7d","sectionTitle":"Appointments List Section","linkId":"a1677af1-cc28-4fca-83e4-64e288d4dbc9"}],"pageUserGroups":[],"title":{"en":"Appointments | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"daec11fd-c182-4eb8-9c57-00a7bea43bcd","linkId":"daec11fd-c182-4eb8-9c57-00a7bea43bcd","name":"Calls","folder":null,"paths":{"default":"calls"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"96ba83d2-e31d-4b2c-a47e-28f97a416c98","sectionTitle":"Calls Header Section","linkId":"569d7b11-312f-4eff-8d9d-85b1b393d721"},{"uid":"3b54ce61-a8b7-45eb-871f-85c4f96c3591","sectionTitle":"Calls Summary Strip","linkId":"f3a65d8e-0062-479b-8174-511b885690d3"},{"uid":"76f94ce2-8ab9-41f7-b5ca-9686353006e0","sectionTitle":"Calls List Section","linkId":"747ea784-207f-42c9-8a4f-d314f9a35214"}],"pageUserGroups":[],"title":{"en":"Calls | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"6936171a-f326-4ada-a08a-95076f128959","linkId":"6936171a-f326-4ada-a08a-95076f128959","name":"Jobs","folder":null,"paths":{"en":"jobs","default":"jobs"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"dc0f18ed-0cb0-44ee-a759-47cc7eaec6f2","sectionTitle":"Jobs Header Section","linkId":"ef39f3fb-ffce-44b6-a8bb-74a29ab7e42a"},{"uid":"2bac3740-0dae-4577-b558-6f869830ab59","sectionTitle":"Jobs Summary Strip","linkId":"d7648702-ce8a-4ab7-bcf0-15c2ca4afd6e"},{"uid":"4019c1b1-a89b-4a47-94f4-7ddde15c1e7c","sectionTitle":"Jobs List Section","linkId":"a2ee74da-df39-4d79-a98f-43c43bf56694"}],"pageUserGroups":[],"title":{"en":"Jobs | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"ef2d0a6d-100c-451f-9337-697c8ab8189d","linkId":"ef2d0a6d-100c-451f-9337-697c8ab8189d","name":"Customers","folder":null,"paths":{"en":"customers","default":"customers"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"64f203f0-2d50-4df2-bf16-6b72a6c14193","sectionTitle":"Customers Header Section","linkId":"dd02c76b-e779-4fc6-9aa3-f717cb8fdf56"},{"uid":"24b73668-cc29-4ea9-b6e3-9d89cdc36180","sectionTitle":"Customers Summary Strip","linkId":"9710001b-da57-4151-bc3b-5915f4efd8f1"},{"uid":"5d0ad6e2-61c7-4456-8d0a-3b519fd9addd","sectionTitle":"Customers List Section","linkId":"d2040cf0-cb79-4a54-abe5-dd310cba3f24"}],"pageUserGroups":[],"title":{"en":"Customers | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"76419c2a-f2bb-4b2f-9c5d-a16b10e3517e","linkId":"76419c2a-f2bb-4b2f-9c5d-a16b10e3517e","name":"Technicians","folder":null,"paths":{"default":"technicians"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"a4a990a1-5c17-488f-84d1-ae441da4f5f3","sectionTitle":"Technicians Header Section","linkId":"59fd1bb7-c0da-4d34-85f1-5bf70f4f01f6"},{"uid":"065acdaa-758d-4cd3-831e-a6463245e8c4","sectionTitle":"Technicians Summary Strip","linkId":"d069b2f8-002a-4c15-8264-15e84b78b808"},{"uid":"f31c4960-3850-4442-a1bc-ef419b1800d9","sectionTitle":"Technicians List Section","linkId":"93efe117-a154-4b0c-9845-4469e562d8d0"}],"pageUserGroups":[],"title":{"en":"Technicians | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}},{"id":"2ad58417-befb-4139-acbf-f9f6a172a60e","linkId":"2ad58417-befb-4139-acbf-f9f6a172a60e","name":"Settings","folder":null,"paths":{"default":"settings"},"langs":["en"],"cmsDataSetPath":null,"sections":[{"uid":"593c2ff1-86c4-443d-a714-178aa4ecb52f","sectionTitle":"App Sidebar","linkId":"5d5a84ca-0a75-41a3-abbc-8f703b2bb303"},{"uid":"6883d6f1-0d7b-4392-b38b-850a68d29f31","sectionTitle":"Mobile Top Bar","linkId":"f06d04ab-534b-4d68-8a7f-7ea9432b3ac6"},{"uid":"11d060cd-270f-4d64-b8cb-4fad70a16ec3","sectionTitle":"Settings Header Section","linkId":"51697450-3ac1-4168-b6e7-53eb3f0bd8ed"},{"uid":"7167acee-1f82-42fd-a4bd-60a4b9ac3d77","sectionTitle":"Settings Content Section","linkId":"1f7112ee-0f48-4ef0-8261-d64e3d8ef155"}],"pageUserGroups":[],"title":{"en":"Settings | BizConvert"},"meta":{"desc":{},"keywords":{},"socialDesc":{},"socialTitle":{},"structuredData":{}},"metaImage":"","security":{"accessRule":"authenticated","accessRoles":[],"accessRolesCondition":"OR"}}],"plugins":[]};
window.wwg_cacheVersion = 6;
window.wwg_pluginsSettings = pluginsSettings;
window.wwg_disableManifest = true;

/** @type {Lang} */
const defaultLang = window.wwg_designInfo.langs.find(({ default: isDefault }) => isDefault) || {
    lang: 'en',
    default: true,
};
const isServerRendering = import.meta.env.SSR;

/**
 * @param {Page} page
 * @param {Lang} lang
 * @param {string} [forcedPath]
 */
const registerRoute = (page, lang, forcedPath) => {
    const langSlug = !lang.default || lang.isDefaultPath ? `/${lang.lang}` : '';
    let path =
        forcedPath ||
        (page.id === window.wwg_designInfo.homePageId ? '/' : `/${page.paths[lang.lang] || page.paths.default}`);

    path = convertPathToRouterFormat(path);

    routes.push({
        path: langSlug + path,
        component: wwPage,
        name: `page-${page.id}-${lang.lang}`,
        meta: {
            pageId: page.id,
            lang,
            isPrivate: !!page.pageUserGroups?.length,
        },
        async beforeEnter(to, from) {
            if (to.name === from.name) return;
            //Set page lang
            wwLib.wwLang.defaultLang = defaultLang.lang;
            wwLib.store.front.setLang(lang.lang);

            if (!isStaticRenderingActive()) {
                const canContinue = await initializePageRuntime(page, to);
                if (!canContinue) return null;
            }

            try {
                const { default: registerPageComponents } = await import(`@/pages/${page.id.split('_')[0]}.js`);
                await registerPageComponents(window.vm);
                await wwLib.wwWebsiteData.fetchPage(page.id);

                //Scroll to section or on top after page change
                if (isStaticRenderingActive()) {
                    return;
                } else if (to.hash) {
                    const targetElement = document.getElementById(to.hash.replace('#', ''));
                    if (targetElement) targetElement.scrollIntoView();
                } else {
                    document.body.scrollTop = document.documentElement.scrollTop = 0;
                }

                return;
            } catch (err) {
                wwLib.store.front.setPageLoadProgress(false);
                if (isStaticRenderingActive()) throw err;

                if (err.redirectUrl) {
                    return { path: err.redirectUrl || '404' };
                } else {
                    //Any other error: go to target page using window.location
                    window.location = to.fullPath;
                }
            }
        },
    });
};

for (const page of window.wwg_designInfo.pages) {
    for (const lang of window.wwg_designInfo.langs) {
        if (!page.langs.includes(lang.lang)) continue;
        registerRoute(page, lang);
    }
}

const page404 = window.wwg_designInfo.pages.find(page => page.paths.default === '404');
if (page404) {
    for (const lang of window.wwg_designInfo.langs) {
        // Create routes /:lang/:pathMatch(.*)* etc for all langs of the 404 page
        if (!page404.langs.includes(lang.lang)) continue;
        registerRoute(
            page404,
            {
                default: false,
                lang: lang.lang,
            },
            '/:pathMatch(.*)*'
        );
    }
    // Create route /:pathMatch(.*)* using default project lang
    registerRoute(page404, { default: true, isDefaultPath: false, lang: defaultLang.lang }, '/:pathMatch(.*)*');
} else {
    routes.push({
        path: '/:pathMatch(.*)*',
        redirect: null,
        async beforeEnter() {
            window.location.href = '/404';
        },
    });
}

const isProd = getRuntimeEnvironment() === 'production';

async function initializePageRuntime(page, route) {
    const backAuthStore = wwLib.store.backAuth;
    if (!wwLib.wwAuth.plugin && !backAuthStore.projectAuth && window.wwg_designInfo.auth) {
        backAuthStore.setProjectAuth(window.wwg_designInfo.auth);
    }

    await initializePlugins();
    await initializeIntegrationInstances();

    if (!wwLib.wwAuth.plugin) {
        await backAuthStore.refresh();
        const projectAuth = backAuthStore.projectAuth || {};

        // Internal apps: every page needs someone signed in and granted the app, whatever its own access rule.
        if (window.wwg_designInfo.auth?.appAccess === 'internal' && !backAuthStore.isAuthenticated) {
            redirectToAppAccessSignIn();
            return false;
        }
        if (page.security?.accessRule !== 'authenticated') return true;
        if (!backAuthStore.isAuthenticated) {
            window.location.href = `${wwLib.wwPageHelper.getPagePath(
                projectAuth.unauthenticatedPageId
            )}?_source=${route.path}`;
            return false;
        }
        if (!page.security.accessRoles?.length) return true;

        const hasAccess =
            page.security.accessRolesCondition === 'AND'
                ? backAuthStore.matchAllRoles(page.security.accessRoles)
                : backAuthStore.matchAnyRoles(page.security.accessRoles);
        if (hasAccess) return true;

        window.location.href = `${wwLib.wwPageHelper.getPagePath(
            projectAuth.unauthorizedPageId
        )}?_source=${route.path}`;
        return false;
    }

    if (!page.pageUserGroups?.length) return true;
    await wwLib.wwAuth.init();

    if (!wwLib.wwAuth.getIsAuthenticated()) {
        window.location.href = `${wwLib.wwPageHelper.getPagePath(
            wwLib.wwAuth.getUnauthenticatedPageId()
        )}?_source=${route.path}`;
        return false;
    }

    if (
        page.pageUserGroups.length > 1 &&
        !wwLib.wwAuth.matchUserGroups(page.pageUserGroups.map(({ userGroup }) => userGroup))
    ) {
        window.location.href = `${wwLib.wwPageHelper.getPagePath(
            wwLib.wwAuth.getUnauthorizedPageId()
        )}?_source=${route.path}`;
        return false;
    }

    return true;
}

/**
 * Initializes the current route's traditional runtime dependencies after Vue has
 * hydrated the static projection. Static rendering remains active until this resolves,
 * so client islands and dynamic bindings cannot run against a partial runtime.
 */
export async function initializeCurrentRouteRuntime() {
    const route = router.currentRoute.value;
    const page = window.wwg_designInfo.pages.find(candidate => candidate.id === route.meta.pageId);
    if (!page) throw new Error(`Unable to initialize runtime for route ${route.fullPath}: page is unavailable.`);

    const canContinue = await initializePageRuntime(page, route);
    if (!canContinue) return { status: 'redirected' };
    return { status: 'ready', route };
}

/**
 * Starts the data phase without delaying the mounted lifecycle, matching normal
 * navigation where collections and workflows may initialize after the first render.
 */
export function startCurrentRouteDataInitialization(route) {
    return initializeData(route);
}

function createFrontHistory(serverRendering) {
    if (serverRendering) return createMemoryHistory();

    if (isProd && window.wwg_designInfo.baseTag?.href) {
        let baseTag = window.wwg_designInfo.baseTag.href;
        if (!baseTag.startsWith('/')) {
            baseTag = '/' + baseTag;
        }
        if (!baseTag.endsWith('/')) {
            baseTag += '/';
        }
        return createWebHistory(baseTag);
    }

    return createWebHistory();
}

export function createFrontRouter({ serverRendering = false } = {}) {
    const frontRouter = createRouter({
        history: createFrontHistory(serverRendering),
        routes,
        scrollBehavior,
    });

    //Trigger on page unload
    let isFirstNavigation = true;
    frontRouter.beforeEach(async (to, from) => {
        if (to.name === from.name) return;
        if (!isFirstNavigation && !serverRendering) await onPageUnload();
        isFirstNavigation = false;
        wwLib.globalVariables._navigationId++;
        return;
    });

    //Init page
    frontRouter.afterEach((to, from, failure) => {
        wwLib.store.front.setPageLoadProgress(false);
        let fromPath = from.path;
        let toPath = to.path;
        if (!fromPath.endsWith('/')) fromPath = fromPath + '/';
        if (!toPath.endsWith('/')) toPath = toPath + '/';
        if (failure || (from.name && toPath === fromPath) || serverRendering || isStaticRenderingActive()) return;
        void initializeData(to);
    });

    return frontRouter;
}

router = createFrontRouter({ serverRendering: isServerRendering });
/* wwFront:end */

export default router;
