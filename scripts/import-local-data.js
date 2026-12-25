// Copies the shop's older file storage (data/auth.json, data/orders.json and
// data/accounts.sqlite) into the Postgres database the server now uses.
//
//   node --env-file-if-exists=.env scripts/import-local-data.js
//
// With DATABASE_URL set it fills that database (such as Neon); otherwise it fills the local
// embedded database in data/database. Records that already exist are left alone, so running it
// twice is safe. The old files are only read, never changed.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../server/store.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDirectory = resolve(root, 'data');

async function readJsonArray(name) {
	const file = resolve(dataDirectory, name);
	if (!existsSync(file)) return [];
	const records = JSON.parse(await readFile(file, 'utf8'));
	if (!Array.isArray(records)) throw new Error(`${name} must contain a JSON array.`);
	return records;
}

async function importCollection(store, collection, records) {
	return store.mutateCollection(collection, (current) => {
		const existing = new Set(current.map((record) => record.id));
		const added = records.filter((record) => record?.id && !existing.has(record.id));
		current.push(...added);
		return { changed: added.length > 0, value: added.length };
	});
}

async function readSqlite() {
	const file = resolve(dataDirectory, 'accounts.sqlite');
	if (!existsSync(file)) return { accountData: [], menuOverrides: [], promoCodes: [] };
	const { default: Database } = await import('better-sqlite3');
	const database = new Database(file, { readonly: true, fileMustExist: true });
	const tableExists = (name) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
	const all = (name) => tableExists(name) ? database.prepare(`SELECT * FROM ${name}`).all() : [];
	try {
		return { accountData: all('account_data'), menuOverrides: all('menu_overrides'), promoCodes: all('promo_codes') };
	} finally {
		database.close();
	}
}

const databaseUrl = process.env.DATABASE_URL;
const store = await openStore({ databaseUrl, dataDirectory: resolve(dataDirectory, 'database') });
try {
	const users = await importCollection(store, 'users', await readJsonArray('auth.json'));
	const orders = await importCollection(store, 'orders', await readJsonArray('orders.json'));
	const { accountData, menuOverrides, promoCodes } = await readSqlite();
	let carts = 0;
	for (const row of accountData) {
		const [inserted] = await store.query(`
			INSERT INTO account_data (user_id, cart_json, favorites_json, updated_at) VALUES ($1, $2, $3, $4)
			ON CONFLICT (user_id) DO NOTHING RETURNING user_id
		`, [row.user_id, row.cart_json, row.favorites_json, row.updated_at]);
		if (inserted) carts += 1;
	}
	let overrides = 0;
	for (const row of menuOverrides) {
		const [inserted] = await store.query(`
			INSERT INTO menu_overrides (product_id, price_cents, available, updated_at) VALUES ($1, $2, $3, $4)
			ON CONFLICT (product_id) DO NOTHING RETURNING product_id
		`, [row.product_id, row.price_cents, row.available === 1, row.updated_at]);
		if (inserted) overrides += 1;
	}
	let promos = 0;
	for (const row of promoCodes) {
		const [inserted] = await store.query(`
			INSERT INTO promo_codes (code, kind, amount, min_subtotal_cents, max_uses, uses, expires_at, active, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			ON CONFLICT (code) DO NOTHING RETURNING code
		`, [row.code, row.kind, row.amount, row.min_subtotal_cents, row.max_uses, row.uses, row.expires_at, row.active === 1, row.created_at]);
		if (inserted) promos += 1;
	}
	console.log(`Imported into ${databaseUrl ? 'the DATABASE_URL database' : 'data/database'}:`);
	console.log(`  ${users} account records (accounts, sessions and resets), ${orders} orders,`);
	console.log(`  ${carts} saved carts, ${overrides} menu changes, ${promos} promo codes.`);
} finally {
	await store.close();
}
