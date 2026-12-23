import { expect, it } from 'vitest';
import { resolveEnvironmentFromEnvVariables } from './frontEnv';

it('reads the environment of a generated site from its host when APP_URL does not list it', () => {
    const env = origin => resolveEnvironmentFromEnvVariables({}, origin);
    expect(env('https://acme.staging.weweb.app')).toBe('staging');
    expect(env('https://acme.production.weweb.app')).toBe('production');
    // A production subdomain may itself end in "-staging" on weweb.app.
    expect(env('https://acme-staging.production.weweb.app')).toBe('production');
    expect(env('https://acme-staging.production.weweb-staging.app')).toBe('production');
    expect(env('https://acme.staging.weweb-preprod.app')).toBe('staging');
    // Former names.
    expect(env('https://acme-staging.weweb.io')).toBe('staging');
    expect(env('https://acme-production.weweb.io')).toBe('production');
    expect(env('http://acme-staging.localhost:3160')).toBe('staging');
});
