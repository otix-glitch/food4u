// Postgres storage for the shop. On Vercel (or anywhere DATABASE_URL is set) it connects to a
// hosted Postgres such as Neon; otherwise it runs an embedded Postgres (PGlite) that keeps its
// files in a local folder, so development and tests need no database server.
import { mkdir } from 'node:fs/promises';

const schema = [
	// Accounts, sessions and password resets live in the "users" collection and orders in
	// "orders". Each record is one row; seq keeps them in the order they were created.
	`CREATE TABLE IF NOT EXISTS app_records (
		collection TEXT NOT NULL,
		id TEXT NOT NULL,
		seq BIGSERIAL,
		data JSONB NOT NULL,
		updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
		PRIMARY KEY (collection, id)
	)`,
	'CREATE INDEX IF NOT EXISTS app_records_updated ON app_records (collection, updated_at)',
	`CREATE TABLE IF NOT EXISTS account_data (
		user_id TEXT PRIMARY KEY,
		cart_json TEXT NOT NULL DEFAULT '[]',
		favorites_json TEXT NOT NULL DEFAULT '[]',
		updated_at TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS menu_overrides (
		product_id TEXT PRIMARY KEY,
		price_cents BIGINT,
		available BOOLEAN NOT NULL DEFAULT TRUE,
		updated_at TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS promo_codes (
		code TEXT PRIMARY KEY,
		kind TEXT NOT NULL,
		amount BIGINT NOT NULL DEFAULT 0,
		min_subtotal_cents BIGINT NOT NULL DEFAULT 0,
		max_uses INTEGER,
		uses INTEGER NOT NULL DEFAULT 0,
		expires_at TEXT,
		active BOOLEAN NOT NULL DEFAULT TRUE,
		created_at TEXT NOT NULL
	)`,
	// Google sign-in remembers its state here between the redirect out and the callback, which
	// may reach a different server instance.
	`CREATE TABLE IF NOT EXISTS oauth_transactions (
		state TEXT PRIMARY KEY,
		data JSONB NOT NULL,
		created_at TIMESTAMPTZ NOT NULL DEFAULT now()
	)`
];

// BIGINT columns come back from node-postgres as strings; the shop's amounts fit safely in a
// JavaScript number.
const numericColumns = new Set(['price_cents', 'amount', 'min_subtotal_cents']);
function normalizeRow(row) {
	for (const column of numericColumns) {
		if (typeof row[column] === 'string') row[column] = Number(row[column]);
	}
	return row;
}

async function openPostgres(databaseUrl) {
	const { default: pg } = await import('pg');
	// node-postgres already treats sslmode=require as verify-full (checking the server's certificate)
	// and warns about it on every start; saying so explicitly keeps that behavior and the logs quiet.
	const connectionString = databaseUrl.replace(/([?&]sslmode=)(?:require|prefer|verify-ca)\b/, '$1verify-full');
	const pool = new pg.Pool({ connectionString, max: 5, idleTimeoutMillis: 10_000 });
	if (process.env.VERCEL) {
		// Lets Vercel close idle connections before it suspends a function instance.
		const { attachDatabasePool } = await import('@vercel/functions');
		attachDatabasePool(pool);
	}
	const run = async (client, text, params) => (await client.query(text, params)).rows.map(normalizeRow);
	return {
		query: (text, params) => run(pool, text, params),
		async transaction(work) {
			const client = await pool.connect();
			try {
				await client.query('BEGIN');
				const result = await work({ query: (text, params) => run(client, text, params) });
				await client.query('COMMIT');
				return result;
			} catch (error) {
				await client.query('ROLLBACK').catch(() => {});
				throw error;
			} finally {
				client.release();
			}
		},
		close: () => pool.end()
	};
}

async function openEmbedded(dataDirectory) {
	const { PGlite } = await import('@electric-sql/pglite');
	if (dataDirectory !== 'memory://') await mkdir(dataDirectory, { recursive: true });
	const database = await PGlite.create(dataDirectory);
	const run = async (client, text, params) => (await client.query(text, params)).rows.map(normalizeRow);
	// PGlite has one connection, so transactions run one at a time.
	let queue = Promise.resolve();
	return {
		query: (text, params) => run(database, text, params),
		transaction(work) {
			const result = queue.then(() => database.transaction((tx) => work({ query: (text, params) => run(tx, text, params) })));
			queue = result.catch(() => {});
			return result;
		},
		close: () => database.close()
	};
}

export async function openStore({ databaseUrl, dataDirectory }) {
	const store = databaseUrl ? await openPostgres(databaseUrl) : await openEmbedded(dataDirectory);
	for (const statement of schema) await store.query(statement);
	return {
		...store,
		// Loads a whole collection, lets update() change it like an array, then saves only the
		// records that changed. A per-collection lock keeps concurrent requests, even on different
		// server instances, from overwriting each other.
		async mutateCollection(collection, update) {
			return store.transaction(async (tx) => {
				await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [collection]);
				const rows = await tx.query('SELECT id, data FROM app_records WHERE collection = $1 ORDER BY seq', [collection]);
				const records = rows.map((row) => row.data);
				const before = new Map(rows.map((row) => [row.id, JSON.stringify(row.data)]));
				const result = await update(records);
				if (result?.changed) {
					const kept = new Set();
					for (const record of records) {
						if (typeof record?.id !== 'string' || !record.id) throw new Error(`Every ${collection} record needs an id.`);
						if (kept.has(record.id)) throw new Error(`Duplicate ${collection} record ${record.id}.`);
						kept.add(record.id);
						const json = JSON.stringify(record);
						if (before.get(record.id) === json) continue;
						await tx.query(
							`INSERT INTO app_records (collection, id, data, updated_at) VALUES ($1, $2, $3::jsonb, clock_timestamp())
							ON CONFLICT (collection, id) DO UPDATE SET data = excluded.data, updated_at = clock_timestamp()`,
							[collection, record.id, json]
						);
					}
					const removed = [...before.keys()].filter((id) => !kept.has(id));
					if (removed.length) {
						await tx.query('DELETE FROM app_records WHERE collection = $1 AND id = ANY($2::text[])', [collection, removed]);
					}
				}
				return result?.value;
			});
		},
		async readCollection(collection) {
			const rows = await store.query('SELECT data FROM app_records WHERE collection = $1 ORDER BY seq', [collection]);
			return rows.map((row) => row.data);
		},
		// Records changed after the given time, for live updates across server instances.
		async changedSince(collection, since) {
			return store.query(
				// The overlap catches writes that committed just after an earlier check; callers skip
				// versions they have already seen.
				`SELECT data, updated_at FROM app_records
				WHERE collection = $1 AND updated_at > $2::timestamptz - interval '10 seconds' ORDER BY updated_at`,
				[collection, since]
			);
		},
		async now() {
			const [row] = await store.query('SELECT now() AS now');
			return row.now;
		}
	};
}
