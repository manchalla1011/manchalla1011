import { integrationRuntime } from '../../integrations/catalog.ts';
import { prepareFormulaBindings } from '../../services/integrationInstances.service.ts';
import { HTTPException } from 'hono/http-exception';
import { getValue } from '../../services/tmp/utils/input.js';
import { throwDbError } from '../../utils/dbError.js';
import { getConnections, resolveConnectionConfig } from '../../services/connection.service.js';
import wewebService from '../../services/weweb.service.js';
import { prepareWorkflowExecution } from '../../services/workflowExecution.service.ts';
import { applyDebugAuth } from '../../middlewares/auth.middlewares.js';
import { SecurityCheckError } from '../../core/errors.core.js';
import { convertConfig } from '../../utils/configConverter.ts';
import { getTableViewFormulaColumnsConfig } from '../../services/database/tableFormulaColumns.ts';
import { GroupingValidationError } from '../../services/database/grouping.ts';
import { executeTableQuery } from '../../services/database/tableQueryExecution.ts';
import { VectorValidationError } from '../../services/database/queryBuilder.ts';
import {
    FormulaExecutionError,
    FormulaQueryPlanningError,
    FormulaUnavailableError,
    throwFormulaExecutionHttpError,
    throwFormulaQueryPlanningHttpError,
    throwFormulaUnavailableHttpError,
} from '../../services/database/formulaExecutionErrors.ts';
import {
    parseTableViewQuery,
    assertAccessRules,
    executeAccessMiddlewares,
    getAccessMiddlewareResult,
    getRequestAuth,
} from '../shared/accessControl.ts';
import TABLE_VIEWS from '../../data/tableViews.json' with { type: 'json' };
import TABLE_FORMULA_COLUMNS from '../../data/tableFormulaColumns.json' with { type: 'json' };

import INTEGRATION_TABLES from '../../data/integrationTables.json' with { type: 'json' };
import WORKFLOWS from '../../data/workflows.json' with { type: 'json' };

async function getTableViewParameters(c, tableView) {
    if (c.req.method !== 'POST') return parseTableViewQuery(tableView.parameters || [], c.req.query());
    if (tableView.tableId || !tableView.config?.similarity) throw new HTTPException(405);

    const body = await c.req.json().catch(() => null);
    const parameters = body?.parameters;
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
        throw new HTTPException(400, { message: 'Provide table view parameters as an object' });
    }
    const values = Object.fromEntries(Object.entries(parameters).map(([key, value]) => [
        key, typeof value === 'object' ? JSON.stringify(value) : `${value}`,
    ]));
    return parseTableViewQuery(tableView.parameters || [], values);
}

export const fetchWWTableView = c => fetchEditorTableView(c, {
    isTest: c.req.header('ww-editor-test') === 'true',
    editorEnv: c.req.header('ww-editor-env') || undefined,
    includeFormulaPreviewRow: c.req.query('formulaPreviewRow') === 'true',
    options: {
        socketId: c.req.header('ww-socket-id'),
        editorUserId: c.req.header('ww-editor-user-id'),
        wwEditionMode: c.req.query('wwEditionMode') || undefined,
    },
});

export const fetchCanvasTableView = c => fetchEditorTableView(c, { editorEnv: 'editor', audience: 'published' });

// Called from outside WeWeb with an Editor key: use the saved view and its access rules.
export const fetchProjectKeyEditorTableView = c => fetchEditorTableView(c, { projectKey: true, options: { projectKeyScopes: c.get('projectKey').scopes } });

