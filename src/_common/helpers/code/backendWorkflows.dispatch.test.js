/* global Headers, Request, Response */
import '@/pinia/domainFixtures.test-support';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// The editor server's own path handling and weweb-back's router, as they run behind the editor's Test and Preview.
// The router needs weweb-back's dependencies (hono): run `npm ci` in services/weweb-back first.
import { normalizeWorkflowPath } from '../../../../../weweb-lambda-back-publisher/server/src/routes/workflows/lateResponse.ts';

const WEWEB_BACK_ROUTER = '../../../../../weweb-back/core/back/workflowRouter.core.js';
const requireFromHere = createRequire(import.meta.url);
const { matchWorkflowByPath } = requireFromHere(WEWEB_BACK_ROUTER);
const requireFromWewebBack = createRequire(requireFromHere.resolve(WEWEB_BACK_ROUTER));
const { SmartRouter } = requireFromWewebBack('hono/router/smart-router');
const { RegExpRouter } = requireFromWewebBack('hono/router/reg-exp-router');
const { TrieRouter } = requireFromWewebBack('hono/router/trie-router');
const { Hono } = requireFromWewebBack('hono');

// The editor server reads the workflow path from Hono's c.req.path (executeEditorWorkflow): it decodes what
// decodeURI decodes, but keeps reserved characters (%3A, %23…) and "%25" encoded.
const editorServer = new Hono();
editorServer.all('*', c => c.json({ path: c.req.path }));
async function readPathAsEditorServer(url, method) {
    const response = await editorServer.request(new Request(url, { method }));
    return (await response.json()).path;
}

// weweb-back's matchWorkflowByPath before this change (main at a641d02ce4): saved paths as they are, no workflow id.
function previousMatchWorkflowByPath(workflows, method, path) {
    const router = new SmartRouter({ routers: [new RegExpRouter(), new TrieRouter()] });
    for (const workflow of workflows) {
        const wfMethod = (workflow.meta?.method || 'POST').toUpperCase();
        const wfPath =
            workflow.trigger === 'ww-api'
                ? workflow.meta?.path || `/ww/workflows/${workflow.id}`
                : `/ww/workflows/${workflow.id}`;
        router.add(wfMethod, wfPath.replace(/\{(\w+)\}/g, ':$1'), workflow.id);
    }
    const result = router.match(method.toUpperCase(), path);
    return result && result[0]?.length ? { workflowId: result[0][0][0] } : null;
}

// The project editor runtimes the new editor can meet: its server may not be updated yet, or its update may have
// failed, and then the ww-editor-workflow-id header is ignored and the workflow is picked by path alone.
const RUNTIMES = {
    'updated editor server': (saved, method, path, workflowId) =>
        matchWorkflowByPath(saved, method, path, { workflowId }),
    'previous editor server, updated weweb-back': (saved, method, path) => matchWorkflowByPath(saved, method, path),
    'previous editor server, previous weweb-back': (saved, method, path) =>
        previousMatchWorkflowByPath(saved, method, path),
};

const { flushHistory } = vi.hoisted(() => ({ flushHistory: vi.fn() }));

vi.mock('@/wwLib/servicesManager/wwEditorHistory', () => ({ default: { flushHistory } }));
vi.mock('@/pinia/variables.js', () => ({ useVariablesStore: () => ({ values: {} }) }));
// The real request client (wwServerClient, better-fetch) builds and sends the request: only the network is stubbed.
vi.mock('@/_manager/use/useSecurityAudit', () => ({ useSecurityAudit: () => ({ showSecurityAudit: vi.fn() }) }));
vi.mock('@/_manager/services/chatgptEmbed.js', () => ({ projectServerEmbedHeaders: () => ({}) }));
vi.mock('./customCode.js', () => ({ getValue: vi.fn(value => value) }));
vi.mock('./workflows.js', () => ({ convertErrorToObject: vi.fn(error => error) }));

const fetchMock = vi.fn();

function apiWorkflow(id, path, method = 'POST') {
    return { id, name: id, type: 'back', trigger: 'ww-api', meta: { method, path }, parameters: {}, actions: {} };
}

