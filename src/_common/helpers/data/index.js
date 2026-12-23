import { resetCollections, fetchNonStaticCollectionsData } from './collections';
import { executeWorkflows, resetWorkflows } from './workflows';

let isFirstLoad = true;
const beforeUnload = () => {
    executeWorkflows('page-unload');
};

let isPluginsInitialized = false;
export async function initializePlugins() {
    if (isPluginsInitialized) return;
    isPluginsInitialized = true;
    await wwLib.wwPluginHelper.initPlugins();
}

let isIntegrationInstancesInitialized = false;
export async function initializeIntegrationInstances() {
    if (isIntegrationInstancesInitialized) return;
    isIntegrationInstancesInitialized = true;
    const integrationsStore = wwLib.store.integrations;
    await integrationsStore.initializeInstances();
}

export async function initializeData(toRoute, forceReset = false) {
    // A manual refresh supersedes in-flight collection reads just like a new page.
     const navigationId = wwLib.globalVariables._navigationId;
    const stale = () =>
        import.meta.env.WW_EDITOR_ROLE === 'canvas' && navigationId !== wwLib.globalVariables._navigationId;
    const variablesStore = wwLib.store.variables;
    const backTableViewsStore = wwLib.store.backTableViews;
    const backAuthStore = wwLib.store.backAuth;
    const resetPersistant = isFirstLoad || forceReset;
    isFirstLoad = false;

    wwLib.store.front.setPageLoadProgress(false);

    /*=================================/
    / RESET & INIT                     /
    /=================================*/
    backTableViewsStore.resetData(resetPersistant);
    resetCollections(resetPersistant);
    resetWorkflows();
     variablesStore.resetVariables(toRoute, resetPersistant);
     await backAuthStore.refresh();
    if (stale()) return;

    await loadPageData(resetPersistant, stale);

    /*=================================/
    / SETUP UNLOAD EVENT               /
    /=================================*/
    /* wwFront:start */
    //Remove listener before adding it to be sure it's called only once
    wwLib.getFrontWindow().removeEventListener('beforeunload', beforeUnload);
    wwLib.getFrontWindow().addEventListener('beforeunload', beforeUnload);
    /* wwFront:end */
}

export async function onPageUnload() {
    await executeWorkflows('page-unload');
}

// Connect as replays the same app and page triggers, but the confirmed profile
// and the mounted page's variables must survive that refresh.
export async function loadPageData(resetPersistant, stale) {
    /*=================================/
    / ONLOAD BEFORE FETCH              /
    /=================================*/
    if (resetPersistant) {
        await executeWorkflows('before-collection-fetch-app');
        if (stale()) return;
    }
    await executeWorkflows('before-collection-fetch');
    if (stale()) return;

    /*=================================/
    / FETCH COLLECTIONS                /
    /=================================*/
    await fetchNonStaticCollectionsData();
    if (stale()) return;

    /*=================================/
    / ONLOAD AFTER FETCH               /
    /=================================*/
    if (resetPersistant) {
        await executeWorkflows('onload-app');
        if (stale()) return;
    }
    await executeWorkflows('onload');
}
