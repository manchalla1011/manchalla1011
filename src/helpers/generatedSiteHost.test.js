import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generatedSiteHost, generatedVersionHost } from './generatedSiteHost';

beforeEach(() => {
    vi.stubEnv('VITE_APP_PREVIEW_URL', 'weweb.io');
    vi.stubEnv('VITE_APP_PUBLISHED_URL', '');
});
afterEach(() => vi.unstubAllEnvs());

it('keeps the former names until the published domain is set', () => {
    expect(generatedSiteHost('bright-harbor', 'production', 'published')).toBe('bright-harbor-production.weweb.io');
    expect(generatedSiteHost('bright-harbor', 'staging', 'published')).toBe('bright-harbor-staging.weweb.io');
    expect(generatedVersionHost('project', 42, 'published')).toBe('project-42.weweb.io');
});

it('names projects under the published domain by their recorded site names', () => {
    vi.stubEnv('VITE_APP_PUBLISHED_URL', 'weweb.app');
    expect(generatedSiteHost('bright-harbor', 'production', 'published')).toBe('bright-harbor.production.weweb.app');
    expect(generatedSiteHost('bright-harbor', 'staging', 'moved')).toBe('bright-harbor.staging.weweb.app');
    expect(generatedVersionHost('project', 42, 'moved')).toBe('project-42.production.weweb.app');
    expect(generatedSiteHost('bright-harbor', 'production', 'former')).toBe('bright-harbor-production.weweb.io');
    // Without a value, a project keeps the names it has always had.
    expect(generatedSiteHost('bright-harbor', 'production')).toBe('bright-harbor-production.weweb.io');
});