async function fetchEditorTableView(c, {
    isTest = false, editorEnv, includeFormulaPreviewRow = false, options = {}, audience = 'editor', projectKey = false,
}) {
    try {
        const tableViewId = c.req.param('tableViewId');
        if (!tableViewId) throw new HTTPException(400);

        const cursor = c.req.query('cursor');
        const fetchGroupedRows = c.req.query('fetchGroupedRows') === 'true';
        const result = await wewebService.getTableViewById(tableViewId, options);
        if (!result) throw new HTTPException(404);

        const { tableView, integrationTable, workflows, tableFormulaColumns } = result;
        if (audience === 'published' && tableView.tableId && (!integrationTable || integrationTable.type !== 'back')) {
            throw new HTTPException(404);
        }
        c.set('tableView', tableView); // For logging purposes

        if (projectKey && tableView.security?.accessRule !== 'projectKey') {
            throw new HTTPException(401, { message: 'Unauthenticated access', cause: 'Only Project key views accept a key' });
        }

        const queryParams = await getTableViewParameters(c, tableView);

        // Editor debug fetches come server-to-server, without the app session cookie: a caller-supplied
        // auth context (same contract as the workflow debug run) makes gated views and session-bound
        // view configs provable. Editor-test only — that path already bypasses assertAccessRules below.
        const debugAuthHeader = isTest ? c.req.header('ww-debug-auth') : undefined;
        if (debugAuthHeader) {
            const debugAuth = JSON.parse(debugAuthHeader);
            if (debugAuth && Object.keys(debugAuth).length) await applyDebugAuth(c, debugAuth);
        }

        const context = {
            // A middleware runs like any workflow: it may call a Function or an integration.
            ...prepareWorkflowExecution({ workflows, connections: getConnections(), tableFormulaColumns }),
            env: editorEnv,
            parameters: queryParams,
            auth: await getRequestAuth(c, tableView.security, {
                headers: audience === 'published' ? null : undefined,
            }),
            honoContext: c,
        };

        if (!isTest) {
            const security = tableView.security;
            assertAccessRules(security, context.auth, { detailedErrors: audience === 'editor', target: `view:${tableViewId}` });
            const middlewareTermination = await executeAccessMiddlewares(security, workflows, context);
            if (middlewareTermination) {
                return getAccessMiddlewareResult(middlewareTermination);
            }
        }

        const response = await _fetchTableView({
            context,
            config: tableView.config,
            tableFormulaColumns,
            integrationTable,
            connection: integrationTable ? getConnections()[integrationTable.connectionId] : null,
            env: editorEnv,
            includeFormulaPreviewRow,
            cursor,
            fetchGroupedRows,
            isolateFormulaErrors: isTest && editorEnv === 'editor' && includeFormulaPreviewRow,
        });
        return c.json(response);
    } catch (err) {
        if (err instanceof FormulaQueryPlanningError) {
            throwFormulaQueryPlanningHttpError(err, audience);
        }
        if (err instanceof FormulaUnavailableError) {
            throwFormulaUnavailableHttpError(err, audience);
        }
        if (err instanceof FormulaExecutionError) {
            throwFormulaExecutionHttpError(err, c, audience);
        }
        if (err instanceof GroupingValidationError || err instanceof VectorValidationError) {
            throw new HTTPException(400, { message: err.message });
        }
        if (err instanceof HTTPException || err instanceof SecurityCheckError) {
            throw err;
        }
        throwDbError(err);
    }
}

export const fetchTableView = async c => {
    try {
        const tableViewId = c.req.param('tableViewId');
        if (!tableViewId) throw new HTTPException(400);

        const tableView = TABLE_VIEWS[tableViewId];
        if (!tableView) throw new HTTPException(404);
        c.set('tableView', tableView); // For logging purposes

        const queryParams = await getTableViewParameters(c, tableView);
        const cursor = c.req.query('cursor');
        const fetchGroupedRows = c.req.query('fetchGroupedRows') === 'true';

        const context = {
            ...prepareWorkflowExecution(),
            parameters: queryParams,
            auth: await getRequestAuth(c, tableView.security),
            honoContext: c,
        };

        assertAccessRules(tableView.security, context.auth, { target: `view:${tableViewId}` });
        const middlewareTermination = await executeAccessMiddlewares(tableView.security, WORKFLOWS, context);
        if (middlewareTermination) {
            return getAccessMiddlewareResult(middlewareTermination);
        }

        const integrationTable = INTEGRATION_TABLES[tableView.tableId];
        if (tableView.tableId && !integrationTable) throw new HTTPException(404);
        const connectionId = integrationTable?.connectionId;
        const connection = getConnections()[connectionId];
        if (connectionId && !connection) throw new HTTPException(404);

        const response = await _fetchTableView({
            context,
            config: tableView.config,
            tableFormulaColumns: TABLE_FORMULA_COLUMNS,
            integrationTable,
            connection,
            cursor,
            fetchGroupedRows,
        });
        return c.json(response);
    } catch (err) {
        if (err instanceof FormulaQueryPlanningError) {
            throwFormulaQueryPlanningHttpError(err, 'published');
        }
        if (err instanceof FormulaUnavailableError) {
            throwFormulaUnavailableHttpError(err, 'published');
        }
        if (err instanceof FormulaExecutionError) {
            throwFormulaExecutionHttpError(err, c, 'published');
        }
        if (err instanceof GroupingValidationError || err instanceof VectorValidationError) {
            throw new HTTPException(400, { message: err.message });
        }
        if (err instanceof HTTPException) {
            throw err;
        }
        throwDbError(err);
    }
};

