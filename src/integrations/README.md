# Integration runtime

Discovery is separate from provider code. Each of the 44 providers exports explicit maps of saved action IDs, hooks, table views and storage factories. Its generated `definition.ts` contains metadata and literal dynamic imports only. No SDK, client or request credential belongs in a definition.

```ts
// example.actions.ts
export const actions = Object.freeze({
    'example/get-item': async ({ args }, context) => {
        const client = createClient(context.connection);
        return client.get(args.id);
    },
});
```

Run `npm run integrations:generate` after changing exports. `npm run integrations:check` checks provider descriptors without replacing a publisher's selected root catalog. Build and test commands run this check automatically. The compatibility fixture records the pre-refactor saved IDs. Existing projects keep their identifiers, including the unprefixed native WeWeb actions and workflow-call suffixes.

`createIntegrationRuntime(definitions)` accepts an explicit catalog. Workflow and hook executors accept this port through `createWorkflowCore(runtime)` and `createHookExecutor(runtime)`. Use `runtime.open(context).actions.execute(id, action, helpers)` for invocation. Loading is single-flight per capability; a rejected loader is evicted. Native ESM may itself cache failed module evaluation. Provider operations are never automatically retried. Responses and async iterators retain their identity and lifetime.

Only implementation code and factories are cached, with factory caches isolated by runtime identity. An invocation carries its selected runtime on an internal symbol that follows nested and row-mapping context copies; formula/debug payloads do not expose it. Native sub-workflow calls receive the parent executor through a helper. Actions receive the current invocation context. Formula clients are constructed lazily from that invocation's connection configuration, after an awaited preparation boundary; synchronous formula getters never return promises. The historical `supabase` and `xano` names stay reserved even in pruned catalogs. Plain configurations do not load formula SDKs. Storage disk acquisition is asynchronous so only the selected driver loads. Existing storage driver instances remain scoped to the editor snapshot. Better Auth construction is explicit and cached by the selected database pool.

Authentication hooks remain awaited and fail closed when the configured hook is absent. Webhook path selection remains fixed at startup/build, with fresh secrets and enable/path checks in the editor. Raw-body signatures, same-path candidate ordering and final fallbacks remain in place. Auth routes and editor middleware retain their existing protection.

Editors ship the complete lightweight catalog so a new integration can be used after a build. Published and exported projects retain project-based pruning, including the conservative fallback for unknown integration references. Code splitting emits SDK chunks; the publisher includes every dist file while renaming the entry to `index.mjs`.

The benchmark scripts measure fresh local Node processes with a synthetic backend response and no remote APIs or database. `benchmark-integrations.mjs` measures the compiled Lambda entry, first native workflow response and warm calls. `benchmark-integration-builds.mjs` builds identical core-only and auth/PostgreSQL fixtures on both source trees. These figures describe local runtime loading, not AWS INIT duration or production endpoint latency.
