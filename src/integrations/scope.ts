/** Invocation-owned runtime identity. Enumerable symbols survive nested/mapping context spreads,
 * but are absent from JSON/debug payloads and the public formula context. */
export const integrationRuntimeScope = Symbol('integrationRuntime');