function saveWorkflows(savedWorkflows) {
    wwLib.$store.getters['data/getBackendWorkflows'] = Object.fromEntries(savedWorkflows.map(w => [w.id, w]));
}

// What the editor sends for this workflow, and the workflow each runtime then selects among `savedWorkflows`, the
// way the editor server forwards it: the path fetch received, read as the server reads it (decodeURI, without /api),
// plus the ww-editor-workflow-id header when the server reads it.
async function dispatchFromEditor(workflow, savedWorkflows) {
    const { testBackendWorkflow } = await import('./backendWorkflows.js');
    saveWorkflows(savedWorkflows);
    fetchMock.mockClear();

    const { error } = await testBackendWorkflow(workflow, {}, { isTest: true }, {});
    if (!fetchMock.mock.calls.length) return { sent: false, error };

    const [[url, init]] = fetchMock.mock.calls;
    const requestPath = new URL(url).pathname;
    const workflowPath = normalizeWorkflowPath(await readPathAsEditorServer(url, init.method));
    const selectedBy = Object.fromEntries(
        Object.entries(RUNTIMES).map(([runtime, match]) => [
            runtime,
            match(savedWorkflows, init.method, workflowPath, new Headers(init.headers).get('ww-editor-workflow-id'))
                ?.workflowId ?? null,
        ])
    );

    return { sent: true, requestPath, workflowPath, headers: new Headers(init.headers), selectedBy };
}

// The path main's testBackendWorkflow sent for an endpoint path: the same URL, through the same request client.
async function requestPathSentBefore(path, method) {
    const { getApiPath, getServerUrl } = await import('./backendWorkflows.js');
    const { requestWithOptionalSSE } = await import('./editorRequests.ts');
    fetchMock.mockClear();
    await requestWithOptionalSSE({ url: getServerUrl() + getApiPath() + path, requestOptions: { method } });
    return new URL(fetchMock.mock.calls[0][0]).pathname;
}

function allRuntimes(workflowId) {
    return Object.fromEntries(Object.keys(RUNTIMES).map(runtime => [runtime, workflowId]));
}

// Paths the browser or the editor server rewrite before the router reads them: the updated editor server finds no
// route for the selected workflow there (404), so only "the selected one or none" is checked for them.
const SWEEP_REWRITTEN_PATHS = ['status?id=1', 'students\\me', './status', 'stream/status', 'a:b', 'st%61tus'];
const SWEEP_CHUNK_SIZE = 1000;
const SWEEP_MIN_OUTCOMES = 50;

// The saved endpoints the sweep combines: their sets of 2 and 3 routes.
function sweepSets() {
    const paths = [
        'status',
        '/status',
        '{slug}',
        '/{slug}',
        'students/me',
        '/students/me',
        'students/{id}',
        '/students/{studentId}',
        'student-profile-update',
        'ww/workflows/wf-0',
        // Hono's optional, constrained and wildcard tokens: the "/" before them is optional or matched too.
        'students',
        '/students/:id?',
        'students/{id}?',
        '/students/:id{[0-9]+}',
        '/:rest{.+}',
        '/students/*',
        ...SWEEP_REWRITTEN_PATHS,
    ];
    // Saved paths the request client encodes ("a:b" is sent as /a%3Ab, "st%61tus" as /st%2561tus), next to the saved
    // path the server then reads.
    const ENCODED_PATHS = ['/a%3Ab', '/st%2561tus'];
    const routes = [
        ...paths.flatMap(path => ['POST', 'GET'].map(method => ({ path, method }))),
        ...ENCODED_PATHS.map(path => ({ path, method: 'GET' })),
    ];
    const sets = [];
    for (let i = 0; i < routes.length; i++) {
        for (let j = i + 1; j < routes.length; j++) {
            sets.push([routes[i], routes[j]]);
            for (let k = j + 1; k < routes.length; k++) sets.push([routes[i], routes[j], routes[k]]);
        }
    }
    return sets;
}

function chunk(items, size) {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
    return chunks;
}

