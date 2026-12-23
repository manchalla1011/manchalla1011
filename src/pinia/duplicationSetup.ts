import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

export type SetupItem = {
    id: string;
    kind:
        | 'connection'
        | 'variable'
        | 'plugin'
        | 'collection'
        | 'project-variable'
        | 'formula'
        | 'component-variable'
        | 'component-formula'
        | 'component-property'
        | 'custom-code'
        | 'backend-connection';
    name: string;
    displayName?: string;
    connectionId?: string;
    integration?: string;
    suggestedConnection?: { id: string; name: string | null };
    variableId?: string;
    pluginId?: string;
    collectionId?: string;
    resourceId?: string;
    section?: 'auth' | 'storage' | 'tables';
    componentId?: string;
    resourceType?: 'project' | 'page';
    fields?: string[];
    queryReset?: boolean;
    customResult?: boolean;
    embeddedCode?: boolean;
    unavailable?: boolean;
    done: boolean;
    configuredAt?: string;
    valueFormat?: 'json-object' | 'json' | 'number' | 'boolean';
};
export function setupItemLabel(item: SetupItem) {
    return item.displayName || (item.embeddedCode ? 'Embedded custom code' : item.name);
}

export function setupItemType(item: SetupItem) {
    if (item.embeddedCode) return 'Embedded code';
    switch (item.kind) {
        case 'connection':
        case 'backend-connection':
            return 'Integration';
        case 'plugin':
            return 'Plugin';
        case 'collection':
            return 'Collection';
        case 'custom-code':
            return 'Custom code';
        case 'variable':
            return 'Environment variable';
        default:
            return 'Configuration';
    }
}
type Setup = {
    canConfigure: boolean;
    items: SetupItem[];
    count: number;
    firstOpenedAt: string | null;
    remindersDismissed: boolean;
    status: string;
    claimedFirstOpen?: boolean;
};
const API_ORIGIN = import.meta.env.VITE_APP_API_URL.replace(/\/v\d+$/, '');

// Editor-only state. The server owns the copy's manifest and derives completion
// from the saved connection/environment values; this store contains no secrets.
export const useDuplicationSetupStore = defineStore('duplication-setup', () => {
    const projectId = ref('');
    const state = ref<Setup | null>(null);
    const isOpen = ref(false);
    const selectedItemId = ref('');
    const remindNextSession = ref(false);
    let generation = 0;
    const pending = computed(() => state.value?.items?.filter(item => !item.done) || []);
    const count = computed(() => (state.value?.remindersDismissed ? 0 : pending.value.length));
    const showBanner = computed(() => count.value > 0 && !remindNextSession.value);
    const title = computed(() => {
        if (pending.value.some(item => item.kind === 'custom-code')) return 'Configurations to set up';
        const connections = pending.value.some(item => item.kind !== 'variable');
        const variables = pending.value.some(item => item.kind === 'variable');
        return connections && variables
            ? 'Connections and environment variables to set up'
            : connections
              ? 'Connections to set up'
              : variables
                ? 'Environment variables to set up'
                : 'Setup complete';
    });
    async function request(body?: Record<string, unknown>) {
        const id = projectId.value;
        if (!id) return null;
        const result = body
            ? await wwAxios.patch(`${API_ORIGIN}/v2/projects/${id}/duplication/setup`, body)
            : await wwAxios.get(`${API_ORIGIN}/v2/projects/${id}/duplication/setup`);
        if (projectId.value !== id) return null;
        // Ordinary projects have no duplication journal. Express sends an empty
        // body for null, which Axios exposes as a string rather than an object.
        state.value = result.data && Array.isArray(result.data.items) ? result.data : null;
        return state.value;
    }
    async function initialize(id: string, initialItemId = '') {
        const current = ++generation;
        projectId.value = id;
        state.value = null;
        isOpen.value = false;
        selectedItemId.value = '';
        remindNextSession.value = sessionStorage.getItem(`ww-duplication-remind:${id}`) === 'later';
        const result = await request();
        if (current !== generation || !result?.count || ['queued', 'running'].includes(result.status)) return;
        const openItem = initialItemId && result.items.some(item => item.id === initialItemId && !item.done);
        if (result.firstOpenedAt) {
            if (openItem) resume(initialItemId);
            return;
        }
        const claimed = await request({ opened: true });
        if (current !== generation) return;
        if (openItem) resume(initialItemId);
        else if (claimed?.claimedFirstOpen) isOpen.value = true;
    }
    async function refresh() {
        return request();
    }
    function resume(itemId = '') {
        selectedItemId.value = itemId;
        isOpen.value = true;
    }
    function remindLater() {
        sessionStorage.setItem(`ww-duplication-remind:${projectId.value}`, 'later');
        remindNextSession.value = true;
    }
    async function stopReminding() {
        await request({ remindersDismissed: true });
    }
    async function connectionConfigured(id: string) {
        if (!state.value?.canConfigure || !state.value.items?.some(item => item.connectionId === id)) return;
        await request({ configuredConnectionId: id });
    }
    async function legacyConfigured(itemId: string, queryReviewed = false, configurationHash?: string) {
        if (!state.value?.canConfigure || !state.value.items?.some(item => item.id === itemId)) return;
        if (queryReviewed) {
            await wwLib.wwEditorHistory.flushHistory();
            if (wwLib.store.manager.saveStatus !== 'default')
                throw new Error(
                    'The query could not be saved. Reconnect and save your changes before completing setup.'
                );
        }
        // Collection edits use the existing autosave queue. Acknowledgment follows
        // the persisted result, including when that queue is still finishing.
        for (let attempt = 0; attempt < 20; attempt++) {
            try {
                await request({
                    configuredLegacyItemId: itemId,
                    ...(queryReviewed ? { queryReviewed: true } : {}),
                    ...(configurationHash ? { configurationHash } : {}),
                });
                return;
            } catch (error) {
                if (error?.response?.data?.code !== 'DUPLICATION_CONFIGURATION_NOT_SAVED' || attempt === 19)
                    throw error;
                await new Promise(resolve => setTimeout(resolve, 250));
            }
        }
    }
    return {
        state,
        projectId,
        isOpen,
        selectedItemId,
        pending,
        count,
        showBanner,
        title,
        initialize,
        refresh,
        resume,
        remindLater,
        stopReminding,
        connectionConfigured,
        legacyConfigured,
    };
});
