import { getCurrentInstance, onActivated, onDeactivated, watch } from 'vue';

// Segment events of the paid-feature paywalls (WW-7091): one when a paywall is shown, one when its button is
// clicked, so paywall → checkout → paid is one query per paywall and per screen. The upgrade-source cookie the
// paywalls set for Stripe is separate and unchanged.
export const PAYWALL_VIEWED = 'PAYWALL_VIEWED';
export const PAYWALL_CLICKED = 'PAYWALL_CLICKED';

/** The `paywall` property: the limit the user hit. */
export const PAYWALLS = {
    DOMAIN: 'domain',
    CLOUD_HOSTING: 'cloud_hosting',
    HOSTING_LIMIT: 'hosting_limit',
    EXPORT: 'export',
    SELF_HOSTING: 'self_hosting',
    BACKUPS: 'backups',
    MANUAL_BACKUPS: 'manual_backups',
    RESTORE_VERSIONS: 'restore_versions',
    MEMBERS: 'members',
    SSO: 'sso',
    PUBLIC_IP: 'public_ip',
    CUSTOM_PLUGINS: 'custom_plugins',
    TOKENS: 'tokens',
    MCP_TRIAL_ENDED: 'mcp_trial_ended',
    AI_PROTECTED_RESOURCES: 'ai_protected_resources',
    SCHEDULED_TASKS: 'scheduled_tasks',
    BACKEND: 'backend',
    STATIC_COLLECTION: 'static_collection',
    CACHED_COLLECTION: 'cached_collection',
    PLAN_FEATURE: 'plan_feature',
    HEADERS: 'headers',
    USER_FILE_STORAGE: 'user_file_storage',
};

/** The plan properties of a workspace or project that has no paid plan. */
export const FREE_PLAN = 'free';

/**
 * A `workspace_plan` / `project_plan` value: the plan's name; `free` once the workspace or project has loaded
 * without a paid plan (`planId` empty); null only while the plan is unknown (not loaded yet, or a paid plan whose
 * name didn't come with it).
 */
export function getPaywallPlanName({ loaded, plan, planId }) {
    if (plan?.name) return plan.name;
    if (!loaded) return null;
    return planId ? null : FREE_PLAN;
}

/**
 * The tracking functions of one app. `getContext` returns what the app knows of where the user is
 * (`workspaceId`, `projectId`, `workspacePlan`, `projectPlan`, `userId`), `getAnalytics` its Segment client.
 */
export function createPaywallTracking({ getContext, getAnalytics }) {
    function send(event, properties) {
        try {
            const context = getContext() || {};
            getAnalytics()?.track?.(event, {
                ...properties,
                workspace_id: context.workspaceId || null,
                project_id: context.projectId || null,
                workspace_plan: context.workspacePlan || null,
                project_plan: context.projectPlan || null,
                user_id: context.userId || null,
            });
        } catch (error) {
            // Tracking must never get in the way of the paywall itself.
            // eslint-disable-next-line no-console
            console.warn(`[tracking] ${event} failed`, error);
        }
    }

    /** `extra`: properties of this paywall only (`opened_from`, `usage_state`…). */
    function trackPaywallViewed(paywall, location, extra = {}) {
        if (!paywall || !location) return;
        send(PAYWALL_VIEWED, { ...extra, paywall, location });
    }

    /** `button`: which call to action, for paywalls with several (`upgrade`, `contact`, `source_zip`…). */
    function trackPaywallClicked(paywall, location, button, extra = {}) {
        if (!paywall || !location) return;
        send(PAYWALL_CLICKED, { ...extra, paywall, location, button: button || null });
    }

    /**
     * Sends PAYWALL_VIEWED each time `isShown()` turns truthy, the first render included: for a paywall that a
     * component shows or hides by itself (a `v-if` on a plan feature, a step of a stepper). `isShown` returns a
     * boolean, or a string when another value means another paywall shown (`'exceeded'` after `'approaching'`).
     * The other arguments are values or getters, read at that time.
     * In a `<KeepAlive>` (the editor's settings tabs), coming back to the cached screen counts as a new view,
     * and nothing is sent while it is away. A paywall that mounts while its cached screen is away (the screen
     * finished loading after the user left it) sends nothing until the screen is shown again.
     */
    function usePaywallViewTracking(isShown, getPaywall, getLocation, getExtra = {}) {
        const read = value => (typeof value === 'function' ? value() : value);
        const send = () => trackPaywallViewed(read(getPaywall), read(getLocation), read(getExtra));
        let isActive = !isInDeactivatedTree(getCurrentInstance());

        watch(
            isShown,
            shown => {
                if (shown && isActive) send();
            },
            { immediate: true }
        );
        // Vue may also call it on the first mount, which the watch above already counted: only a return counts.
        onActivated(() => {
            if (isActive) return;
            isActive = true;
            if (isShown()) send();
        });
        onDeactivated(() => {
            isActive = false;
        });
    }

    return { trackPaywallViewed, trackPaywallClicked, usePaywallViewTracking };
}

/** Whether a component is set up inside a `<KeepAlive>` screen that is cached and hidden. */
function isInDeactivatedTree(instance) {
    for (let current = instance?.parent; current; current = current.parent) {
        if (current.isDeactivated) return true;
    }
    return false;
}
