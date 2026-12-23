import { workflowResultWriters } from './workflowResults';
import type { DataStateRefs } from './state';
import type { Collection, Formula, Workflow, PageParameterVariable, PluginTrigger } from '../entities';
import type { DataState } from './state';
import { isEqual, omit, set } from 'lodash-es';
import { markRaw, toRaw } from 'vue';

/** Private hydration and history writers. Native consumers use the store's commands. */

export function useDataWriters({ stateRefs }: { stateRefs: DataStateRefs }) {
    const writers = {
        setCollection(collection: Collection, { preserveSingleValue = false } = {}): void {
            if (!stateRefs.collections.value[collection.id])
                stateRefs.collections.value[collection.id] = {} as Collection;
            for (const key in collection) {
                if (key === 'data') {
                    if (
                        preserveSingleValue &&
                        collection.type === 'single' &&
                        collection.data != null &&
                        typeof collection.data !== 'object'
                    ) {
                        set(stateRefs.collections.value[collection.id], 'data', collection.data);
                        continue;
                    }
                    if (collection.data) {
                        set(stateRefs.collections.value[collection.id], 'data', markRaw(toRaw(collection.data)));
                    } else {
                        set(stateRefs.collections.value[collection.id], 'data', null);
                    }
                } else if (key === 'fields') {
                    if (Object.keys(collection.fields).length || !stateRefs.collections.value[collection.id].fields)
                        set(stateRefs.collections.value[collection.id], 'fields', collection.fields);
                } else if (key === 'offset' || key === 'total') {
                    set(stateRefs.collections.value[collection.id], key, collection[key] || 0);
                } else set(stateRefs.collections.value[collection.id], key, collection[key]);
            }
        },
        setCollectionOffset({ collectionId, offset }: { collectionId: string; offset: number }): void {
            if (!stateRefs.collections.value[collectionId]) return;
            set(stateRefs.collections.value[collectionId], 'offset', offset);
        },
        deleteCollection(collectionId: string): void {
            delete stateRefs.collections.value[collectionId];
        },
         setCollectionFetching({
            id,
            isFetching,
            isFetched,
        }: {
            id: string;
            isFetching: boolean;
            isFetched?: boolean;
        }): void {
            set(stateRefs.collections.value[id], 'isFetching', isFetching);
            if (isFetched !== undefined) set(stateRefs.collections.value[id], 'isFetched', isFetched);
            else set(stateRefs.collections.value[id], 'isFetched', !isFetching);
        },
        // Variables
        setPageParameterVariable(variable: PageParameterVariable): void {
            if (!stateRefs.pageParameterVariables.value[variable.id]) {
                stateRefs.pageParameterVariables.value[variable.id] = variable;
            } else {
                Object.assign(stateRefs.pageParameterVariables.value[variable.id], variable);
            }
        },
        removePageParameterVariables(): void {
            stateRefs.pageParameterVariables.value = {};
        },
        // Formulas
        setFormula(formula: Formula): void {
            set(stateRefs.formulas.value, formula.id, formula);
        },
         setPluginFormula(formula: Formula): void {
            set(stateRefs.pluginFormulas.value, formula.id, formula);
        },
        /*=============================================m_ÔÔ_m=============================================\
        WORKFLOWS
    \================================================================================================*/
        ...workflowResultWriters(stateRefs.workflowsResults),
        initGlobalWorkflow(workflowData: Workflow): void {
            set(stateRefs.globalWorkflows.value, workflowData.id, workflowData);
        },
        setGlobalWorkflow(workflowData: Workflow): void {
            const currentWorkflow = stateRefs.globalWorkflows.value[workflowData.id];
            if (currentWorkflow?.version !== undefined && workflowData.version === undefined) {
                set(stateRefs.globalWorkflows.value, workflowData.id, {
                    ...workflowData,
                    version: currentWorkflow.version,
                });
                return;
            }
            set(stateRefs.globalWorkflows.value, workflowData.id, workflowData);
        },
     };
    return writers;
}

export type DataWriters = ReturnType<typeof useDataWriters>;
