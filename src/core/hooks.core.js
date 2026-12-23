import { integrationRuntime } from '../integrations/catalog.ts';

export function createHookExecutor(runtime) {
    return { execute: (context, hook, event) => runtime.callHook(hook || '', context, event) };
}

export default createHookExecutor(integrationRuntime);
