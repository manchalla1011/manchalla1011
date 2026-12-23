import type { Plugin, ResolvedConfig } from 'vite';

// A `<style>` block of a page's HTML (the project's custom code), as Vite names it before `vite:css-post` minifies it.
// `style=""` attributes (`&inline-css&style-attr&`) are never minified, so they are left out.
const INLINE_STYLE_BLOCK_ID = /[?&]html-proxy&inline-css&index=\d+\.css$/;
const LIGHTNINGCSS_MINIFY_ERROR = '[lightningcss minify]';
// The `ParserError` kinds of Lightning CSS 1.33 (`src/error.rs`), sent to Node as `error.data.type`. Its printer and
// minifier errors, and anything that isn't a CSS error (e.g. the native module failing to load), are not in this list.
const LIGHTNINGCSS_PARSER_ERROR_TYPES = new Set([
    'AtRuleBodyInvalid',
    'AtRulePreludeInvalid',
    'AtRuleInvalid',
    'EndOfInput',
    'InvalidDeclaration',
    'InvalidMediaQuery',
    'EmptyBracketInCondition',
    'InvalidNesting',
    'DeprecatedNestRule',
    'DeprecatedCssModulesValueRule',
    'InvalidPageSelector',
    'InvalidValue',
    'QualifiedRuleInvalid',
    'SelectorError',
    'UnexpectedImportRule',
    'UnexpectedNamespaceRule',
    'UnexpectedToken',
    'MaximumNestingDepth',
]);
const CSS_POST_PLUGIN_NAME = 'vite:css-post';

type TransformHandler = (this: unknown, code: string, id: string, ...rest: unknown[]) => unknown;

/**
 * Vite 8.3 minifies each inline `<style>` block of the page HTML with Lightning CSS, which throws on invalid CSS that
 * browsers just ignore (e.g. `transition: a 1s !important, b 1s !important`), and that failed the whole publish
 * (WW-7089). Vite has no per-block option, so this wraps `vite:css-post`: when Lightning CSS throws on one inline
 * `<style>` block because it can't parse it, that block is kept as PostCSS left it (not minified), a warning is logged
 * and the build goes on. Every other block, bundled CSS and any other error (Lightning CSS ones included) keep Vite's
 * behavior.
 */
export function createInlineStyleMinifyFallbackPlugin(): Plugin {
    return {
        name: 'weweb-inline-style-minify-fallback',
        apply: 'build',
        configResolved(config) {
            wrapCssPostTransform(config);
        },
    };
}

export function wrapCssPostTransform(config: ResolvedConfig) {
    const cssPostPlugin = config.plugins.find(plugin => plugin.name === CSS_POST_PLUGIN_NAME);
    const transform = cssPostPlugin?.transform;
    if (!transform || typeof transform !== 'object' || typeof transform.handler !== 'function') {
        config.logger.warn(
            `[weweb] "${CSS_POST_PLUGIN_NAME}" transform not found: an invalid custom code <style> block will fail the build.`
        );
        return;
    }

    const minifyingHandler = transform.handler as TransformHandler;
    const handler: TransformHandler = async function (code, id, ...rest) {
        try {
            return await minifyingHandler.call(this, code, id, ...rest);
        } catch (error) {
            if (!INLINE_STYLE_BLOCK_ID.test(id) || !isLightningCssParserError(error)) throw error;

            config.logger.warn(
                `[weweb] Kept a <style> block of the custom code unminified, Lightning CSS could not parse it: ${id}\n` +
                    `${error.message}${typeof error.frame === 'string' ? `\n${error.frame}` : ''}`
            );
            return await runWithoutCssMinify(config, () => minifyingHandler.call(this, code, id, ...rest));
        }
    };
    transform.handler = handler as typeof transform.handler;
}

type LightningCssParserError = SyntaxError & { frame?: unknown };

/**
 * Vite prefixes every exception of its Lightning CSS minify step with `[lightningcss minify]`, including failures that
 * have nothing to do with the CSS. Only a parser error counts: Lightning CSS throws it as a `SyntaxError` carrying the
 * parsed `source`, the `loc` of the error (Vite rewrites it to `{ line, column }`) and its kind in `data.type`.
 */
export function isLightningCssParserError(error: unknown): error is LightningCssParserError {
    if (!(error instanceof SyntaxError) || !error.message.startsWith(LIGHTNINGCSS_MINIFY_ERROR)) return false;
    const { source, loc, data } = error as SyntaxError & { source?: unknown; loc?: unknown; data?: unknown };
    return (
        typeof source === 'string' &&
        isRecord(loc) &&
        typeof loc.line === 'number' &&
        typeof loc.column === 'number' &&
        isRecord(data) &&
        typeof data.type === 'string' &&
        LIGHTNINGCSS_PARSER_ERROR_TYPES.has(data.type)
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * `vite:css-post` reads `config.build.cssMinify` synchronously, before its first `await`, and with minification off
 * an inline `<style>` block is handled without any `await`. Switching the option off only for that synchronous call
 * therefore affects no other block being transformed at the same time.
 */
function runWithoutCssMinify<T>(config: ResolvedConfig, run: () => T): T {
    const build = config.build as { cssMinify: ResolvedConfig['build']['cssMinify'] };
    const cssMinify = build.cssMinify;
    build.cssMinify = false;
    try {
        return run();
    } finally {
        build.cssMinify = cssMinify;
    }
}
