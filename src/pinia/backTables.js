import { defineStore } from 'pinia';
import { reactive, watch } from 'vue';
 
// A table of the project's own schema is named as is; one WeWeb manages (auth, agents) as schema.name.
export const tableKeyOf = (table, schema) => (schema && schema !== 'public' ? `${schema}.${table}` : table);

export const useBackTablesStore = defineStore('backTables', () => {
    const integrationsStore = wwLib.store.integrations;
    const tables = reactive({
        editor: {},
        staging: {},
        production: {},
    });
    // Read-only tables WeWeb manages, keyed by schema.name: kept apart so they never reach the write actions.
    const nativeTables = reactive({
        editor: {},
        staging: {},
        production: {},
    });
    const integrationTables = reactive({});
    const isLoading = reactive({
        editor: true,
        staging: true,
        production: true,
    });

    /* wwFront:start */
    // eslint-disable-next-line no-undef
    Object.assign(integrationTables, {"fffe3ca6-f47f-41b3-a819-65d524f97725":{"id":"fffe3ca6-f47f-41b3-a819-65d524f97725","name":"businesses","description":"Business profiles, contact details, and timezone configuration","integration":"supabase","config":{"table":"businesses"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"85d0e83e-061c-4d08-a2e1-7d00028e4e82":{"id":"85d0e83e-061c-4d08-a2e1-7d00028e4e82","name":"customers","description":"Customer directory records scoped by business_id","integration":"supabase","config":{"table":"customers"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"71df5ae6-8527-417c-8e3f-c10dd161d0fd":{"id":"71df5ae6-8527-417c-8e3f-c10dd161d0fd","name":"calls","description":"Inbound and outbound call logs with AI summaries and SMS recovery status","integration":"supabase","config":{"table":"calls"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"1affdbdd-723c-403a-a15f-3a09f75fdcf8":{"id":"1affdbdd-723c-403a-a15f-3a09f75fdcf8","name":"appointments","description":"Scheduled customer service bookings and technician assignments","integration":"supabase","config":{"table":"appointments"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"2aced071-1235-4c60-bde4-ab2f794e30a7":{"id":"2aced071-1235-4c60-bde4-ab2f794e30a7","name":"technicians","description":"Technician directory, skills, and availability status","integration":"supabase","config":{"table":"technicians"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"fa46d38a-3ceb-49c8-8334-6289e86faa72":{"id":"fa46d38a-3ceb-49c8-8334-6289e86faa72","name":"business_users","description":"Multi-tenant user-to-business membership and roles","integration":"supabase","config":{"table":"business_users"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"56d3611a-1150-4ffc-a27f-10b89bc1611e":{"id":"56d3611a-1150-4ffc-a27f-10b89bc1611e","name":"jobs","description":"Active and completed service jobs with completion notes","integration":"supabase","config":{"table":"jobs"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"},"abbcdc2d-8f5e-47eb-93f8-1a57cd0a10e5":{"id":"abbcdc2d-8f5e-47eb-93f8-1a57cd0a10e5","name":"leads","description":"Customer service enquiries and follow-up tracking","integration":"supabase","config":{"table":"leads"},"connectionId":"1cb11b9d-1f03-4b1e-9156-b270a8a76dd8","type":"front"}});
    /* wwFront:end */

    const setTablesState = (env, data = []) => {
        if (!tables[env]) return;
        tables[env] = data.reduce((acc, table) => {
            acc[table.name] = table;
            return acc;
        }, {});
    };

    let loadTables = async () => {};

 
    const isIntegrationTable = tableIdentifier => {
        return tableIdentifier && tableIdentifier.includes('/');
    };

    const getTableInfo = tableIdentifier => {
        if (isIntegrationTable(tableIdentifier)) {
            const [integration, id] = tableIdentifier.split('/');
            const table = integrationTables[id];
            if (!table) return null;

            return {
                id: table.id,
                name: table.name,
                integration,
                connectionId: table.connectionId,
                config: table.config,
                icon: integrations?.[integration]?.icon || `logos/${integration}`,
                rawTable: table,
            };
        }

        const nativeTable = nativeTables.editor[tableIdentifier];
        if (nativeTable) {
            return {
                id: tableIdentifier,
                name: nativeTable.name,
                schema: nativeTable.schema,
                integration: null,
                connectionId: null,
                config: null,
                icon: 'logos/weweb',
                rawTable: nativeTable,
            };
        }

        const table = tables.editor[tableIdentifier];
        if (!table) return null;

        return {
            id: tableIdentifier,
            name: tableIdentifier,
            integration: null,
            connectionId: null,
            config: null,
            icon: 'logos/weweb',
            rawTable: table,
        };
    };

    const getTableColumns = tableIdentifier => {
        const tableInfo = getTableInfo(tableIdentifier);
        if (!tableInfo) return [];

        if (tableInfo.integration) {
            // eslint-disable-next-line no-useless-assignment -- Used when the wwEditor block is stripped from the front build.
            let renderedColumns = [];
             return renderedColumns;
        }

        const physicalColumns = (tableInfo.rawTable.columns || [])
            .filter(column => tableInfo.schema || !column.isSystem)
            .map(column => ({
                id: column.name,
                name: column.name,
                type: column.type,
                label: column.name,
                isRequired: column.isRequired,
                defaultValue: column.defaultValue,
                isSystem: column.isSystem || false,
                isIntegration: false,
                linkedColumn: column.linkedColumn,
            }));
        const formulaColumns = backTableFormulaColumnsStore.getByTable(tableIdentifier).map(column => ({
            id: column.id,
            name: column.name,
            type: 'text',
            label: column.name,
            isRequired: false,
            isIntegration: false,
            isFormulaColumn: true,
            isComputed: true,
            isReadOnly: true,
            formula: column.formula,
        }));

        return [...physicalColumns, ...formulaColumns];
    };

    const getTableOptions = () => {
        const nativeOptions = Object.values(tables.editor).map(table => ({
            label: table.name,
            value: table.name,
            icon: 'logos/weweb',
            isIntegration: false,
        }));

        const integrationOptions = Object.values(integrationTables).map(table => ({
            label: table.name,
            value: `${table.integration}/${table.id}`,
            icon: integrations?.[table.integration]?.icon || `logos/${table.integration}`,
            isIntegration: true,
        }));

        return [...nativeOptions, ...integrationOptions];
    };

    // What a view reads: an integration table by its id, a table WeWeb manages as schema.name, a project table by name.
    const getViewTableKey = tableView =>
        tableView?.tableId || tableKeyOf(tableView?.config?.table, tableView?.config?.schema);
    const getViewTable = tableView => {
        if (tableView?.tableId) return integrationTables[tableView.tableId] || null;
        const key = getViewTableKey(tableView);
        return tables.editor[key] || nativeTables.editor[key] || null;
    };

    const assertWritable = tableName => {
        if (nativeTables.editor[tableName]) throw new Error('This table is managed by WeWeb and is read only.');
    };

    return {
        tables,
        nativeTables,
        integrationTables,
        isLoading,
        addIntegrationTable(table) {
            if (!table?.id) return;
            integrationTables[table.id] = table;
        },
        async refreshTables(env) {
            await loadTables(env);
        },
         isIntegrationTable,
        getViewTableKey,
        getViewTable,
        getTableInfo,
        getTableColumns,
        getTableOptions,
    };
});
