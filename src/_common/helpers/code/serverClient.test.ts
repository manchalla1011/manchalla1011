import { afterEach, expect, it, vi } from 'vitest';
import client from './serverClient';

const send = vi.hoisted(() => vi.fn());
vi.mock('@better-fetch/fetch', () => ({ createFetch: () => send }));
vi.mock('./backendWorkflows.js', () => ({ getServerUrl: () => 'https://editor.example.test/' }));
vi.mock('@/_manager/use/useSecurityAudit', () => ({ useSecurityAudit: vi.fn() }));
vi.mock('@/_manager/services/chatgptEmbed.js', () => ({ projectServerEmbedHeaders: () => ({}) }));
afterEach(() => vi.clearAllMocks());

it('renews the grant during four slow requests without unblocking queued app calls', async () => {
    const slow = Promise.withResolvers<void>();
    send.mockImplementation((url: string) => (url === '/slow' ? slow.promise : Promise.resolve()));
    const pending = Array.from({ length: 4 }, () => client('/slow'));
    const queued = client('/fifth');
    const renew = client('/ww/canvas/session', { method: 'POST' });
    const refresh = client('/auth/get-session');
    await Promise.resolve();
    expect(send.mock.calls.map(([url]) => url)).toEqual([
        '/slow',
        '/slow',
        '/slow',
        '/slow',
        '/ww/canvas/session',
        '/auth/get-session',
    ]);
    slow.resolve();
    await Promise.all([...pending, queued, renew, refresh]);
    expect(send.mock.lastCall[0]).toBe('/fifth');
});
