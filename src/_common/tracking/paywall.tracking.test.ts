// @vitest-environment jsdom
import { KeepAlive, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    PAYWALL_CLICKED,
    PAYWALL_VIEWED,
    PAYWALLS,
    createPaywallTracking,
    getPaywallPlanName,
} from './paywall.tracking.js';

const track = vi.fn();
const context = {
    workspaceId: 'workspace-1',
    projectId: 'project-1',
    workspacePlan: 'Essential',
    projectPlan: null,
    userId: 'user-1',
};
const tracking = createPaywallTracking({ getContext: () => context, getAnalytics: () => ({ track }) });
const contextProperties = {
    workspace_id: 'workspace-1',
    project_id: 'project-1',
    workspace_plan: 'Essential',
    project_plan: null,
    user_id: 'user-1',
};

let app: App | null = null;

function mount(render: () => ReturnType<typeof h>) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    app = createApp({ render });
    app.mount(container);
}

describe('paywall.tracking', () => {
    beforeEach(() => track.mockReset());
    afterEach(() => {
        app?.unmount();
        app = null;
        document.body.innerHTML = '';
    });

    it('sends PAYWALL_VIEWED with the paywall, where it shows and the context', () => {
        tracking.trackPaywallViewed(PAYWALLS.DOMAIN, 'editor_publish_dialog', { plan_needed: 'seat' });

        expect(track).toHaveBeenCalledWith(PAYWALL_VIEWED, {
            plan_needed: 'seat',
            paywall: 'domain',
            location: 'editor_publish_dialog',
            ...contextProperties,
        });
    });

    it('sends PAYWALL_CLICKED with the button', () => {
        tracking.trackPaywallClicked(PAYWALLS.EXPORT, 'editor_export_options', 'source_zip');

        expect(track).toHaveBeenCalledWith(PAYWALL_CLICKED, {
            paywall: 'export',
            location: 'editor_export_options',
            button: 'source_zip',
            ...contextProperties,
        });
    });

    it('sends nothing without a paywall or a location', () => {
        tracking.trackPaywallViewed(null, 'somewhere');
        tracking.trackPaywallClicked(PAYWALLS.SSO, '', 'contact');

        expect(track).not.toHaveBeenCalled();
    });

    it('never throws when Segment fails or is missing', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const failing = createPaywallTracking({
            getContext: () => context,
            getAnalytics: () => ({
                track() {
                    throw new Error('blocked');
                },
            }),
        });
        expect(() => failing.trackPaywallViewed(PAYWALLS.SSO, 'dashboard_workspace_sso')).not.toThrow();
        expect(warn).toHaveBeenCalled();

        const withoutSegment = createPaywallTracking({ getContext: () => context, getAnalytics: () => undefined });
        expect(() =>
            withoutSegment.trackPaywallClicked(PAYWALLS.SSO, 'dashboard_workspace_sso', 'contact')
        ).not.toThrow();
        warn.mockRestore();
    });

    it('counts a view each time the paywall shows', async () => {
        const shown = ref(true);
        mount(() =>
            h(
                defineComponent({
                    setup() {
                        tracking.usePaywallViewTracking(() => shown.value, PAYWALLS.EXPORT, 'editor_export_options');
                        return () => null;
                    },
                })
            )
        );
        expect(track).toHaveBeenCalledTimes(1);

        shown.value = false;
        await nextTick();
        shown.value = true;
        await nextTick();

        expect(track).toHaveBeenCalledTimes(2);
        expect(track).toHaveBeenLastCalledWith(PAYWALL_VIEWED, expect.objectContaining({ paywall: 'export' }));
    });

    it('counts a return to a cached screen, and nothing while it is away', async () => {
        const isOpen = ref(true);
        const shown = ref(true);
        const Panel = defineComponent({
            name: 'TrackedPanel',
            setup() {
                tracking.usePaywallViewTracking(() => shown.value, PAYWALLS.BACKUPS, 'editor_backups_settings');
                return () => h('div');
            },
        });
        const Other = defineComponent({ name: 'OtherPanel', setup: () => () => h('span') });
        mount(() => h(KeepAlive, null, [isOpen.value ? h(Panel) : h(Other)]));
        await nextTick();
        expect(track).toHaveBeenCalledTimes(1);

        isOpen.value = false;
        await nextTick();
        shown.value = false;
        await nextTick();
        shown.value = true;
        await nextTick();
        expect(track).toHaveBeenCalledTimes(1);

        isOpen.value = true;
        await nextTick();
        expect(track).toHaveBeenCalledTimes(2);
    });
    it('sends nothing for a paywall that mounts while its cached screen is away, then one view per return', async () => {
        const isOpen = ref(true);
        const loaded = ref(false);
        const Paywall = defineComponent({
            name: 'LatePaywall',
            setup() {
                tracking.usePaywallViewTracking(() => true, PAYWALLS.SCHEDULED_TASKS, 'editor_scheduled_tasks_menu');
                return () => h('div');
            },
        });
        // The screen shows its paywall only once its load ends, as Back › Scheduled Tasks does
        const Screen = defineComponent({
            name: 'LoadingScreen',
            setup: () => () => (loaded.value ? h(Paywall) : h('p', 'Loading')),
        });
        const Other = defineComponent({ name: 'OtherScreen', setup: () => () => h('span') });
        mount(() => h(KeepAlive, null, [isOpen.value ? h(Screen) : h(Other)]));
        await nextTick();

        // The user leaves before the load ends, and the paywall mounts in the hidden screen
        isOpen.value = false;
        await nextTick();
        loaded.value = true;
        await nextTick();
        await nextTick();
        expect(track).not.toHaveBeenCalled();

        isOpen.value = true;
        await nextTick();
        expect(track).toHaveBeenCalledTimes(1);

        isOpen.value = false;
        await nextTick();
        isOpen.value = true;
        await nextTick();
        expect(track).toHaveBeenCalledTimes(2);
        expect(track).toHaveBeenLastCalledWith(
            PAYWALL_VIEWED,
            expect.objectContaining({ paywall: 'scheduled_tasks', location: 'editor_scheduled_tasks_menu' })
        );
    });
});

describe('getPaywallPlanName', () => {
    it("gives the plan's name, free once loaded without a paid plan, and null while unknown", () => {
        expect(getPaywallPlanName({ loaded: true, plan: { name: 'Essential' }, planId: 'plan-1' })).toBe('Essential');
        expect(getPaywallPlanName({ loaded: true, plan: null, planId: null })).toBe('free');
        expect(getPaywallPlanName({ loaded: true, plan: {}, planId: undefined })).toBe('free');
        // A paid plan whose details didn't come: unknown, not free
        expect(getPaywallPlanName({ loaded: true, plan: null, planId: 'plan-1' })).toBeNull();
        expect(getPaywallPlanName({ loaded: false, plan: undefined, planId: undefined })).toBeNull();
    });
});
