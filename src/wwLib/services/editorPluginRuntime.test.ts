import { afterEach, expect, it, vi } from 'vitest';
import { EDITOR_INITIALIZED_PLUGINS, initializesInEditorWindow } from './editorPluginRuntime';

afterEach(() => vi.unstubAllEnvs());

it('initializes only listed plugins and development bundles in the editor window', () => {
    vi.stubEnv('WW_EDITOR_ROLE', 'manager');
    expect(EDITOR_INITIALIZED_PLUGINS.has('f9ef41c3-1c53-4857-855b-f2f6a40b7186')).toBe(true);
    expect(initializesInEditorWindow({ id: 'f9ef41c3-1c53-4857-855b-f2f6a40b7186' })).toBe(true);
    // WeWeb Auth's onLoad only sets the project id and creates the Cognito client from the saved settings.
    expect(initializesInEditorWindow({ id: '6a64802c-52f8-4637-9932-580bf178aaa7' })).toBe(true);
    // Google Tag Manager loads the container chosen in the project.
    expect(initializesInEditorWindow({ id: 'fbf0feec-356b-461b-8738-3b1f44edaf02' })).toBe(false);
    expect(initializesInEditorWindow({ id: 'local-plugin', isDev: true })).toBe(true);
});

it('initializes every plugin in the canvas', () => {
    vi.stubEnv('WW_EDITOR_ROLE', 'canvas');
    expect(initializesInEditorWindow({ id: 'fbf0feec-0000-4000-8000-000000000000' })).toBe(true);
});