export async function _fetchTableView({
    context,
    config,
    tableFormulaColumns,
    integrationTable,
    connection,
    env,
    includeFormulaPreviewRow = false,
    cursor,
    fetchGroupedRows = false,
    isolateFormulaErrors = false,
}) {
    await prepareFormulaBindings([config, integrationTable?.config], context);
    const localConfig = { ...config }; // Avoid mutating original config
    localConfig.offset = context.parameters.offset ?? localConfig.offset;
    if (integrationTable) {
        if (localConfig.similarity === undefined) localConfig.limit = context.parameters.limit ?? localConfig.limit;
        const resolvedLocalConfig = getValue(localConfig, context);
        if (resolvedLocalConfig.similarity !== undefined) throw new VectorValidationError('Similarity search requires a WeWeb Database table');
        if (Array.isArray(resolvedLocalConfig.groupBy) && resolvedLocalConfig.groupBy.length) {
            throw new GroupingValidationError('Grouping is currently available only for WeWeb Database tables');
        }
        const resolvedConnection = resolveConnectionConfig(connection?.config, { env });
        const result = (await integrationRuntime.resolveTableView(integrationTable.integration))(
            resolvedConnection,
            getValue(integrationTable.config, context),
            resolvedLocalConfig
        );
        return result;
    }

    if (!localConfig.table) throw new HTTPException(400, { message: 'Table name is required' });
    localConfig.offset ||= 0;

    const similarity = getValue(localConfig.similarity, context);
    const useFallback = typeof similarity?.column === 'string' && similarity.vector == null;
    const resolvedConfig = {
        ...localConfig,
        filters: getValue(localConfig.filters, context),
        sort: getValue(localConfig.sort, context),
        similarity: useFallback ? undefined : similarity,
        limit: useFallback || similarity === undefined ? context.parameters.limit ?? localConfig.limit : localConfig.limit,
        groupBy: getValue(localConfig.groupBy, context),
        summaries: getValue(localConfig.summaries, context),
        cursor,
        fetchGroupedRows,
        groupingContext: getValue(localConfig.groupingContext, context),
        includes:
            localConfig.includes?.map(inc => ({
                ...inc,
                filters: getValue(inc.filters, context),
                sort: getValue(inc.sort, context),
            })) || [],
    };
    const convertedConfig = convertConfig(resolvedConfig);
    const schema = convertedConfig.schema || 'public';
    const formulaColumnsConfig = getTableViewFormulaColumnsConfig(tableFormulaColumns, {
        schema,
        table: convertedConfig.table,
        includes: convertedConfig.includes,
        columns: convertedConfig.columns,
    });
    return executeTableQuery({
        config: {
            ...convertedConfig,
            ...(convertedConfig.similarity === undefined ? {} : { similarityPageSize: context.parameters.limit }),
        },
        context,
        env,
        selectedVectorColumn: typeof similarity?.column === 'string' ? similarity.column : undefined,
        formulaColumnsConfig,
        tableFormulaColumns,
        includeFormulaPreviewRow,
        isolateFormulaErrors,
        format: 'pretty',
        includeNextOffset: true,
    });
}
