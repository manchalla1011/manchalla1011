import { set } from 'lodash-es';
import type { DataStateRefs } from './state';

// Runtime and editor tests store results separately, with identical update semantics.
export function workflowResultWriters(results: DataStateRefs['workflowsResults']) {
    return {
        setWorkflowActionResult({
            workflowId,
            actionId,
            result,
            error,
            config,
        }: {
            workflowId: string;
            actionId: string;
            result: unknown;
            error?: unknown;
            config?: unknown;
        }): void {
            set(results.value, `${workflowId}.${actionId}.result`, result);
            set(results.value, `${workflowId}.${actionId}.error`, error);
            if (config !== undefined) {
                set(results.value, `${workflowId}.${actionId}.config`, config);
            }
        },
        setWorkflowDebugMetadata({ workflowId, metadata }: { workflowId: string; metadata: unknown }): void {
            set(results.value, `${workflowId}.__metadata`, metadata || null);
        },
        setWorkflowError({ workflowId, value }: { workflowId: string; value: unknown }): void {
            set(results.value, `${workflowId}.error`, value);
        },
        setWorkflowActionLoop({
            workflowId,
            actionId,
            loop,
        }: {
            workflowId: string;
            actionId: string;
            loop: unknown;
        }): void {
            set(results.value, `${workflowId}.${actionId}.loop`, loop);
        },
        setWorkflowActionStream({
            workflowId,
            actionId,
            stream,
        }: {
            workflowId: string;
            actionId: string;
            stream: unknown;
        }): void {
            set(results.value, `${workflowId}.${actionId}.stream`, stream);
        },
        setWorkflowVariable({
            workflowId,
            actionId,
            value,
            type,
            scopeId,
        }: {
            workflowId: string;
            actionId: string;
            value: unknown;
            type: string;
            scopeId?: string;
        }): void {
            set(results.value, `${workflowId}.variables.${actionId}`, { value, type, scopeId });
        },
        deleteWorkflowVariable({ workflowId, actionId }: { workflowId: string; actionId: string }): void {
            if (results.value[workflowId]?.variables) {
                delete results.value[workflowId].variables[actionId];
            }
        },
        resetWorkflowsResult(): void {
            results.value = {};
        },
        resetWorkflowResult({ workflowId }: { workflowId: string }): void {
            if (results.value[workflowId]) {
                const variables = results.value[workflowId].variables;
                results.value[workflowId] = variables ? { variables } : {};
            }
        },
    };
}
