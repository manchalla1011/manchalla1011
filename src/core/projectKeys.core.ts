import crypto from 'node:crypto';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Pool } from 'pg';
import databaseService from '../services/database/database.service.ts';

export type ProjectKeyEnv = 'editor' | 'staging' | 'production';
export type ProjectKeyAuth = { name: string; scopes: string[] };
export type ProjectKey = {
    id: string;
    name: string;
    hint: string;
    scopes: string[];
    expiresAt: string | null;
    lastUsedAt: string | null;
    createdAt: string;
};

export const PROJECT_KEY_PREFIXES: Record<ProjectKeyEnv, string> = {
    production: 'ww_live_',
    staging: 'ww_test_',
    editor: 'ww_dev_',
};

const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const KEY_LENGTH = 40;
const KEY_FORMAT = /^ww_(live|test|dev)_[A-Za-z0-9]{40}$/;

// Keys live in each environment's own WeWeb database, created by the editor server with the first key: the versioned
// schema migrations only reach the editor database, and publishing only carries public, auth and storage over.
const TABLE = 'weweb."projectKeys"';
const TABLE_SQL = `
    CREATE SCHEMA IF NOT EXISTS weweb;
    CREATE TABLE IF NOT EXISTS ${TABLE} (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name" text NOT NULL,
        "environment" text NOT NULL,
        "hint" text NOT NULL,
        "hash" text NOT NULL UNIQUE,
        "scopes" text[] NOT NULL DEFAULT '{}',
        "expiresAt" timestamp with time zone,
        "lastUsedAt" timestamp with time zone,
        "createdAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
`;
const COLUMNS = `id, name, hint, scopes, "expiresAt", "lastUsedAt", "createdAt"`;

function isMissingTableError(error: unknown) {
    const code = (error as { code?: string })?.code;
    return code === '42P01' || code === '3F000';
}

