/**
 * Generated sites have their own domain, `VITE_APP_PUBLISHED_URL` (weweb.app): `<project>.production.weweb.app` in production,
 * `<project>.staging.weweb.app` in staging, and `<project id>-<version>.production.weweb.app` for a version. Projects that don't use
 * it keep their former names under `VITE_APP_PREVIEW_URL`: `<project>-production.weweb.io`, `<project>-staging.weweb.io`
 * and `<project id>-<version>.weweb.io`.
 *
 * Which names a project has comes from weweb-back, as its `generatedSiteNames`: `published` (created after the move) and
 * `moved` (moved there later) use the published domain, `former` keeps the former names.
 */
function domain(name) {
    return (name || '').replace(/^\.+/, '');
}

/** Whether a project, by its `generatedSiteNames`, has its generated sites under the published domain. */
export function usesPublishedNames(generatedSiteNames) {
    if (!domain(import.meta.env.VITE_APP_PUBLISHED_URL)) return false;
    return generatedSiteNames === 'published' || generatedSiteNames === 'moved';
}

export function generatedSiteHost(identifier, env, generatedSiteNames) {
    if (usesPublishedNames(generatedSiteNames)) {
        const published = domain(import.meta.env.VITE_APP_PUBLISHED_URL);
        return env === 'staging' ? `${identifier}.staging.${published}` : `${identifier}.production.${published}`;
    }
    return `${identifier}-${env}.${domain(import.meta.env.VITE_APP_PREVIEW_URL)}`;
}

export function generatedVersionHost(projectId, cacheVersion, generatedSiteNames) {
    const base = usesPublishedNames(generatedSiteNames)
        ? `production.${domain(import.meta.env.VITE_APP_PUBLISHED_URL)}`
        : domain(import.meta.env.VITE_APP_PREVIEW_URL);
    return `${projectId}-${cacheVersion}.${base}`;
}
