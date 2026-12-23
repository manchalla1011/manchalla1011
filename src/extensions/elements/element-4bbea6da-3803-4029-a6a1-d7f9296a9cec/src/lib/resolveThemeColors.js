const VAR_TOKEN_REGEXP = /^var\(\s*(--[^,)]+?)\s*(?:,\s*([\s\S]+?)\s*)?\)$/;

function resolveColorToken(token, rootEl) {
    const match = typeof token === 'string' ? token.match(VAR_TOKEN_REGEXP) : null;
    if (!match) return token;
    const [, cssVarName, fallback] = match;
    if (rootEl && typeof rootEl.ownerDocument?.defaultView?.getComputedStyle === 'function') {
        const computed = rootEl.ownerDocument.defaultView
            .getComputedStyle(rootEl)
            .getPropertyValue(cssVarName)
            .trim();
        if (computed) return computed;
    }
    if (fallback) return fallback.trim();
    return token;
}

export function resolveThemeColors(value, rootEl) {
    if (typeof value === 'string') return resolveColorToken(value, rootEl);
    if (Array.isArray(value)) return value.map(item => resolveThemeColors(item, rootEl));
    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value)) out[key] = resolveThemeColors(value[key], rootEl);
        return out;
    }
    return value;
}
