import { getAppUrls } from '../core/config.core.js';

// APP_URL in an editor server contains its project editor's slug and legacy UUID origins.
export function acceptsManagementBrowser(headers) {
    const caller = headers.get('origin') ?? headers.get('referer');
    if (!caller) return !['same-site', 'cross-site'].includes(headers.get('sec-fetch-site'));
    try {
        const url = new URL(caller);
        const origins = getAppUrls().filter(Boolean);
        if (origins.includes(url.origin)) return true;
        if (process.env.WEWEB_ENV !== 'local' || url.protocol !== 'http:' || url.port !== '4040') return false;
        if (url.hostname === 'localhost') return true;
        return origins.some(origin => new URL(origin).hostname === url.hostname && url.hostname.endsWith('-editor.localhost'));
    } catch {
        return false;
    }
}
