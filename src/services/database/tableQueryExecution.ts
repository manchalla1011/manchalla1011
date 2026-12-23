import { prepareFormulaBindings } from '../integrationInstances.service.ts';
import databaseService from './database.service.ts';
import databaseSchemaService from './schema.service.ts';
import { applyFormulaColumns, prepareFormulaColumns } from './formulaColumns.ts';
import { getFormulaPreviewColumns, getFormulaPreviewRow } from './formulaPreviewRows.ts';
import { prepareFormulaV2Query } from './formulaV2.ts';
import {
    addGroupingFieldsToColumns,
    addSummaryFieldsToColumns,
    formatGroupedResponse,
    formatSummaryResponse,
    removeGroupedHiddenFields,
} from './grouping.ts';
import { collectFormulaWarnings } from './formulaWarnings.ts';
import { withFormulaExecutionBoundary } from './formulaExecutionErrors.ts';
import { VectorValidationError, type QueryFormat, type SelectColumns, type SelectQueryOptions } from './queryBuilder.ts';

type TableQueryConfig = Omit<
    SelectQueryOptions,
    'columns' | 'databaseSchema' | 'formulaCalls' | 'formulaInputs' | 'format'
> & {
    columns?: unknown;
    groupBy?: unknown;
    summaries?: unknown;
    cursor?: unknown;
    groupingContext?: unknown;
    fetchGroupedRows?: boolean;
    similarityPageSize?: unknown;
};

type TableQueryContext = Record<string, unknown> & {
    parameters?: Record<string, unknown>;
    auth?: { user?: unknown; isAuthenticated?: boolean };
};

type TableQueryExecutionInput = {
    config: TableQueryConfig;
    context: TableQueryContext;
    env?: string;
    formulaColumnsConfig?: Parameters<typeof prepareFormulaColumns>[1];
    tableFormulaColumns?: unknown;
    includeFormulaPreviewRow?: boolean;
    isolateFormulaErrors?: boolean;
    format?: QueryFormat;
    selectedVectorColumn?: string;
    includeNextOffset?: boolean;
};

