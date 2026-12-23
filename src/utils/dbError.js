import { HTTPException } from 'hono/http-exception';
import { VectorValidationError } from '../services/database/queryBuilder.ts';

export function throwDbError(err) {
    if (err instanceof HTTPException) throw err;
    if (err instanceof VectorValidationError) throw new HTTPException(400, { message: err.message });

    // Only `message` is serialized; `detail` stays out of it (can carry row values, reaches published apps)
    throw new HTTPException(500, {
        message: err.hint ? `${err.message} — ${err.hint}` : err.message,
        cause: {
            code: err.code,
            detail: err.detail ?? err.details,
            hint: err.hint,
            constraint: err.constraint,
            table: err.table,
            schema: err.schema,
        },
    });
}