function hashKey(rawKey: string) {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function getServerEnv(): ProjectKeyEnv {
    return process.env.ENV === 'production' || process.env.ENV === 'staging' ? process.env.ENV : 'editor';
}

function getKeysPool(env: ProjectKeyEnv): Pool {
    const pool = databaseService.getPool(env);
    if (!pool) throw new HTTPException(409, { message: 'Project keys need a WeWeb database in this environment.' });
    return pool;
}

function unauthenticated(cause: string): never {
    throw new HTTPException(401, { message: 'Unauthenticated access', cause });
}

/**
 * The project key sent as `X-API-Key: ww_…`, or null: a caller's own X-API-Key secret is not a key. Authorization is left
 * to the user's token: CloudFront replaces it on its way to the server.
 */
export function readProjectKey(c: Context, headers: Headers | null = c.req.raw.headers): string | null {
    return /^ww_\S+$/.exec(headers?.get('x-api-key')?.trim() ?? '')?.[0] ?? null;
}

/** The project key sent as `Authorization: Bearer ww_…`, the only way MCP clients can send one; or null. */
export function readBearerProjectKey(c: Context, headers: Headers | null = c.req.raw.headers): string | null {
    return /^Bearer\s+(ww_\S+)$/i.exec(headers?.get('authorization') ?? '')?.[1] ?? null;
}

/** A Project key endpoint or view called with its key as a Bearer token. */
export function projectKeyInAuthorization(): never {
    throw new HTTPException(401, { message: 'Send your project key in the X-API-Key header.' });
}

/** A key of this server's environment as to its form: what can be told before reading the database. */
export function isWellFormedProjectKey(rawKey: string) {
    return rawKey.startsWith(PROJECT_KEY_PREFIXES[getServerEnv()]) && KEY_FORMAT.test(rawKey);
}

/**
 * The key's name and access, when it is a key of this server's environment that is neither revoked nor expired: 401
 * otherwise. A key of another environment, copied along with its database, never passes.
 */
export async function verifyProjectKey(rawKey: string | null): Promise<ProjectKeyAuth> {
    const env = getServerEnv();
    if (!rawKey) unauthenticated('No project key');
    if (!isWellFormedProjectKey(rawKey)) unauthenticated('Invalid project key');

    const pool = databaseService.getPool('current');
    if (!pool) unauthenticated('Invalid project key');
    let rows: Array<ProjectKeyAuth & { expired: boolean }>;
    try {
        // Last use is written at most once a minute, in the same round trip.
        ({ rows } = await pool.query(
            `WITH key AS (
                SELECT id, name, scopes, coalesce("expiresAt" <= now(), false) AS expired, "lastUsedAt"
                FROM ${TABLE} WHERE hash = $1 AND environment = $2
            ), touched AS (
                UPDATE ${TABLE} k SET "lastUsedAt" = now() FROM key
                WHERE k.id = key.id AND NOT key.expired
                AND (key."lastUsedAt" IS NULL OR key."lastUsedAt" < now() - interval '1 minute')
            )
            SELECT name, scopes, expired FROM key`,
            [hashKey(rawKey), env]
        ));
    } catch (error) {
        if (isMissingTableError(error)) unauthenticated('Invalid project key');
        throw error;
    }
    const key = rows[0];
    if (!key) unauthenticated('Invalid project key');
    if (key.expired) unauthenticated('Expired project key');
    return { name: key.name, scopes: key.scopes };
}

// A key's scopes hold its access: none for Full access, else `restricted` and the `endpoint:<id>` and `view:<id>` it
// may call. The marker keeps a Restricted key whose endpoints and views are all gone from calling everything.
export const RESTRICTED_ACCESS = 'restricted';
export const ACCESS_TARGET = /^(endpoint|view):[0-9a-f-]{36}$/;

export function canCallTarget(key: ProjectKeyAuth, target?: string) {
    return !key.scopes.includes(RESTRICTED_ACCESS) || (!!target && key.scopes.includes(target));
}

export async function listProjectKeys(env: ProjectKeyEnv): Promise<ProjectKey[]> {
    try {
        const { rows } = await getKeysPool(env).query(
            `SELECT ${COLUMNS} FROM ${TABLE} WHERE environment = $1 ORDER BY "createdAt" DESC`,
            [env]
        );
        return rows;
    } catch (error) {
        if (isMissingTableError(error)) return [];
        throw error;
    }
}

export async function createProjectKey(
    env: ProjectKeyEnv,
    { name, scopes, expiresAt }: { name: string; scopes: string[]; expiresAt: string | null }
): Promise<ProjectKey & { key: string }> {
    const body = Array.from({ length: KEY_LENGTH }, () => KEY_ALPHABET[crypto.randomInt(KEY_ALPHABET.length)]).join('');
    const rawKey = PROJECT_KEY_PREFIXES[env] + body;
    const hint = `${PROJECT_KEY_PREFIXES[env]}${body.slice(0, 4)}…${body.slice(-4)}`;

    const client = await getKeysPool(env).connect();
    try {
        await client.query('BEGIN');
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('weweb.projectKeys'))`);
        await client.query(TABLE_SQL);
        const { rows } = await client.query(
            `INSERT INTO ${TABLE} (name, environment, hint, hash, scopes, "expiresAt")
            VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
            [name, env, hint, hashKey(rawKey), scopes, expiresAt]
        );
        await client.query('COMMIT');
        return { ...rows[0], key: rawKey };
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

/** A key's name and scopes can change; its environment, value and expiry never do. */
export async function updateProjectKey(
    env: ProjectKeyEnv,
    id: string,
    { name, scopes }: { name?: string; scopes?: string[] }
): Promise<ProjectKey> {
    let rows: ProjectKey[] = [];
    try {
        ({ rows } = await getKeysPool(env).query(
            `UPDATE ${TABLE} SET name = coalesce($3::text, name), scopes = coalesce($4::text[], scopes)
            WHERE id::text = $1 AND environment = $2 RETURNING ${COLUMNS}`,
            [id, env, name ?? null, scopes ?? null]
        ));
    } catch (error) {
        if (!isMissingTableError(error)) throw error;
    }
    if (!rows[0]) throw new HTTPException(404, { message: 'This key does not exist.' });
    return rows[0];
}

export async function revokeProjectKey(env: ProjectKeyEnv, id: string) {
    let rowCount = 0;
    try {
        ({ rowCount } = await getKeysPool(env).query(`DELETE FROM ${TABLE} WHERE id::text = $1 AND environment = $2`, [
            id,
            env,
        ]));
    } catch (error) {
        if (!isMissingTableError(error)) throw error;
    }
    if (!rowCount) throw new HTTPException(404, { message: 'This key does not exist.' });
}
