import { afterEach, describe, expect, it, vi } from 'vitest';
import loadEditor from './loadEditor.js';

vi.mock('@/pinia/editor/agents', () => ({ useAgentsStore: () => ({ clear: vi.fn(), add: vi.fn() }) }));
vi.mock('@/pinia/editor/mcpServer', () => ({ useMcpServerStore: () => ({ set: vi.fn() }) }));
vi.mock('@/_manager/integrations/ai-gateway/ai-gateway-models.store.ts', () => ({
    useAiGatewayModelsStore: () => ({ ensureCatalog: () => new Promise(() => {}) }),
}));
vi.mock('@/_manager/helpers/formValidationRules', () => ({}));

// Any wwLib path is a callable stub; each call is logged by its path.
function stubLib(calls, path = 'wwLib') {
    return new Proxy(function () {}, {
        get: (_target, key) => stubLib(calls, `${path}.${String(key)}`),
        set: () => true,
        apply: () => {
            calls.push(path);
            return stubLib(calls, `${path}()`);
        },
    });
}

describe('loadEditor', () => {
    afterEach(() => vi.unstubAllGlobals());

    // A `?ww_project_key` link opens the key form once the design is set: the endpoints it lists must be there (F-20).
    it('loads the endpoints before waiting for the app user', () => {
        const calls = [];
        vi.stubGlobal('wwLib', stubLib(calls));
        vi.stubGlobal('wwServerClient', () => {
            calls.push('wwServerClient');
            return new Promise(() => {});
        });

        loadEditor({
            design: { name: 'Project', langs: [] },
            designVersion: {},
            organization: {},
            user: { isEmailVerified: true },
            projectAuth: { integration: 'weweb-auth' },
            back: { isServerSetup: { editor: true }, isNeonSetup: {} },
            workflows: [{ id: 'endpoint', type: 'back', trigger: 'ww-api' }],
        });

        expect(calls).toContain('wwServerClient');
        expect(calls.indexOf('wwLib.store.data.initGlobalWorkflows')).toBeGreaterThan(-1);
        expect(calls.indexOf('wwLib.store.data.initGlobalWorkflows')).toBeLessThan(calls.indexOf('wwServerClient'));
    });
});