export async function executeTableQuery({
    config,
    context,
    env,
    formulaColumnsConfig,
    tableFormulaColumns,
    includeFormulaPreviewRow = false,
    isolateFormulaErrors = false,
    format,
    selectedVectorColumn,
    includeNextOffset = false,
}: TableQueryExecutionInput) {
    await prepareFormulaBindings([config, formulaColumnsConfig], context);
    const schema = config.schema || 'public';
    const columns = config.columns as SelectColumns | undefined;
    const isGrouped = Array.isArray(config.groupBy) && config.groupBy.length > 0;
    const hasSummaries = Array.isArray(config.summaries) && config.summaries.length > 0;
    const similarity = config.similarity;
    const similarityLimit = Number(config.limit ?? 50);
    if (similarity !== undefined && (isGrouped || hasSummaries)) {
        throw new VectorValidationError('Similarity search is unavailable in views with grouping or summaries');
    }
    if (similarity !== undefined && (!Number.isSafeInteger(similarityLimit) || similarityLimit < 1 || similarityLimit > 100)) {
        throw new VectorValidationError('Similarity search requires a limit between 1 and 100');
    }
    const similarityNamespace = similarity === undefined ? undefined : await databaseService.getVectorExtensionSchema(env);
    if (similarity !== undefined && !similarityNamespace) throw new VectorValidationError('Similarity search requires the vector extension in this environment');
    const similarityQueryOptions = similarity === undefined ? {} : { similarity, similarityNamespace };
    const limit = similarity === undefined ? config.limit : similarityLimit;
    const offset = typeof config.offset === 'string' ? Number.parseInt(config.offset, 10) || 0 : config.offset || 0;
    const requestedPageSize = Number(config.similarityPageSize ?? similarityLimit);
    if (similarity !== undefined && (!Number.isSafeInteger(requestedPageSize) || requestedPageSize < 1)) {
        throw new VectorValidationError('The page size must be a positive integer');
    }
    const pageLimit = similarity === undefined ? limit : Math.min(requestedPageSize, Math.max(0, similarityLimit - Math.max(0, offset)));
    const groupingSelection = isGrouped
        ? addGroupingFieldsToColumns(columns, config.groupBy, config.summaries, config.sort)
        : hasSummaries
          ? addSummaryFieldsToColumns(columns, config.summaries)
          : { columns, hiddenFields: [] };
    const { hasFormulaColumns, materializedColumns, normalizedColumns } = prepareFormulaColumns(
        groupingSelection.columns,
        formulaColumnsConfig,
        {
            schema,
            table: config.table,
            includes: config.includes,
        }
    );
    let databaseSchema =
        databaseSchemaService.hasFilterValues(config.filters) ||
        databaseSchemaService.hasIncludeFilterValues(config.includes) ||
        databaseSchemaService.hasIgnoreCaseSort(config.sort, config.includes) ||
        similarity !== undefined ||
        isGrouped ||
        hasSummaries
            ? await databaseSchemaService.getDatabaseSchema(
                  env,
                  context as Parameters<typeof databaseSchemaService.getDatabaseSchema>[1]
              )
            : null;
    // Execute SQL can add a column while Back still has the previous schema cached.
    // Check only that column on the editor's database without changing the shared cache.
    if (process.env.ENV === 'editor' && typeof similarity?.column === 'string' && databaseSchema?.tables) {
        const tableKey = `${schema}.${config.table}`;
        const table = databaseSchema.tables[tableKey];
        if (table?.columns && !Object.hasOwn(table.columns, similarity.column)) {
            const column = await databaseService.getFixedVectorColumn(schema, config.table, similarity.column, env);
            if (column) {
                databaseSchema = {
                    tables: {
                        ...databaseSchema.tables,
                        [tableKey]: { ...table, columns: { ...table.columns, [similarity.column]: column } },
                    },
                };
            }
        }
    }
    const formulaV2Query = prepareFormulaV2Query({
        schema,
        table: config.table,
        columns: materializedColumns,
        filters: config.filters,
        sort: config.sort,
        includes: config.includes,
        tableFormulaColumns,
        parameters: context.parameters,
        env,
        auth: context.auth,
    });
    const hasFormulaV2 = formulaV2Query.calls.length > 0;

    if (isGrouped) {
        const groupedQuery = databaseService.getGroupedQuery({
            schema,
            table: config.table,
            columns: formulaV2Query.columns,
            filters: config.filters,
            sort: config.sort,
            limit: config.limit || 50,
            offset: config.offset || 0,
            includes: config.includes,
            databaseSchema,
            formulaCalls: formulaV2Query.calls,
            formulaInputs: formulaV2Query.inputs,
            groupBy: config.groupBy,
            summaries: config.summaries,
            cursor: config.cursor,
            groupingContext: config.groupingContext,
            fetchGroupedRows: config.fetchGroupedRows,
            hiddenFields: groupingSelection.hiddenFields,
        });
        const rawResult = await withFormulaExecutionBoundary(formulaV2Query.calls, () =>
            databaseService.execute({ ...groupedQuery, env, nativeQuery: true })
        );
        const shouldApplyFormulaColumns = groupedQuery.kind === 'rows' && hasFormulaColumns;
        const groupedResponse = formatGroupedResponse(groupedQuery, rawResult, {
            preserveHiddenFields: shouldApplyFormulaColumns,
        });
        if (shouldApplyFormulaColumns) {
            const materializedRows = applyFormulaColumns(
                groupedResponse.rows,
                normalizedColumns,
                context,
                formulaV2Query.calls
            ) as Record<string, unknown>[];
            groupedResponse.rows = removeGroupedHiddenFields(materializedRows, groupingSelection.hiddenFields);
        }
        return groupedResponse;
    }

    const formulaWarnings = collectFormulaWarnings(formulaV2Query.calls);
    const queryFormat = format ? { format } : {};
    const rowOptions = { env, ...(selectedVectorColumn ? { selectedVectorColumn } : {}) };
    const selectQuery = databaseService.getSelectQuery({
        schema,
        table: config.table,
        columns: formulaV2Query.columns,
        filters: config.filters,
        sort: config.sort,
        ...similarityQueryOptions,
        limit: pageLimit,
        offset: config.offset,
        includes: config.includes,
        databaseSchema,
        formulaCalls: formulaV2Query.calls,
        formulaInputs: formulaV2Query.inputs,
        isolateFormulaErrors,
        ...queryFormat,
    });
    const previewQuery =
        includeFormulaPreviewRow && !hasFormulaColumns && !hasFormulaV2 && (similarity === undefined || pageLimit !== 0)
            ? databaseService.getSelectQuery({
                  schema,
                  table: config.table,
                  columns: getFormulaPreviewColumns(config.columns) as SelectColumns,
                  filters: config.filters,
                  sort: config.sort,
                  ...similarityQueryOptions,
                  limit: 1,
                  offset: config.offset,
                  includes: config.includes,
                  databaseSchema,
                  ...queryFormat,
              })
            : null;
    const countQuery = databaseService.getCountQuery({
        schema,
        table: config.table,
        columns: formulaV2Query.columns,
        filters: config.filters,
        sort: config.sort,
        ...similarityQueryOptions,
        ...(similarity === undefined ? {} : { maxCount: similarityLimit }),
        includes: config.includes,
        databaseSchema,
        formulaCalls: formulaV2Query.calls,
        formulaInputs: formulaV2Query.inputs,
    });
    const summaryQuery = hasSummaries
        ? databaseService.getSummaryQuery({
              schema,
              table: config.table,
              columns: formulaV2Query.columns,
              filters: config.filters,
              includes: config.includes,
              databaseSchema,
              formulaCalls: formulaV2Query.calls,
              formulaInputs: formulaV2Query.inputs,
              summaries: config.summaries,
          })
        : null;

    const [result, countResult, previewResult, summaryResult] = await withFormulaExecutionBoundary(
        formulaV2Query.calls,
        () =>
            Promise.all([
                databaseService.execute({
                    ...selectQuery,
                    ...rowOptions,
                    nativeQuery: true,
                    ...(isolateFormulaErrors ? { onNotice: formulaWarnings.onNotice } : {}),
                }),
                databaseService.execute({ ...countQuery, env, nativeQuery: true }),
                previewQuery ? databaseService.execute({ ...previewQuery, ...rowOptions, nativeQuery: true }) : null,
                summaryQuery ? databaseService.execute({ ...summaryQuery, env, nativeQuery: true }) : null,
            ])
    );
    const materializedData = (
        hasFormulaColumns ? applyFormulaColumns(result, normalizedColumns, context, formulaV2Query.calls) : result
    ) as Record<string, unknown>[];
    const data = removeGroupedHiddenFields(materializedData, groupingSelection.hiddenFields);
    const total = parseInt(countResult[0].count);
    const nextOffset = offset + result.length;

    return {
        data,
        metadata: {
            limit,
            offset,
            ...(includeNextOffset ? { nextOffset: nextOffset >= total ? null : nextOffset } : {}),
            total,
            ...(formulaWarnings.errors.length
                ? { formulaErrors: formulaWarnings.errors, formulaErrorsTruncated: formulaWarnings.truncated }
                : {}),
            summaries: summaryQuery ? formatSummaryResponse(summaryQuery, summaryResult) : {},
        },
        ...(includeFormulaPreviewRow
            ? {
                  formulaPreviewRow: getFormulaPreviewRow({
                      includeFormulaPreviewRow,
                      hasFormulaColumns: hasFormulaColumns || hasFormulaV2,
                      materializedRows: result,
                      previewRows: previewResult,
                      dataRows: materializedData,
                  }),
              }
            : {}),
    };
}
