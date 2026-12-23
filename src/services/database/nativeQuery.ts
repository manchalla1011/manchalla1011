import pg, { Query } from 'pg';
import type { Connection, PoolClient, QueryResult } from 'pg';

// pg documents Submittable, but does not type the Query protocol callbacks.
// Keep that driver-specific interface inside this adapter.
type ProtocolQuery = Query & {
    prepare(connection: Connection): void;
    handleRowDescription(message: unknown): void;
    handleDataRow(message: unknown): void;
    handleCommandComplete(message: unknown, connection: Connection): void;
    handleReadyForQuery(connection: Connection): void;
    _result: unknown;
};
type WireConnection = Connection & { sync(): void; stream: { cork(): void; uncork(): void } };

/** Only for a single statement produced by our native SQL builders, never custom SQL. */
export function executeNativeQuery(client: PoolClient, query: string, params: unknown[], timeout: number, userId?: string) {
    return new Promise<QueryResult>((resolve, reject) => {
        // Finish serialization before writing any protocol message. A throwing
        // toPostgres/JSON serializer must not leave pg's shared bind writer dirty.
        const { prepareValue } = (pg as unknown as { utils: { prepareValue(value: unknown): unknown } }).utils;
        const values = params.map(value => prepareValue(value));
        const callback = (error: Error | null, result?: QueryResult) => error ? reject(error) : resolve(result!);
        client.query(new NativeQuery(query, values, timeout, userId, callback));
    });
}

// This protocol implementation uses internals from the pinned pg driver. Before
// upgrading pg, run the real Postgres integration tests with EDITOR_PERF_DATABASE_URL.
class NativeQuery {
    callback: (error: Error | null, result?: QueryResult) => void;
    // Let pg apply the client's type overrides to the business result as usual.
    _result: unknown;
    private setup: ProtocolQuery;
    private business: ProtocolQuery;
    private setupFinished = false;

    constructor(query: string, params: unknown[], timeout: number, userId: string | undefined, callback: NativeQuery['callback']) {
        this.callback = callback;
        this.setup = new Query({
            text: `SELECT set_config('statement_timeout',
                LEAST($1::integer, COALESCE(NULLIF(setting::integer, 0), $1::integer))::text || 'ms', true),
                CASE WHEN $2::text IS NOT NULL THEN set_config('app.user_id', $2, true) END
                FROM pg_settings WHERE name = 'statement_timeout'`,
            values: [timeout, userId ?? null],
        }, () => {}) as ProtocolQuery;
        this.business = new Query({ text: query, values: params },
            (error, result) => this.callback(error, result)) as ProtocolQuery;
        this._result = this.business._result;
    }

    submit(connection: Connection) {
        const wire = connection as WireConnection;
        // One Sync owns the implicit transaction for setup + business query.
        // Transaction-local settings restore automatically at commit or rollback.
        // pg still binds every parameter; no SQL values are interpolated.
        const pipeline = Object.create(connection) as WireConnection;
        pipeline.sync = () => {};
        wire.stream.cork();
        try {
            this.setup.prepare(pipeline);
            this.business.prepare(pipeline);
        } finally {
            wire.sync();
            wire.stream.uncork();
        }
    }

    handleRowDescription(message: unknown) {
        (this.setupFinished ? this.business : this.setup).handleRowDescription(message);
    }
    handleDataRow(message: unknown) {
        (this.setupFinished ? this.business : this.setup).handleDataRow(message);
    }
    handleCommandComplete(message: unknown, connection: Connection) {
        if (!this.setupFinished) {
            this.setup.handleCommandComplete(message, connection);
            this.setupFinished = true;
            return;
        }
        this.business.handleCommandComplete(message, connection);
    }
    handleReadyForQuery(connection: Connection) {
        this.business.handleReadyForQuery(connection);
    }
    handleError(error: Error) {
        // The owner discards this client on every failure, including a bind or
        // transport failure before PostgreSQL confirms the transaction ended.
        this.callback(error);
    }
}
