import { tryGetContext } from 'hono/context-storage';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isPlainObject } from '../utils/objectGuards.ts';
import type { DatabaseSchema } from './database/queryBuilder.ts';

export type EditorRuntime = {
    envVariables: Record<'editor' | 'staging' | 'production', Record<string, string | undefined>>;
    connections: Record<string, { id: string; name?: string; integration: string; config: ConnectionConfig }>;
    // Names of the secure variables: their values are masked in workflow logs and debug results (WW-6128).
    secureEnvVariables?: string[];
    databaseSchemas?: Partial<Record<'editor' | 'staging' | 'production', DatabaseSchema | null>>;
};

export function validateEditorRuntime(runtime: unknown): asserts runtime is EditorRuntime {
    if (!isPlainObject(runtime) || !isPlainObject(runtime.connections) || !isPlainObject(runtime.envVariables)) {
        throw new Error('Invalid editor runtime configuration');
    }
    for (const env of ['editor', 'staging', 'production']) {
        if (!isPlainObject(runtime.envVariables[env])) throw new Error('Invalid editor runtime environment');
    }
    if (runtime.databaseSchemas !== undefined && !isPlainObject(runtime.databaseSchemas)) {
        throw new Error('Invalid editor database schema');
    }
    // Older Back versions send no secure names: nothing is masked by value then (WW-6128).
    const secureNames = runtime.secureEnvVariables;
    if (!Array.isArray(secureNames) || !secureNames.every(name => typeof name === 'string')) {
        runtime.secureEnvVariables = [];
    }
}

const attemptRuntime = new AsyncLocalStorage<EditorRuntime>();

export function isEditorRuntimeEnabled(): boolean {
    return (
        process.env.ENV === 'editor' && !(process.env.WEWEB_ENV === 'local' && process.env.NODE_ENV === 'production')
    );
}

export function runWithEditorRuntime<T>(runtime: EditorRuntime, execute: () => T): T {
    return attemptRuntime.run(runtime, execute);
}

export function getEditorRuntime(): EditorRuntime | undefined {
    return (
        attemptRuntime.getStore() ||
        tryGetContext<{ Variables: { editorRuntime: EditorRuntime } }>()?.get('editorRuntime')
    );
}