describe('backend workflow dispatch from the editor to weweb-back', () => {
    beforeEach(async () => {
        flushHistory.mockReset();
        flushHistory.mockResolvedValue();
        fetchMock.mockReset();
        fetchMock.mockImplementation(
            async () => new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
        );
        globalThis.fetch = fetchMock;

        globalThis.localStorage = { getItem: vi.fn(() => 'false') };
        globalThis.window = { location: { origin: 'https://example-editor.weweb.io' } };
        globalThis.FileList = class FileList {};

        wwLib.$pinia = {};
        wwLib.$socket = { id: 'socket-id' };
        wwLib.$store.dispatch = vi.fn();
        wwLib.$store.getters['manager/getUser'] = { id: 'user-id' };
        wwLib.$store.getters['data/getWorkflowResults'] = () => undefined;
        // The editor's global request client (set by _manager/main.js), built once window.location is set.
        globalThis.wwServerClient ||= (await import('./serverClient.ts')).default;
    });

    it.each(['POST', 'GET'])(
        'never runs the other workflow when %s endpoints are saved as "status" and "/status", on any runtime',
        async method => {
            const slashless = apiWorkflow('wf-slashless', 'status', method);
            const slashed = apiWorkflow('wf-slashed', '/status', method);

            for (const savedWorkflows of [
                [slashless, slashed],
                [slashed, slashless],
            ]) {
                // "status" would be called at /api/status, where a runtime that ignores the workflow id runs
                // "/status": the editor refuses before sending anything.
                const refused = await dispatchFromEditor(slashless, savedWorkflows);
                expect(refused.sent).toBe(false);
                expect(refused.error.message).toContain('"wf-slashed" (' + method + ' /status) can also answer');

                // "/status" is sent as before this change, and every runtime runs it.
                const sent = await dispatchFromEditor(slashed, savedWorkflows);
                expect(sent.requestPath).toBe('/api/status');
                expect(sent.selectedBy).toEqual(allRuntimes('wf-slashed'));
            }
        }
    );

    it('refuses an endpoint saved without "/" when a route parameter of another endpoint covers its path', async () => {
        const endpoint = apiWorkflow('wf-me', 'students/me', 'GET');
        const byId = apiWorkflow('wf-by-id', '/students/{studentId}', 'GET');

        const { sent, error } = await dispatchFromEditor(endpoint, [byId, endpoint]);

        expect(sent).toBe(false);
        expect(error.message).toContain('"wf-by-id" (GET /students/{studentId})');
    });

    it.each([
        ['/students/:id?', 'students'],
        ['/students/{id}?', 'students'],
        ['/students/:id{[0-9]+}', 'students/42'],
        ['/files/:rest{.+}', 'files/a/b'],
        ['/:rest{.+}', 'students'],
        ['/students/*', 'students'],
    ])(
        'refuses an endpoint saved without "/" when the optional, constrained or wildcard route %s covers it',
        async (otherPath, path) => {
            const endpoint = apiWorkflow('wf-selected', path, 'GET');
            const other = apiWorkflow('wf-other', otherPath, 'GET');

            // Every runtime that ignores the workflow id runs the other endpoint on this path.
            for (const savedWorkflows of [
                [other, endpoint],
                [endpoint, other],
            ]) {
                const { sent, error } = await dispatchFromEditor(endpoint, savedWorkflows);
                expect(sent).toBe(false);
                expect(error.message).toContain(`"wf-other" (GET ${otherPath})`);
            }
        }
    );

    // The saved path, then the route of another endpoint that answers where the request client and the editor
    // server take it: the client cuts at "?", encodes each segment (":" → %3A, "#" → %23, "%" → %25, "\\" → %5C)
    // and resolves "." and ".." segments; the server decodes what decodeURI decodes, keeps %25, strips /api/stream.
    it.each([
        ['users?id=1', '/users'],
        ['a:b', '/a%3Ab'],
        ['status#x', '/status%23x'],
        ['st%61tus', '/st%2561tus'],
        ['students\\me', '/students\\me'],
        ['./status', '/status'],
        ['students/../x', '/x'],
        ['stream/status', '/status'],
    ])('refuses an endpoint saved as %j when the path the request carries reaches %s', async (path, otherPath) => {
        const endpoint = apiWorkflow('wf-selected', path, 'GET');
        const other = apiWorkflow('wf-other', otherPath, 'GET');

        // Sent alone, the request reaches a path where a runtime that ignores the workflow id runs the other
        // endpoint once it is saved.
        const alone = await dispatchFromEditor(endpoint, [endpoint]);
        expect(alone.sent).toBe(true);
        for (const savedWorkflows of [
            [other, endpoint],
            [endpoint, other],
        ]) {
            for (const runtime of Object.keys(RUNTIMES).slice(1)) {
                expect(RUNTIMES[runtime](savedWorkflows, 'GET', alone.workflowPath)?.workflowId).toBe('wf-other');
            }

            const { sent, error } = await dispatchFromEditor(endpoint, savedWorkflows);
            expect(sent).toBe(false);
            expect(error.message).toContain(`"wf-other" (GET ${otherPath})`);
        }
    });

    it('runs an endpoint saved without "/" when no other endpoint answers on its path', async () => {
        const endpoint = apiWorkflow('wf-profile', 'student-profile-update');
        const savedWorkflows = [
            endpoint,
            apiWorkflow('wf-other', '/other'),
            apiWorkflow('wf-get-profile', '/student-profile-update', 'GET'),
        ];

        const { requestPath, selectedBy } = await dispatchFromEditor(endpoint, savedWorkflows);

        expect(requestPath).toBe('/api/student-profile-update');
        // The previous weweb-back doesn't know paths saved without "/": no workflow runs (404), as before this change.
        expect(selectedBy).toEqual({
            'updated editor server': 'wf-profile',
            'previous editor server, updated weweb-back': 'wf-profile',
            'previous editor server, previous weweb-back': null,
        });
    });

    // Every set of 2 or 3 saved endpoints among these routes (16,215 sets), split in chunks so that each test stays
    // well within Vitest's default timeout.
    it.each(chunk(sweepSets(), SWEEP_CHUNK_SIZE).map((sets, index) => [index * SWEEP_CHUNK_SIZE, sets]))(
        'never runs another workflow than the selected one, whatever the saved endpoints and the runtime (sets from %i)',
        async (_first, sets) => {
            let refused = 0;
            let sentWithAddedSlash = 0;
            for (const set of sets) {
                const savedWorkflows = set.map(({ path, method }, index) => apiWorkflow(`wf-${index}`, path, method));
                for (const selected of savedWorkflows) {
                    const result = await dispatchFromEditor(selected, savedWorkflows);
                    const savedPath = selected.meta.path;
                    if (!result.sent) {
                        expect(savedPath.startsWith('/')).toBe(false);
                        refused++;
                        continue;
                    }
                    if (savedPath.startsWith('/')) {
                        // Sent exactly as before this change: the runtime's choice is the one it already made.
                        expect(result.requestPath).toBe(await requestPathSentBefore(savedPath, selected.meta.method));
                        continue;
                    }
                    sentWithAddedSlash++;
                    for (const workflowId of Object.values(result.selectedBy)) {
                        expect([selected.id, null]).toContain(workflowId);
                    }
                    if (!SWEEP_REWRITTEN_PATHS.includes(savedPath)) {
                        expect(result.selectedBy['updated editor server']).toBe(selected.id);
                    }
                }
            }

            // Both outcomes are exercised in every chunk: the sweep would pass vacuously otherwise.
            expect(refused).toBeGreaterThan(SWEEP_MIN_OUTCOMES);
            expect(sentWithAddedSlash).toBeGreaterThan(SWEEP_MIN_OUTCOMES);
        }
    );

    it('lets a custom request header not replace the selected workflow id', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');
        saveWorkflows([]);

        await testBackendWorkflow(
            apiWorkflow('wf-selected', 'status'),
            {},
            { isTest: true, headers: { 'ww-editor-workflow-id': 'wf-other' } },
            {}
        );

        const [[, init]] = fetchMock.mock.calls;
        expect(new Headers(init.headers).get('ww-editor-workflow-id')).toBe('wf-selected');
    });
});
