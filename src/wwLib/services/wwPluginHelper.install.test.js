import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Each install creates a settings row: a project must not get a second one for a plugin (WW-7083).
describe('wwPluginHelper.installPlugin', () => {
    const plugin = { id: 'plugin-id', name: 'Xano' };
    let pluginsById;
    let finishSave;
    let wwPluginHelper;

    beforeEach(async () => {
        // A fresh module per test: installs in progress and failed links are module state
        vi.resetModules();
        ({ default: wwPluginHelper } = await import('@/wwLib/services/wwPluginHelper'));
        pluginsById = {};
        vi.stubGlobal('wwLib', {
            store: {
                websiteData: {
                    pluginsById,
                    addPlugin: vi.fn(added => (pluginsById[added.id] = added)),
                },
            },
            wwPlugin: {
                saveSettings: vi.fn(
                    (pluginId, settingsId) =>
                        new Promise(resolve => (finishSave = () => resolve({ id: settingsId, pluginId })))
                ),
                createDesignPlugin: vi.fn(async () => {}),
            },
            wwUtils: { getUid: vi.fn(() => `settings-${wwLib.wwUtils.getUid.mock.calls.length}`) },
            wwAsyncScripts: { loadComponent: vi.fn() },
        });
    });

    afterEach(() => vi.unstubAllGlobals());

    it('creates one settings row when installed twice at once', async () => {
        const first = wwPluginHelper.installPlugin(plugin);
        const second = wwPluginHelper.installPlugin(plugin);
        finishSave();
        await Promise.all([first, second]);

        expect(wwLib.wwPlugin.saveSettings).toHaveBeenCalledTimes(1);
        expect(wwLib.wwPlugin.createDesignPlugin).toHaveBeenCalledTimes(1);
        expect(pluginsById[plugin.id].settings.id).toBe('settings-1');
    });

    it('counts a linked plugin as installed even when its settings failed to load', () => {
        pluginsById[plugin.id] = { ...plugin, settings: {} };
        expect(wwPluginHelper.isPluginInstalled(plugin.id)).toBe(true);
    });

    it('leaves a plugin the project already has untouched', async () => {
        pluginsById[plugin.id] = { ...plugin, settings: { id: 'existing-settings' } };
        await wwPluginHelper.installPlugin(plugin);

        expect(wwLib.wwPlugin.saveSettings).not.toHaveBeenCalled();
        expect(pluginsById[plugin.id].settings.id).toBe('existing-settings');
    });

    it('completes the project link on retry when only the link failed, keeping the saved settings', async () => {
        wwLib.wwPlugin.createDesignPlugin.mockRejectedValueOnce(new Error('offline'));
        const failed = wwPluginHelper.installPlugin(plugin);
        finishSave();
        await expect(failed).rejects.toThrow('offline');
        // The store keeps what the first attempt put there.
        expect(pluginsById[plugin.id].settings.id).toBe('settings-1');

        await wwPluginHelper.installPlugin(plugin);

        expect(wwLib.wwPlugin.saveSettings).toHaveBeenCalledTimes(1);
        expect(wwLib.wwPlugin.createDesignPlugin).toHaveBeenCalledTimes(2);
        expect(wwLib.wwAsyncScripts.loadComponent).toHaveBeenCalledTimes(1);
        expect(pluginsById[plugin.id].settings.id).toBe('settings-1');

        // Once linked, the plugin counts as installed again.
        await wwPluginHelper.installPlugin(plugin);
        expect(wwLib.wwPlugin.createDesignPlugin).toHaveBeenCalledTimes(2);
    });

    it('shows a plugin whose project link failed as not installed until a retry links it', async () => {
        wwLib.wwPlugin.createDesignPlugin.mockRejectedValueOnce(new Error('offline'));
        const failed = wwPluginHelper.installPlugin(plugin);
        finishSave();
        await expect(failed).rejects.toThrow('offline');
        expect(wwPluginHelper.isPluginInstalled(plugin.id)).toBe(false);

        await wwPluginHelper.installPlugin(plugin);
        expect(wwPluginHelper.isPluginInstalled(plugin.id)).toBe(true);
    });

    it('counts the plugin as linked when the project already has the link', async () => {
        const alreadyExists = Object.assign(new Error('Request failed with status code 409'), {
            response: { status: 409, data: { message: 'ALREADY_EXIST' } },
        });
        wwLib.wwPlugin.createDesignPlugin.mockRejectedValueOnce(new Error('timeout'));
        wwLib.wwPlugin.createDesignPlugin.mockRejectedValueOnce(alreadyExists);
        const failed = wwPluginHelper.installPlugin(plugin);
        finishSave();
        await expect(failed).rejects.toThrow('timeout');

        // The first link reached the server: the retry gets a 409 and the plugin is installed.
        await wwPluginHelper.installPlugin(plugin);

        expect(wwLib.wwPlugin.saveSettings).toHaveBeenCalledTimes(1);
        expect(wwLib.wwAsyncScripts.loadComponent).toHaveBeenCalledTimes(1);
        expect(wwPluginHelper.isPluginInstalled(plugin.id)).toBe(true);
    });
});
