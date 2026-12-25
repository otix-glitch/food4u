import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import nodemailer from 'nodemailer';
import * as oidc from 'openid-client';
import { products } from './server/catalog.js';
import { openStore } from './server/store.js';
import { waitUntil } from '@vercel/functions';

const defaultDataDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'data', 'database');
const defaultStaticDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'dist');
const validSizes = new Set(['XS', 'S', 'M', 'L', 'XL']);
const maxRequestBytes = 16 * 1024;
const maxQuantity = 99;
const sessionCookieName = 'dd_session';
const nativeClientHeader = 'x-food4u-client';
const nativeClientName = 'food4u-mobile';
const previewWebRequestHeader = 'x-food4u-client';
const previewWebOrigins = new Set(['http://localhost:8081', 'http://127.0.0.1:8081']);
const previewWebApiPaths = new Set(['/api/products', '/api/paypal/config']);
const sessionLifetimeSeconds = 60 * 60 * 24 * 7;
const passwordResetLifetimeMilliseconds = 15 * 60 * 1000;
const minimumPasswordLength = 12;
const menuCategories = [...new Set(products.map((product) => product.category))];
const fulfillmentStatuses = ['received', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const finalFulfillmentStatuses = new Set(['delivered', 'cancelled']);
const paidOrderStatuses = new Set(['completed', 'partially_refunded']);
const maxEventStreams = 1000;
// Large enough for naira prices (a ₦10,000,000 cap), still a guard against typos.
const maxMoneyAmount = 10_000_000;
// Currencies PayPal accepts. Naira (NGN) is not one, so a naira store takes pay on delivery only.
const paypalCurrencies = new Set(['AUD', 'BRL', 'CAD', 'CNY', 'CZK', 'DKK', 'EUR', 'HKD', 'HUF', 'ILS', 'JPY', 'MYR', 'MXN', 'TWD', 'NZD', 'NOK', 'PHP', 'PLN', 'GBP', 'SGD', 'SEK', 'CHF', 'THB', 'USD']);
const eventStreamLifetimeMilliseconds = 15 * 60 * 1000;
const eventStreamHeartbeatMilliseconds = 25 * 1000;
// Vercel ends a function after its maximum duration (300 seconds here), so streams there close
// sooner and the browser reconnects.
const vercelEventStreamLifetimeMilliseconds = 240 * 1000;
const sharedOrderPollMilliseconds = 3000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const scrypt = promisify(scryptCallback);

class ApiError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

function sendJson(response, status, body) {
	response.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		'X-Content-Type-Options': 'nosniff'
	});
	response.end(JSON.stringify(body));
}

async function readJson(request) {
	let body = '';
	for await (const chunk of request) {
		body += chunk;
		if (Buffer.byteLength(body) > maxRequestBytes) {
			throw new ApiError(413, 'Request body is too large.');
		}
	}

	try {
		return JSON.parse(body);
	} catch {
		throw new ApiError(400, 'Request body must be valid JSON.');
	}
}

async function serveStaticFile(request, response, staticDirectory, pathname) {
	if (!['GET', 'HEAD'].includes(request.method)) return false;
	let relativePath;
	try {
		relativePath = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
	} catch {
		response.writeHead(400).end();
		return true;
	}
	const filePath = resolve(staticDirectory, relativePath);
	if (!filePath.startsWith(`${staticDirectory}${sep}`)) {
		response.writeHead(404).end();
		return true;
	}
	let contents;
	try {
		contents = await readFile(filePath);
	} catch (error) {
		if (error.code === 'ENOENT' || error.code === 'EISDIR') return false;
		throw error;
	}
	const contentType = new Map([
		['.css', 'text/css; charset=utf-8'],
		['.html', 'text/html; charset=utf-8'],
		['.ico', 'image/x-icon'],
		['.jpeg', 'image/jpeg'],
		['.jpg', 'image/jpeg'],
		['.js', 'text/javascript; charset=utf-8'],
		['.json', 'application/json; charset=utf-8'],
		['.png', 'image/png'],
		['.svg', 'image/svg+xml'],
		['.webp', 'image/webp'],
		['.woff2', 'font/woff2']
	]).get(extname(filePath).toLowerCase()) ?? 'application/octet-stream';
	response.writeHead(200, {
		'Content-Type': contentType,
		'Cache-Control': 'no-cache',
		'X-Content-Type-Options': 'nosniff'
	});
	response.end(request.method === 'HEAD' ? undefined : contents);
	return true;
}

// Returns the chosen add-ons for a dish, sorted by id so the same choice always makes the same
// cart line. A missing list means no add-ons.
function normalizeExtras(product, rawExtras) {
	if (rawExtras === undefined || rawExtras === null) return [];
	if (!Array.isArray(rawExtras) || rawExtras.length > 10) {
		throw new ApiError(400, 'Add-ons must be a list of at most 10 choices.');
	}
	const ids = new Set(rawExtras.map(String));
	if (ids.size !== rawExtras.length) throw new ApiError(400, 'An add-on was chosen more than once.');
	const extras = [...ids].sort().map((id) => {
		const extra = (product.extras ?? []).find((entry) => entry.id === id);
		if (!extra) throw new ApiError(400, `${product.name} does not offer that add-on.`);
		return extra;
	});
	return extras;
}

const cartLineKey = (productId, size, extras) => `${productId}:${size}:${extras.map((extra) => extra.id).join(',')}`;
const maxCartLines = 100;

function validateAccountData(payload) {
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
		throw new ApiError(400, 'Account data is required.');
	}
	if (!Array.isArray(payload.cart) || payload.cart.length > maxCartLines) {
		throw new ApiError(400, 'Cart data must be an array with a valid number of items.');
	}
	if (!Array.isArray(payload.favorites) || payload.favorites.length > products.length) {
		throw new ApiError(400, 'Saved products must be an array with a valid number of items.');
	}

	const cartItems = new Map();
	for (const item of payload.cart) {
		if (!item || typeof item !== 'object' || Array.isArray(item)) {
			throw new ApiError(400, 'Each cart item must include a product, size, and quantity.');
		}
		const product = products.find((entry) => entry.id === String(item.id));
		if (!product) throw new ApiError(400, 'The cart contains an unknown product.');
		if (!validSizes.has(item.size)) throw new ApiError(400, 'The cart contains an invalid size.');
		if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > maxQuantity) {
			throw new ApiError(400, `Item quantity must be between 1 and ${maxQuantity}.`);
		}
		const extras = normalizeExtras(product, item.extras);
		const key = cartLineKey(product.id, item.size, extras);
		if (cartItems.has(key)) throw new ApiError(400, 'The cart contains duplicate items.');
		cartItems.set(key, {
			id: product.id,
			size: item.size,
			quantity: item.quantity,
			...(extras.length ? { extras: extras.map((extra) => extra.id) } : {})
		});
	}

	const favorites = new Set();
	for (const productId of payload.favorites) {
		const id = String(productId);
		if (!products.some((product) => product.id === id)) {
			throw new ApiError(400, 'Saved products contain an unknown product.');
		}
		favorites.add(id);
	}
	if (favorites.size !== payload.favorites.length) {
		throw new ApiError(400, 'Saved products cannot contain duplicates.');
	}

	return { cart: [...cartItems.values()], favorites: [...favorites] };
}

function isNativeClient(request) {
	return request.headers[nativeClientHeader] === nativeClientName;
}

function toCents(amount) {
	return Math.round(amount * 100);
}

function parseMoneySetting(name, value) {
	if (value === undefined || String(value).trim() === '') return 0;
	const amount = Number(value);
	if (!Number.isFinite(amount) || amount < 0 || amount > maxMoneyAmount) {
		throw new Error(`${name} must be a number between 0 and ${maxMoneyAmount.toLocaleString('en')}.`);
	}
	return toCents(amount);
}

function parseTaxRate(value) {
	if (value === undefined || String(value).trim() === '') return 0;
	const rate = Number(value);
	if (!Number.isFinite(rate) || rate < 0 || rate > 50) {
		throw new Error('TAX_RATE must be a percentage between 0 and 50.');
	}
	return rate;
}

// A promo code problem. The quote endpoint reports it next to the totals instead of failing.
class PromoError extends ApiError {
	constructor(message) {
		super(400, message);
	}
}

const promoKinds = new Set(['percent', 'fixed', 'free_delivery']);
const promoCodePattern = /^[A-Z0-9_-]{3,20}$/;
const normalizePromoCode = (value) => typeof value === 'string' ? value.trim().toUpperCase() : '';

function describePromo(promo, currency) {
	if (promo.kind === 'percent') return `${promo.amount}% off`;
	if (promo.kind === 'fixed') return `${formatMoney(promo.amount / 100, currency)} off`;
	return 'Free delivery';
}

// Throws a PromoError when the code cannot be used on an order with this subtotal right now.
function checkPromo(promo, subtotalCents, currency, now = new Date()) {
	if (!promo || !promo.active) throw new PromoError('That promo code isn’t valid.');
	if (promo.expiresAt && promo.expiresAt <= now.toISOString()) throw new PromoError('That promo code has expired.');
	if (promo.maxUses !== null && promo.uses >= promo.maxUses) throw new PromoError('That promo code has been fully used.');
	if (subtotalCents < promo.minSubtotalCents) {
		throw new PromoError(`Spend at least ${formatMoney(promo.minSubtotalCents / 100, currency)} to use ${promo.code}.`);
	}
}

// Prices every line from the current menu, applies a promo code, and adds delivery and tax.
// All arithmetic is in cents. Tax is rounded per unit and charged on menu prices before any
// discount, so the PayPal item breakdown adds up to exactly the tax total.
function priceItems(rawItems, menu, pricing, promo = null) {
	if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > maxCartLines) {
		throw new ApiError(400, `An order must contain between 1 and ${maxCartLines} items.`);
	}
	const normalizedItems = new Map();
	for (const item of rawItems) {
		if (!item || typeof item !== 'object' || Array.isArray(item)) {
			throw new ApiError(400, 'Each order item must include a product, size, and quantity.');
		}
		const product = menu.find((entry) => entry.id === String(item.id));
		if (!product) throw new ApiError(400, 'An order contains an unknown product.');
		if (!product.available) throw new ApiError(409, `${product.name} is not available right now. Remove it to continue.`);
		if (!validSizes.has(item.size)) throw new ApiError(400, 'An order contains an invalid size.');
		if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > maxQuantity) {
			throw new ApiError(400, `Item quantity must be between 1 and ${maxQuantity}.`);
		}

		const extras = normalizeExtras(product, item.extras);
		const key = cartLineKey(product.id, item.size, extras);
		const previous = normalizedItems.get(key);
		const quantity = (previous?.quantity ?? 0) + item.quantity;
		if (quantity > maxQuantity) throw new ApiError(400, `Combined item quantity cannot exceed ${maxQuantity}.`);
		const unitCents = toCents(product.price) + extras.reduce((sum, extra) => sum + toCents(extra.price), 0);
		normalizedItems.set(key, {
			productId: product.id,
			name: product.name,
			size: item.size,
			extras: extras.map(({ id, name, price }) => ({ id, name, price })),
			quantity,
			unitPrice: unitCents / 100,
			unitTax: Math.round(unitCents * pricing.taxRate / 100) / 100
		});
	}

	const items = [...normalizedItems.values()];
	const subtotalCents = items.reduce((sum, item) => sum + toCents(item.unitPrice) * item.quantity, 0);
	const taxCents = items.reduce((sum, item) => sum + toCents(item.unitTax) * item.quantity, 0);
	let discountCents = 0;
	let promoFreeDelivery = false;
	if (promo) {
		checkPromo(promo, subtotalCents, pricing.currency);
		if (promo.kind === 'percent') discountCents = Math.round(subtotalCents * promo.amount / 100);
		if (promo.kind === 'fixed') discountCents = Math.min(promo.amount, subtotalCents);
		if (promo.kind === 'free_delivery') promoFreeDelivery = true;
	}
	const discountedSubtotalCents = subtotalCents - discountCents;
	const freeDelivery = promoFreeDelivery
		|| (pricing.freeDeliveryThresholdCents > 0 && discountedSubtotalCents >= pricing.freeDeliveryThresholdCents);
	const deliveryFeeCents = freeDelivery ? 0 : pricing.deliveryFeeCents;
	return {
		items,
		subtotal: subtotalCents / 100,
		discount: discountCents / 100,
		promoCode: promo?.code ?? null,
		deliveryFee: deliveryFeeCents / 100,
		tax: taxCents / 100,
		total: (discountedSubtotalCents + deliveryFeeCents + taxCents) / 100
	};
}

// "Party Jollof Rice & Chicken (Extra dodo, Less pepper)"
function itemLabel(item) {
	const extras = Array.isArray(item.extras) ? item.extras : [];
	return extras.length ? `${item.name} (${extras.map((extra) => extra.name).join(', ')})` : item.name;
}

async function validateOrder(payload, menu, pricing, findPromo) {
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
		throw new ApiError(400, 'Order details are required.');
	}
	const customer = payload.customer;
	if (!customer || typeof customer !== 'object' || Array.isArray(customer)) {
		throw new ApiError(400, 'Customer details are required.');
	}

	const name = typeof customer.name === 'string' ? customer.name.trim() : '';
	const email = typeof customer.email === 'string' ? customer.email.trim() : '';
	if (!name || name.length > 120) throw new ApiError(400, 'Name is required and must be at most 120 characters.');
	if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		throw new ApiError(400, 'A valid email address is required.');
	}
	const promoCode = normalizePromoCode(payload.promoCode);
	const promo = promoCode ? await findPromo(promoCode) : null;
	if (promoCode && !promo) throw new PromoError('That promo code isn’t valid.');
	return {
		customer: { name, email },
		...priceItems(payload.items, menu, pricing, promo)
	};
}

function hashToken(token) {
	return createHash('sha256').update(token).digest('hex');
}

function hexDigestsMatch(left, right) {
	if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
	return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

// Marks an order as paid and starts its fulfillment timeline. Returns true when it changed.
function markOrderPaid(order, captureId) {
	let changed = false;
	if (order.status !== 'completed') {
		order.status = 'completed';
		order.completedAt ||= new Date().toISOString();
		changed = true;
	}
	if (captureId && order.paypalCaptureId !== captureId) {
		order.paypalCaptureId = captureId;
		changed = true;
	}
	if (!order.fulfillment) {
		order.fulfillment = 'received';
		order.fulfillmentHistory = [{ status: 'received', at: new Date().toISOString() }];
		changed = true;
	}
	return changed;
}

const paymentMethodLabels = { paypal: 'PayPal', cash: 'Pay on delivery' };
const singleLine = (value, maxLength) => typeof value === 'string'
	? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength + 1)
	: '';

function validateDeliveryDetails(customer) {
	const phone = singleLine(customer.phone, 20);
	const address = singleLine(customer.address, 300);
	const notes = singleLine(customer.notes, 300);
	if (!/^\+?[\d\s()-]{7,20}$/.test(phone) || phone.replace(/\D/g, '').length < 7) {
		throw new ApiError(400, 'Enter a phone number the rider can call (at least 7 digits).');
	}
	if (address.length < 5 || address.length > 300) {
		throw new ApiError(400, 'Enter a delivery address of 5 to 300 characters.');
	}
	if (notes.length > 300) throw new ApiError(400, 'Delivery notes must be at most 300 characters.');
	return { phone, address, ...(notes ? { notes } : {}) };
}

const shortOrderId = (id) => id.slice(0, 6).toUpperCase();

function formatMoney(amount, currency) {
	return `${currency} ${Number(amount).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function orderSummaryLines(order) {
	return [
		...order.items.map((item) => `  ${item.quantity} × ${itemLabel(item)} — ${formatMoney(item.unitPrice * item.quantity, order.currency)}`),
		'',
		`  Subtotal: ${formatMoney(order.subtotal ?? order.total, order.currency)}`,
		...(order.promoCode ? [`  Promo ${order.promoCode}: ${order.discount ? `-${formatMoney(order.discount, order.currency)}` : 'free delivery'}`] : []),
		...(order.deliveryFee ? [`  Delivery: ${formatMoney(order.deliveryFee, order.currency)}`] : []),
		...(order.tax ? [`  Tax: ${formatMoney(order.tax, order.currency)}`] : []),
		`  Total: ${formatMoney(order.total, order.currency)}`,
		`  Payment: ${paymentMethodLabels[order.paymentMethod ?? 'paypal']}`
	];
}

function estimatedDeliveryAt(order, etaMinutes) {
	if (!order.fulfillment || finalFulfillmentStatuses.has(order.fulfillment)) return null;
	const receivedAt = order.fulfillmentHistory?.[0]?.at ?? order.completedAt ?? order.createdAt;
	const time = new Date(receivedAt).valueOf();
	return Number.isFinite(time) ? new Date(time + etaMinutes * 60 * 1000).toISOString() : null;
}

function customerOrderView(order) {
	return {
		id: order.id,
		createdAt: order.createdAt,
		completedAt: order.completedAt ?? null,
		status: order.status,
		paymentMethod: order.paymentMethod ?? 'paypal',
		fulfillment: order.fulfillment ?? null,
		fulfillmentHistory: Array.isArray(order.fulfillmentHistory) ? order.fulfillmentHistory : [],
		currency: order.currency,
		subtotal: order.subtotal ?? order.total,
		discount: order.discount ?? 0,
		promoCode: order.promoCode ?? null,
		deliveryFee: order.deliveryFee ?? 0,
		tax: order.tax ?? 0,
		total: order.total,
		items: order.items.map((item) => ({
			productId: item.productId,
			name: item.name,
			size: item.size,
			extras: Array.isArray(item.extras) ? item.extras : [],
			quantity: item.quantity,
			unitPrice: item.unitPrice
		}))
	};
}

function adminOrderView(order) {
	return {
		...customerOrderView(order),
		customer: {
			name: order.customer?.name ?? '',
			email: order.customer?.email ?? '',
			address: order.customer?.address ?? '',
			phone: order.customer?.phone ?? '',
			notes: order.customer?.notes ?? ''
		},
		paypalCaptureId: order.paypalCaptureId || null,
		refunds: Array.isArray(order.refunds) ? order.refunds : []
	};
}

function formatAddress(address) {
	if (!address) return '';
	return [
		address.address_line_1,
		address.address_line_2,
		address.admin_area_2,
		address.admin_area_1,
		address.postal_code,
		address.country_code
	].filter((part) => typeof part === 'string' && part.trim()).join(', ');
}

function getCapture(orderDetails, orderId) {
	if (orderDetails?.id !== orderId || orderDetails.status !== 'COMPLETED') return null;
	const purchaseUnit = orderDetails.purchase_units?.[0];
	const capture = purchaseUnit?.payments?.captures?.find((item) => item.status === 'COMPLETED');
	if (!capture || capture.amount?.currency_code !== purchaseUnit.amount?.currency_code) return null;
	return { orderDetails, purchaseUnit, capture };
}

function getCookie(request, name) {
	for (const part of (request.headers.cookie ?? '').split(';')) {
		const separator = part.indexOf('=');
		if (separator < 0) continue;
		if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
	}
	return '';
}

export function createServer({ dataDirectory = defaultDataDirectory, databaseUrl = process.env.DATABASE_URL, store: sharedStore, staticDirectory = defaultStaticDirectory, env = process.env, fetchImpl = globalThis.fetch, deliverPasswordResetEmail, deliverEmail, oauthClient = oidc } = {}) {
	const pricing = {
		deliveryFeeCents: parseMoneySetting('DELIVERY_FEE', env.DELIVERY_FEE),
		freeDeliveryThresholdCents: parseMoneySetting('FREE_DELIVERY_THRESHOLD', env.FREE_DELIVERY_THRESHOLD),
		taxRate: parseTaxRate(env.TAX_RATE)
	};
	const whatsappNumber = (env.WHATSAPP_NUMBER ?? '').replace(/[\s()+.-]/g, '');
	if (whatsappNumber && !/^[1-9]\d{7,14}$/.test(whatsappNumber)) {
		throw new Error('WHATSAPP_NUMBER must be a phone number in international format, such as +2348012345678.');
	}
	if (env.VERCEL && !databaseUrl && !sharedStore) {
		throw new Error('DATABASE_URL must be set on Vercel. Connect a Postgres database such as Neon to the project.');
	}
	// The database opens on the first request, so a misconfigured setting above still fails fast.
	// A store passed in by the caller is shared with other servers and stays open on close.
	let storePromise = sharedStore ? Promise.resolve(sharedStore) : null;
	const getStore = () => {
		storePromise ??= openStore({ databaseUrl, dataDirectory }).catch((error) => {
			storePromise = null;
			throw error;
		});
		return storePromise;
	};
	const query = async (text, params) => (await getStore()).query(text, params);
	// Promo amounts are a whole percentage for percent codes and cents for fixed codes.
	const promoFromRow = (row) => row ? {
		code: row.code,
		kind: row.kind,
		amount: row.amount,
		minSubtotalCents: row.min_subtotal_cents,
		maxUses: row.max_uses,
		uses: row.uses,
		expiresAt: row.expires_at,
		active: row.active === true,
		createdAt: row.created_at
	} : null;
	const findPromo = async (code) => promoFromRow((await query('SELECT * FROM promo_codes WHERE code = $1', [code]))[0]);
	const listPromos = async () => (await query('SELECT * FROM promo_codes ORDER BY created_at DESC')).map(promoFromRow);
	const createPromo = async (values) => (await query(`
		INSERT INTO promo_codes (code, kind, amount, min_subtotal_cents, max_uses, expires_at, active, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
		ON CONFLICT (code) DO NOTHING RETURNING code
	`, values)).length;
	const setPromoActive = (active, code) => query('UPDATE promo_codes SET active = $1 WHERE code = $2', [active, code]);
	const deletePromo = (code) => query('DELETE FROM promo_codes WHERE code = $1', [code]);
	// Claims one use only while the code still has one left, so two last-minute orders can't both win.
	const claimPromoUse = async (code) => (await query(`
		UPDATE promo_codes SET uses = uses + 1
		WHERE code = $1 AND active AND (max_uses IS NULL OR uses < max_uses)
		RETURNING code
	`, [code])).length;
	const countPromoUse = (code) => query('UPDATE promo_codes SET uses = uses + 1 WHERE code = $1', [code]);
	const saveMenuOverride = (productId, priceCents, available, updatedAt) => query(`
		INSERT INTO menu_overrides (product_id, price_cents, available, updated_at)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (product_id) DO UPDATE SET
			price_cents = excluded.price_cents,
			available = excluded.available,
			updated_at = excluded.updated_at
	`, [productId, priceCents, available, updatedAt]);
	// The catalog file is the base menu; admins can override each dish's price and availability.
	const getMenu = async () => {
		const rows = await query('SELECT product_id, price_cents, available FROM menu_overrides');
		const overrides = new Map(rows.map((row) => [row.product_id, row]));
		return products.map((product) => {
			const override = overrides.get(product.id);
			return {
				...product,
				price: Number.isSafeInteger(override?.price_cents) ? override.price_cents / 100 : product.price,
				basePrice: product.price,
				available: override ? override.available === true : true
			};
		});
	};
	const publicProduct = ({ basePrice, available, ...product }) => product;
	const saveAccountData = (userId, cartJson, favoritesJson, updatedAt) => query(`
		INSERT INTO account_data (user_id, cart_json, favorites_json, updated_at)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (user_id) DO UPDATE SET
			cart_json = excluded.cart_json,
			favorites_json = excluded.favorites_json,
			updated_at = excluded.updated_at
	`, [userId, cartJson, favoritesJson, updatedAt]);
	const ensureAccountData = (userId) => query('INSERT INTO account_data (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
	const loadAccountData = async (userId) => {
		await ensureAccountData(userId);
		const [data] = await query('SELECT cart_json, favorites_json, updated_at FROM account_data WHERE user_id = $1', [userId]);
		return {
			cart: JSON.parse(data.cart_json),
			favorites: JSON.parse(data.favorites_json),
			updatedAt: data.updated_at
		};
	};
	const paypalClientId = env.PAYPAL_CLIENT_ID?.trim() ?? '';
	const paypalClientSecret = env.PAYPAL_CLIENT_SECRET?.trim() ?? '';
	const paypalEnvironment = env.PAYPAL_ENV?.trim() || 'sandbox';
	// The shop's currency. PAYPAL_CURRENCY is the older name for the same setting.
	const paypalCurrency = (env.CURRENCY?.trim() || env.PAYPAL_CURRENCY?.trim() || 'NGN').toUpperCase();
	const paypalWebhookId = env.PAYPAL_WEBHOOK_ID?.trim() ?? '';
	if (!['sandbox', 'live'].includes(paypalEnvironment)) {
		throw new Error('PAYPAL_ENV must be either sandbox or live.');
	}
	if (!/^[A-Z]{3}$/.test(paypalCurrency)) {
		throw new Error('CURRENCY must be a three-letter currency code, such as NGN.');
	}
	pricing.currency = paypalCurrency;
	const adminPromoView = (promo) => ({
		code: promo.code,
		kind: promo.kind,
		amount: promo.kind === 'fixed' ? promo.amount / 100 : promo.amount,
		description: describePromo(promo, paypalCurrency),
		minSubtotal: promo.minSubtotalCents / 100,
		maxUses: promo.maxUses,
		uses: promo.uses,
		expiresAt: promo.expiresAt,
		active: promo.active,
		createdAt: promo.createdAt
	});

	function validatePromoInput(payload) {
		if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
			throw new ApiError(400, 'Promo code details are required.');
		}
		const code = normalizePromoCode(payload.code);
		if (!promoCodePattern.test(code)) {
			throw new ApiError(400, 'Codes are 3 to 20 letters, numbers, dashes or underscores.');
		}
		if (!promoKinds.has(payload.kind)) throw new ApiError(400, 'Choose percent, fixed, or free_delivery.');
		let amount = 0;
		if (payload.kind === 'percent') {
			if (!Number.isInteger(payload.amount) || payload.amount < 1 || payload.amount > 100) {
				throw new ApiError(400, 'A percent discount must be a whole number from 1 to 100.');
			}
			amount = payload.amount;
		}
		if (payload.kind === 'fixed') {
			const value = payload.amount;
			if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.01 || value > maxMoneyAmount
				|| Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
				throw new ApiError(400, `A fixed discount must be between 0.01 and ${maxMoneyAmount.toLocaleString('en')} with at most two decimals.`);
			}
			amount = toCents(value);
		}
		const minSubtotal = payload.minSubtotal ?? 0;
		if (typeof minSubtotal !== 'number' || !Number.isFinite(minSubtotal) || minSubtotal < 0 || minSubtotal > maxMoneyAmount) {
			throw new ApiError(400, `The minimum order must be between 0 and ${maxMoneyAmount.toLocaleString('en')}.`);
		}
		const maxUses = payload.maxUses ?? null;
		if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1_000_000)) {
			throw new ApiError(400, 'The use limit must be a whole number of at least 1, or empty for no limit.');
		}
		let expiresAt = null;
		if (payload.expiresAt !== undefined && payload.expiresAt !== null && payload.expiresAt !== '') {
			const time = typeof payload.expiresAt === 'string' ? new Date(payload.expiresAt) : new Date(NaN);
			if (Number.isNaN(time.valueOf())) throw new ApiError(400, 'The expiry must be a valid date and time.');
			if (time <= new Date()) throw new ApiError(400, 'The expiry must be in the future.');
			expiresAt = time.toISOString();
		}
		return { code, kind: payload.kind, amount, minSubtotalCents: toCents(minSubtotal), maxUses, expiresAt };
	}
	const paypalApiUrl = paypalEnvironment === 'live'
		? 'https://api-m.paypal.com'
		: 'https://api-m.sandbox.paypal.com';
	const paypalEnabled = env.APP_MODE !== 'preview' && Boolean(paypalClientId && paypalClientSecret)
		&& paypalCurrencies.has(paypalCurrency);
	if (paypalClientId && !paypalCurrencies.has(paypalCurrency)) {
		console.warn(`PayPal is turned off: it does not accept ${paypalCurrency}. Customers can still pay on delivery.`);
	}
	const publicPricing = {
		currency: paypalCurrency,
		deliveryFee: pricing.deliveryFeeCents / 100,
		freeDeliveryThreshold: pricing.freeDeliveryThresholdCents / 100,
		taxRate: pricing.taxRate
	};
	const adminEmails = new Set((env.ADMIN_EMAILS ?? '')
		.split(',')
		.map((email) => email.trim().toLowerCase())
		.filter(Boolean));
	const isAdmin = (user) => Boolean(user?.email) && adminEmails.has(user.email);
	const deliveryEtaMinutes = env.DELIVERY_ETA_MINUTES?.trim() ? Number(env.DELIVERY_ETA_MINUTES) : 35;
	if (!Number.isInteger(deliveryEtaMinutes) || deliveryEtaMinutes < 5 || deliveryEtaMinutes > 240) {
		throw new Error('DELIVERY_ETA_MINUTES must be a whole number of minutes between 5 and 240.');
	}
	const payOnDeliveryEnabled = env.APP_MODE !== 'preview' && env.PAY_ON_DELIVERY?.trim() !== 'false';
	const orderNotificationEmails = (env.ORDER_NOTIFICATION_EMAIL?.trim() || [...adminEmails].join(','))
		.split(',')
		.map((email) => email.trim().toLowerCase())
		.filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
	const orderEmailEnabled = () => env.APP_MODE !== 'preview' && Boolean(deliverEmail || smtpTransport);
	const customerView = (order) => ({
		...customerOrderView(order),
		estimatedDeliveryAt: estimatedDeliveryAt(order, deliveryEtaMinutes)
	});
	const adminView = (order) => ({
		...adminOrderView(order),
		estimatedDeliveryAt: estimatedDeliveryAt(order, deliveryEtaMinutes)
	});
	const storeOrigin = (request) => {
		if (allowedAppOrigin) return allowedAppOrigin;
		try {
			if (request?.headers.origin) return new URL(request.headers.origin).origin;
		} catch {
			// Fall through to the default origin.
		}
		return authAppOrigin || 'http://127.0.0.1:5173';
	};

	// Email is sent after the response so a slow mail server never delays a customer.
	function queueEmail(message, description) {
		if (!orderEmailEnabled() || !message.to) return;
		const sending = new Promise((resolveSend) => setImmediate(resolveSend)).then(async () => {
			try {
				if (deliverEmail) await deliverEmail(message);
				else await smtpTransport.sendMail({ from: smtpFrom, ...message });
			} catch (error) {
				console.error(`Could not send the ${description} email:`, {
					code: error.code,
					command: error.command,
					responseCode: error.responseCode
				});
			}
		});
		keepAlive(sending);
	}

	function emailNewOrder(order, request, trackingToken) {
		const id = shortOrderId(order.id);
		const origin = storeOrigin(request);
		const view = customerView(order);
		const eta = view.estimatedDeliveryAt
			? new Date(view.estimatedDeliveryAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
			: '';
		if (orderNotificationEmails.length) {
			queueEmail({
				to: orderNotificationEmails.join(', '),
				subject: `New Food 4 U order #${id} · ${formatMoney(order.total, order.currency)}`,
				text: [
					`A new order just came in (#${id}).`,
					'',
					'Customer',
					`  ${order.customer.name}`,
					`  ${order.customer.email}`,
					...(order.customer.phone ? [`  ${order.customer.phone}`] : []),
					`  ${order.customer.address || 'Delivery address not provided yet'}`,
					...(order.customer.notes ? [`  Notes: ${order.customer.notes}`] : []),
					'',
					'Order',
					...orderSummaryLines(order),
					'',
					`Open the kitchen dashboard: ${new URL('/admin', origin)}`
				].join('\n')
			}, 'new-order notification');
		}
		const trackingUrl = trackingToken
			? `${new URL('/', origin)}?${new URLSearchParams({ track: order.id, token: trackingToken })}`
			: '';
		queueEmail({
			to: order.customer.email,
			subject: `Your Food 4 U order #${id} is confirmed`,
			text: [
				`Hi ${order.customer.name},`,
				'',
				`Thanks for your order! The kitchen has it${eta ? ` and it should arrive around ${eta}` : ''}.`,
				'',
				...orderSummaryLines(order),
				...(order.customer.address ? ['', `Delivering to: ${order.customer.address}`] : []),
				'',
				trackingUrl
					? `Follow your order live: ${trackingUrl}`
					: 'Follow your order live in the Food 4 U app or in your account on the website.',
				'',
				'— Food 4 U'
			].join('\n')
		}, 'order confirmation');
	}

	function emailStatusChange(order) {
		const id = shortOrderId(order.id);
		const messages = {
			out_for_delivery: [
				`Your Food 4 U order #${id} is on its way`,
				`Good news, ${order.customer.name}: your rider has picked up your order and is heading to you now.`
			],
			cancelled: [
				`Your Food 4 U order #${id} was cancelled`,
				`Sorry, ${order.customer.name}: we had to cancel your order. If you already paid, a refund will follow. Reply to this email if you have questions.`
			]
		};
		const message = messages[order.fulfillment];
		if (!message || !order.customer?.email) return;
		queueEmail({
			to: order.customer.email,
			subject: message[0],
			text: [message[1], '', ...orderSummaryLines(order), '', '— Food 4 U'].join('\n')
		}, `${order.fulfillment} status`);
	}
	const smtpHost = env.SMTP_HOST?.trim() ?? '';
	const smtpFrom = env.SMTP_FROM?.trim() ?? '';
	const smtpUser = env.SMTP_USER?.trim() ?? '';
	const smtpPassword = env.SMTP_PASSWORD ?? '';
	const smtpPort = Number(env.SMTP_PORT || 587);
	const smtpSecure = env.SMTP_SECURE === 'true' || smtpPort === 465;
	const smtpConfigured = Boolean(smtpHost && smtpFrom && ((smtpUser && smtpPassword) || (!smtpUser && !smtpPassword)));
	if ((smtpHost || smtpFrom || smtpUser || smtpPassword) && !smtpConfigured) {
		throw new Error('Configure SMTP_HOST and SMTP_FROM, and set both SMTP_USER and SMTP_PASSWORD or neither.');
	}
	if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
		throw new Error('SMTP_PORT must be an integer between 1 and 65535.');
	}
	const smtpTransport = smtpConfigured
		? nodemailer.createTransport({
			host: smtpHost,
			port: smtpPort,
			secure: smtpSecure,
			...(smtpUser ? {
				auth: {
					user: smtpUser,
					pass: smtpHost === 'smtp.gmail.com' ? smtpPassword.replace(/\s/g, '') : smtpPassword
				}
			} : {})
		})
		: null;
	const passwordResetEnabled = env.APP_MODE !== 'preview' && Boolean(deliverPasswordResetEmail || smtpTransport);
	const cookieSecure = env.NODE_ENV === 'production' || env.AUTH_COOKIE_SECURE === 'true';
	let allowedAppOrigin = '';
	const appOrigin = env.APP_ORIGIN?.trim() || env.RENDER_EXTERNAL_URL?.trim() || '';
	if (appOrigin) {
		const configuredOrigin = new URL(appOrigin);
		const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(configuredOrigin.hostname);
		if (configuredOrigin.origin !== appOrigin || (configuredOrigin.protocol !== 'https:' && !(configuredOrigin.protocol === 'http:' && isLocalHost))) {
			throw new Error('APP_ORIGIN must be an HTTPS origin (HTTP is allowed for local development).');
		}
		allowedAppOrigin = configuredOrigin.origin;
	}
	if (env.NODE_ENV === 'production' && !allowedAppOrigin) {
		throw new Error('APP_ORIGIN must be configured with the production HTTPS website origin.');
	}
	const authAppOrigin = allowedAppOrigin || (env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:5173');
	const googleClientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
	const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
	if (Boolean(googleClientId) !== Boolean(googleClientSecret)) {
		throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google sign-in.');
	}
	const socialProviders = {
		google: env.APP_MODE !== 'preview' && Boolean(authAppOrigin && googleClientId && googleClientSecret)
	};
	const authRateLimits = new Map();
	const orderRateLimits = new Map();
	const oauthTransactionLifetimeMilliseconds = 10 * 60 * 1000;
	const oauthTransactions = {
		async set(state, transaction) {
			await query('DELETE FROM oauth_transactions WHERE created_at < now() - make_interval(secs => $1)', [oauthTransactionLifetimeMilliseconds / 1000]);
			await query('INSERT INTO oauth_transactions (state, data) VALUES ($1, $2::jsonb)', [state, JSON.stringify(transaction)]);
		},
		// Reading a transaction also removes it, so each sign-in state works once.
		async take(state) {
			const [row] = await query(
				'DELETE FROM oauth_transactions WHERE state = $1 AND created_at >= now() - make_interval(secs => $2) RETURNING data',
				[state, oauthTransactionLifetimeMilliseconds / 1000]
			);
			return row?.data ?? null;
		},
		delete: (state) => query('DELETE FROM oauth_transactions WHERE state = $1', [state])
	};
	let accessToken = '';
	let accessTokenExpiresAt = 0;
	let accessTokenRequest = null;
	const eventStreams = new Set();
	// Vercel's own x-real-ip header names the visitor; elsewhere the socket address does.
	const clientAddress = (request) => (env.VERCEL && request.headers['x-real-ip']) || request.socket.remoteAddress || 'unknown';
	// On Vercel, work that finishes after the response (emails) must be registered with waitUntil;
	// elsewhere waitUntil does nothing and the promise simply runs.
	const keepAlive = (promise) => waitUntil(promise);

	function sendEvent(response, event, data) {
		response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	}

	// Opens a Server-Sent Events stream. Streams end after a fixed lifetime; browsers reconnect
	// automatically, which re-checks the caller's session or tracking token.
	function openEventStream(response, subscriber) {
		if (eventStreams.size >= maxEventStreams) {
			throw new ApiError(503, 'Live updates are busy right now. Please refresh in a moment.');
		}
		response.writeHead(200, {
			'Content-Type': 'text/event-stream; charset=utf-8',
			'Cache-Control': 'no-store',
			Connection: 'keep-alive',
			'X-Accel-Buffering': 'no',
			'X-Content-Type-Options': 'nosniff'
		});
		response.write('retry: 5000\n\n');
		const stream = { response, ...subscriber };
		eventStreams.add(stream);
		watchSharedOrders();
		const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), eventStreamHeartbeatMilliseconds);
		const lifetime = setTimeout(() => response.end(), env.VERCEL ? vercelEventStreamLifetimeMilliseconds : eventStreamLifetimeMilliseconds);
		heartbeat.unref();
		lifetime.unref();
		response.on('close', () => {
			clearInterval(heartbeat);
			clearTimeout(lifetime);
			eventStreams.delete(stream);
		});
		return stream;
	}

	// With a shared database (Vercel), an order can change on another server instance. While any
	// live stream is open here, this instance checks the database every few seconds and forwards
	// orders it has not already sent.
	const sentOrderVersions = new Map();
	let orderPoll = null;
	let orderPollSince = null;
	async function pollOrderChanges() {
		try {
			const store = await getStore();
			orderPollSince ??= await store.now();
			const rows = await store.changedSince('orders', orderPollSince);
			for (const row of rows) {
				if (row.updated_at > orderPollSince) orderPollSince = row.updated_at;
				broadcastOrder(row.data);
			}
		} catch (error) {
			console.error('Could not check for order updates:', error.message);
		}
	}
	function watchSharedOrders() {
		if (!databaseUrl || orderPoll) return;
		orderPoll = setInterval(() => {
			if (eventStreams.size === 0) {
				clearInterval(orderPoll);
				orderPoll = null;
				orderPollSince = null;
				sentOrderVersions.clear();
				return;
			}
			void pollOrderChanges();
		}, sharedOrderPollMilliseconds);
		orderPoll.unref();
		void pollOrderChanges();
	}

	// Postgres stores JSON with its keys reordered, so versions are compared with sorted keys.
	const stableJson = (value) => JSON.stringify(value, (key, item) => item && typeof item === 'object' && !Array.isArray(item)
		? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]]))
		: item);

	function broadcastOrder(order) {
		const version = stableJson(order);
		if (sentOrderVersions.get(order.id) === version) return;
		sentOrderVersions.set(order.id, version);
		if (sentOrderVersions.size > 5000) sentOrderVersions.delete(sentOrderVersions.keys().next().value);
		for (const stream of eventStreams) {
			if (stream.admin) sendEvent(stream.response, 'order', adminView(order));
			else if ((stream.userId && stream.userId === order.userId) || stream.orderId === order.id) {
				sendEvent(stream.response, 'order', customerView(order));
			}
		}
	}

	async function mutateOrders(update) {
		return (await getStore()).mutateCollection('orders', update);
	}

	async function mutateUsers(update) {
		return (await getStore()).mutateCollection('users', update);
	}

	function validateSameOrigin(request) {
		const originHeader = request.headers.origin;
		if (!originHeader && isNativeClient(request)) return;
		if (!originHeader) throw new ApiError(403, 'The request origin could not be verified.');
		let origin;
		try {
			const parsedOrigin = new URL(originHeader);
			origin = parsedOrigin.origin;
			if (!['http:', 'https:'].includes(parsedOrigin.protocol) || origin !== originHeader) {
				throw new Error('Invalid origin.');
			}
		} catch {
			throw new ApiError(403, 'The request origin could not be verified.');
		}
		if (allowedAppOrigin) {
			if (origin !== allowedAppOrigin) throw new ApiError(403, 'The request origin is not allowed.');
			return;
		}
		if (env.NODE_ENV === 'production') throw new ApiError(403, 'The request origin is not configured.');
		const hostname = new URL(origin).hostname;
		if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
			throw new ApiError(403, 'The request origin is not allowed.');
		}
	}

	function enforceRateLimit(limits, request, response, maximum, message) {
		const now = Date.now();
		const key = clientAddress(request);
		let state = limits.get(key);
		if (!state || state.resetAt <= now) state = { count: 0, resetAt: now + 15 * 60 * 1000 };
		state.count += 1;
		limits.set(key, state);
		if (limits.size > 10000) {
			for (const [ip, entry] of limits) {
				if (entry.resetAt <= now || limits.size > 10000) limits.delete(ip);
			}
		}
		if (state.count > maximum) {
			response.setHeader('Retry-After', String(Math.max(1, Math.ceil((state.resetAt - now) / 1000))));
			throw new ApiError(429, message);
		}
	}

	function enforceAuthRateLimit(request, response) {
		enforceRateLimit(authRateLimits, request, response, 10, 'Too many sign-in attempts. Please wait and try again.');
	}

	async function getGoogleOAuthConfiguration() {
		return oauthClient.discovery(
			new URL('https://accounts.google.com'),
			googleClientId,
			{ client_secret: googleClientSecret },
			oauthClient.ClientSecretPost(googleClientSecret)
		);
	}

	function redirectToStore(response, parameters = {}) {
		const destination = new URL('/', authAppOrigin);
		for (const [key, value] of Object.entries(parameters)) destination.searchParams.set(key, value);
		response.writeHead(303, {
			Location: destination.toString(),
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer'
		});
		response.end();
	}

	function clearOAuthStateCookie(response, provider) {
		const cookies = response.getHeader('Set-Cookie');
		const cookieList = Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
		const parts = [
			`dd_oauth_${provider}=`,
			'Path=/api/auth',
			'HttpOnly',
			'SameSite=Lax',
			'Max-Age=0'
		];
		if (cookieSecure) parts.push('Secure');
		response.setHeader('Set-Cookie', [...cookieList, parts.join('; ')]);
	}

	function safeAvatarUrl(value) {
		if (typeof value !== 'string') return '';
		try {
			const picture = new URL(value);
			return picture.protocol === 'https:' ? picture.href : '';
		} catch {
			return '';
		}
	}

	async function findOrCreateOAuthUser(provider, claims) {
		const subject = typeof claims.sub === 'string' ? claims.sub : '';
		const emailClaim = typeof claims.email === 'string' ? claims.email : '';
		const email = emailClaim.trim().toLowerCase();
		const avatarUrl = safeAvatarUrl(claims.picture);
		const verified = claims.email_verified === true || claims.email_verified === 'true';
		const validEmail = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
		if (!subject || !verified || !validEmail) {
			throw new ApiError(403, 'The identity provider did not return a verified email address.');
		}
		return mutateUsers(async (records) => {
			const linked = records.find((record) => record.type === 'user'
				&& record.providerIdentities?.some((identity) =>
					identity.provider === provider && identity.subject === subject));
			if (linked) {
				if (avatarUrl && linked.avatarUrl !== avatarUrl) {
					linked.avatarUrl = avatarUrl;
					return { changed: true, value: linked };
				}
				return { value: linked };
			}

			if (!validEmail) {
				throw new ApiError(403, 'The identity provider did not return an email address we can use.');
			}
			const user = records.find((record) => record.type === 'user' && record.email === email);
			const identity = { provider, subject };
			if (user) {
				user.providerIdentities = [...(user.providerIdentities ?? []), identity];
				user.emailVerified = true;
				if (avatarUrl) user.avatarUrl = avatarUrl;
				return { changed: true, value: user };
			}

			const created = {
				id: randomUUID(),
				type: 'user',
				email,
				emailVerified: verified,
				...(avatarUrl ? { avatarUrl } : {}),
				providerIdentities: [identity],
				createdAt: new Date().toISOString()
			};
			records.push(created);
			return { changed: true, value: created };
		});
	}

	async function issueSession(user, response, includeCookie = true) {
		const now = Date.now();
		const secret = randomBytes(32).toString('base64url');
		const salt = randomBytes(16).toString('hex');
		const session = {
			id: randomUUID(),
			type: 'session',
			userId: user.id,
			tokenHash: (await scrypt(secret, Buffer.from(salt, 'hex'), 32)).toString('hex'),
			salt,
			createdAt: new Date(now).toISOString(),
			expiresAt: new Date(now + sessionLifetimeSeconds * 1000).toISOString()
		};
		await mutateUsers(async (records) => {
			for (let index = records.length - 1; index >= 0; index -= 1) {
				if (records[index].type === 'session'
					&& (records[index].expiresAt <= new Date(now).toISOString() || records[index].userId === user.id)) {
					records.splice(index, 1);
				}
			}
			records.push(session);
			return { changed: true };
		});
		const token = `${session.id}.${secret}`;
		if (includeCookie) {
			const cookieParts = [
				`${sessionCookieName}=${token}`,
				'Path=/',
				'HttpOnly',
				'SameSite=Strict',
				`Max-Age=${sessionLifetimeSeconds}`
			];
			if (cookieSecure) cookieParts.push('Secure');
			response.setHeader('Set-Cookie', cookieParts.join('; '));
		}
		return token;
	}

	async function getAuthenticatedUser(request) {
		const authorization = request.headers.authorization;
		const bearerToken = isNativeClient(request)
			&& typeof authorization === 'string'
			&& authorization.startsWith('Bearer ')
			? authorization.slice(7)
			: '';
		const token = isNativeClient(request) ? bearerToken : getCookie(request, sessionCookieName);
		const tokenMatch = token.match(/^([0-9a-f-]{36})\.([A-Za-z0-9_-]{40,60})$/);
		if (!tokenMatch) throw new ApiError(401, 'Sign in to continue.');
		const [, sessionId, secret] = tokenMatch;
		const session = await mutateUsers(async (records) => {
			const now = new Date().toISOString();
			let changed = false;
			for (let index = records.length - 1; index >= 0; index -= 1) {
				if (records[index].type === 'session' && records[index].expiresAt <= now) {
					records.splice(index, 1);
					changed = true;
				}
			}
			const activeSession = records.find((record) =>
				record.type === 'session' && record.id === sessionId && record.expiresAt > now);
			return {
				changed,
				value: activeSession ?? null
			};
		});
		if (!session) throw new ApiError(401, 'Your sign-in has expired. Please sign in again.');
		const tokenHash = Buffer.from(await scrypt(secret, Buffer.from(session.salt, 'hex'), 32));
		const savedHash = Buffer.from(session.tokenHash, 'hex');
		if (savedHash.length !== tokenHash.length || !timingSafeEqual(savedHash, tokenHash)) {
			throw new ApiError(401, 'Your sign-in has expired. Please sign in again.');
		}
		const user = await mutateUsers(async (records) => ({
			value: records.find((record) => record.type === 'user' && record.id === session.userId) ?? null
		}));
		if (!user) throw new ApiError(401, 'Your sign-in has expired. Please sign in again.');
		return { user, session };
	}

	function publicUser(user) {
		const avatarUrl = safeAvatarUrl(user.avatarUrl);
		return {
			id: user.id,
			email: user.email,
			createdAt: user.createdAt,
			isAdmin: isAdmin(user),
			...(avatarUrl ? { avatarUrl } : {})
		};
	}

	function hasSessionCredentials(request) {
		const hasMobileSession = isNativeClient(request)
			&& typeof request.headers.authorization === 'string'
			&& request.headers.authorization.startsWith('Bearer ');
		return Boolean(getCookie(request, sessionCookieName) || hasMobileSession);
	}

	async function requireAdmin(request) {
		const { user } = await getAuthenticatedUser(request);
		if (!isAdmin(user)) throw new ApiError(403, 'Admin access is required.');
		return user;
	}

	// A customer may follow an order with its tracking token, or by being signed in as its owner.
	// Anything else gets the same 404 so order IDs cannot be probed.
	async function findTrackableOrder(request, url, orderId) {
		if (!uuidPattern.test(orderId)) throw new ApiError(404, 'Order not found.');
		const order = await mutateOrders(async (orders) => ({
			value: orders.find((entry) => entry.id === orderId) ?? null
		}));
		if (!order) throw new ApiError(404, 'Order not found.');
		const token = url.searchParams.get('token') ?? '';
		if (/^[A-Za-z0-9_-]{43}$/.test(token) && hexDigestsMatch(hashToken(token), order.trackingTokenHash)) {
			return order;
		}
		if (order.userId && hasSessionCredentials(request)) {
			try {
				const { user } = await getAuthenticatedUser(request);
				if (user.id === order.userId) return order;
			} catch (error) {
				if (!(error instanceof ApiError)) throw error;
			}
		}
		throw new ApiError(404, 'Order not found.');
	}

	async function getAccessToken() {
		if (!paypalEnabled) throw new ApiError(503, 'PayPal is not configured on the server.');
		if (accessToken && accessTokenExpiresAt > Date.now() + 30000) return accessToken;
		if (accessTokenRequest) return accessTokenRequest;

		accessTokenRequest = (async () => {
			let response;
			try {
				response = await fetchImpl(`${paypalApiUrl}/v1/oauth2/token`, {
					method: 'POST',
					signal: AbortSignal.timeout(15000),
					headers: {
						Authorization: `Basic ${Buffer.from(`${paypalClientId}:${paypalClientSecret}`).toString('base64')}`,
						'Content-Type': 'application/x-www-form-urlencoded'
					},
					body: 'grant_type=client_credentials'
				});
			} catch (error) {
				console.error('Could not connect to PayPal while requesting an access token:', error);
				throw new ApiError(502, 'Could not connect to PayPal. Please try again.');
			}
			if (!response.ok) {
				console.error(`PayPal access-token request failed with status ${response.status}.`);
				throw new ApiError(502, 'PayPal authentication failed. Check the server credentials.');
			}
			const result = await response.json();
			if (typeof result.access_token !== 'string' || !Number.isFinite(result.expires_in)) {
				throw new ApiError(502, 'PayPal returned an invalid authentication response.');
			}
			accessToken = result.access_token;
			accessTokenExpiresAt = Date.now() + result.expires_in * 1000;
			return accessToken;
		})();
		try {
			return await accessTokenRequest;
		} finally {
			accessTokenRequest = null;
		}
	}

	async function paypalRequest(path, { method = 'GET', body, requestId } = {}) {
		const token = await getAccessToken();
		let response;
		try {
			response = await fetchImpl(`${paypalApiUrl}${path}`, {
				method,
				signal: AbortSignal.timeout(15000),
				headers: {
					Authorization: `Bearer ${token}`,
					...(body ? { 'Content-Type': 'application/json' } : {}),
					...(requestId ? { 'PayPal-Request-Id': requestId } : {})
				},
				...(body ? { body: JSON.stringify(body) } : {})
			});
		} catch (error) {
			console.error('Could not connect to PayPal API:', error);
			throw new ApiError(502, 'Could not connect to PayPal. Please try again.');
		}
		if (!response.ok) {
			console.error(`PayPal API request ${method} ${path} failed with status ${response.status}.`);
			throw new ApiError(502, 'PayPal could not complete the payment request.');
		}
		return response.json();
	}

	async function capturePayPalOrder(order) {
		let captured;
		try {
			captured = await paypalRequest(`/v2/checkout/orders/${encodeURIComponent(order.paypalOrderId)}/capture`, {
				method: 'POST',
				body: {},
				requestId: order.id
			});
		} catch (error) {
			if (!(error instanceof ApiError) || error.status !== 502) throw error;
			captured = await paypalRequest(`/v2/checkout/orders/${encodeURIComponent(order.paypalOrderId)}`);
		}
		const result = getCapture(captured, order.paypalOrderId);
		if (!result) {
			throw new ApiError(409, 'PayPal has not confirmed this payment. Please check your PayPal account before trying again.');
		}
		if (result.capture.amount.value !== order.total.toFixed(2)
			|| result.capture.amount.currency_code !== order.currency) {
			console.error(`PayPal capture amount did not match order ${order.id}.`);
			throw new ApiError(409, 'The confirmed payment amount did not match this order. Please contact the shop.');
		}
		return result;
	}

	async function verifyWebhook(headers, event) {
		if (!paypalWebhookId) throw new ApiError(503, 'PayPal webhook verification is not configured.');
		const verification = await paypalRequest('/v1/notifications/verify-webhook-signature', {
			method: 'POST',
			body: {
				auth_algo: headers['paypal-auth-algo'],
				cert_url: headers['paypal-cert-url'],
				transmission_id: headers['paypal-transmission-id'],
				transmission_sig: headers['paypal-transmission-sig'],
				transmission_time: headers['paypal-transmission-time'],
				webhook_id: paypalWebhookId,
				webhook_event: event
			}
		});
		if (verification.verification_status !== 'SUCCESS') {
			throw new ApiError(400, 'PayPal webhook signature verification failed.');
		}
	}

	const server = createHttpServer(async (request, response) => {
		try {
			const url = new URL(request.url, 'http://localhost');
			const origin = request.headers.origin;
			if (
				env.APP_MODE === 'preview'
				&& previewWebApiPaths.has(url.pathname)
				&& typeof origin === 'string'
				&& previewWebOrigins.has(origin)
			) {
				if (request.method === 'OPTIONS') {
					const requestedHeaders = (request.headers['access-control-request-headers'] ?? '')
						.split(',')
						.map((header) => header.trim().toLowerCase())
						.filter(Boolean);
					if (
						request.headers['access-control-request-method'] !== 'GET'
						|| requestedHeaders.some((header) => header !== previewWebRequestHeader)
					) {
						sendJson(response, 403, { error: 'This preview API request is not allowed.' });
						return;
					}
					response.writeHead(204, {
						'Access-Control-Allow-Origin': origin,
						'Access-Control-Allow-Methods': 'GET',
						'Access-Control-Allow-Headers': previewWebRequestHeader,
						'Access-Control-Max-Age': '600',
						'Vary': 'Origin'
					});
					response.end();
					return;
				}
				if (request.method === 'GET') {
					response.setHeader('Access-Control-Allow-Origin', origin);
					response.setHeader('Vary', 'Origin');
				}
			}
			if (request.method === 'GET' && url.pathname === '/api/health') {
				sendJson(response, 200, { status: 'ok' });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/config') {
				sendJson(response, 200, {
					accountsEnabled: env.APP_MODE !== 'preview',
					passwordResetEnabled,
					socialProviders,
					pricing: publicPricing,
					payOnDelivery: payOnDeliveryEnabled,
					deliveryEtaMinutes,
					orderEmails: orderEmailEnabled(),
					whatsappNumber: whatsappNumber || null
				});
				return;
			}
			if (env.APP_MODE === 'preview' && (url.pathname.startsWith('/api/auth/')
				|| url.pathname.startsWith('/api/account/')
				|| url.pathname.startsWith('/api/admin/'))) {
				throw new ApiError(503, 'Accounts are disabled for this public preview.');
			}
			const oauthStartMatch = url.pathname.match(/^\/api\/auth\/(google)\/start$/);
			if (request.method === 'GET' && oauthStartMatch) {
				const provider = oauthStartMatch[1];
				if (!socialProviders[provider]) throw new ApiError(503, `${provider} sign-in is not configured.`);
				enforceAuthRateLimit(request, response);
				const state = oauthClient.randomState();
				const nonce = oauthClient.randomNonce();
				const codeVerifier = oauthClient.randomPKCECodeVerifier();
				const codeChallenge = await oauthClient.calculatePKCECodeChallenge(codeVerifier);
				await oauthTransactions.set(state, { provider, nonce, codeVerifier, createdAt: Date.now() });
				let authorizationUrl;
				try {
					const redirectUri = new URL(`/api/auth/${provider}/callback`, authAppOrigin).toString();
					const configuration = await getGoogleOAuthConfiguration();
					authorizationUrl = oauthClient.buildAuthorizationUrl(configuration, {
						redirect_uri: redirectUri,
						response_type: 'code',
						response_mode: 'query',
						scope: 'openid email profile',
						state,
						nonce,
						code_challenge: codeChallenge,
						code_challenge_method: 'S256',
						prompt: 'select_account'
					});
				} catch (error) {
					await oauthTransactions.delete(state);
					console.error('Could not initialize OAuth sign-in:', { provider, code: error.code });
					redirectToStore(response, { authError: 'oauth_failed' });
					return;
				}
				const cookieParts = [
					`dd_oauth_${provider}=${state}`,
					'Path=/api/auth',
					'HttpOnly',
					'SameSite=Lax',
					'Max-Age=600'
				];
				if (cookieSecure) cookieParts.push('Secure');
				response.writeHead(302, {
					Location: authorizationUrl.toString(),
					'Set-Cookie': cookieParts.join('; '),
					'Cache-Control': 'no-store',
					'Referrer-Policy': 'no-referrer'
				});
				response.end();
				return;
			}
			const oauthCallbackMatch = url.pathname.match(/^\/api\/auth\/(google)\/callback$/);
			if (request.method === 'GET' && oauthCallbackMatch) {
				const provider = oauthCallbackMatch[1];
				const state = url.searchParams.get('state') ?? '';
				const cookieState = getCookie(request, `dd_oauth_${provider}`);
				const statesMatch = state.length === cookieState.length
					&& state.length > 0
					&& timingSafeEqual(Buffer.from(state), Buffer.from(cookieState));
				const transaction = statesMatch ? await oauthTransactions.take(state) : null;
				if (!statesMatch || !transaction || transaction.provider !== provider) {
					clearOAuthStateCookie(response, provider);
					redirectToStore(response, { authError: 'oauth_failed' });
					return;
				}
				if (url.searchParams.has('error')) {
					clearOAuthStateCookie(response, provider);
					redirectToStore(response, { authError: 'oauth_cancelled' });
					return;
				}
				try {
					const redirectUri = new URL(`/api/auth/${provider}/callback`, authAppOrigin).toString();
					const configuration = await getGoogleOAuthConfiguration();
					const tokens = await oauthClient.authorizationCodeGrant(
						configuration,
						new URL(request.url, authAppOrigin),
						{
							expectedState: state,
							expectedNonce: transaction.nonce,
							pkceCodeVerifier: transaction.codeVerifier,
							idTokenExpected: true
						},
						{ redirect_uri: redirectUri }
					);
					const claims = tokens.claims();
					const user = await findOrCreateOAuthUser(provider, claims);
					await issueSession(user, response);
					clearOAuthStateCookie(response, provider);
					redirectToStore(response, { auth: provider });
				} catch (error) {
					console.error('OAuth sign-in failed:', { provider, code: error.code, status: error.status });
					clearOAuthStateCookie(response, provider);
					redirectToStore(response, {
						authError: error instanceof ApiError && error.status === 409
							? 'email_conflict'
							: error instanceof ApiError && error.status === 403
								? 'unverified_email'
								: 'oauth_failed'
					});
				}
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/auth/me') {
				const { user } = await getAuthenticatedUser(request);
				sendJson(response, 200, { user: publicUser(user) });
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/auth/password-reset/request') {
				validateSameOrigin(request);
				enforceAuthRateLimit(request, response);
				if (!passwordResetEnabled) throw new ApiError(503, 'Password reset email is not configured. Please contact the shop.');
				const payload = await readJson(request);
				if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
					throw new ApiError(400, 'A valid email address is required.');
				}
				const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
				if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
					throw new ApiError(400, 'Enter a valid email address.');
				}

				const now = Date.now();
				const user = await mutateUsers(async (records) => ({
					value: records.find((record) => record.type === 'user' && record.email === email) ?? null
				}));
				if (user && (user.emailVerified === true || user.passwordHash)) {
					const token = randomBytes(32).toString('base64url');
					const tokenHash = createHash('sha256').update(token).digest('hex');
					const expiresAt = new Date(now + passwordResetLifetimeMilliseconds).toISOString();
					const resetRecord = {
						id: randomUUID(),
						type: 'password_reset',
						userId: user.id,
						tokenHash,
						createdAt: new Date(now).toISOString(),
						expiresAt
					};
					await mutateUsers(async (records) => {
						for (let index = records.length - 1; index >= 0; index -= 1) {
							const record = records[index];
							if (record.type === 'password_reset'
								&& (record.userId === user.id || record.expiresAt <= new Date(now).toISOString())) {
								records.splice(index, 1);
							}
						}
						records.push(resetRecord);
						return { changed: true };
					});
					const origin = allowedAppOrigin || new URL(request.headers.origin).origin;
					const resetUrl = new URL('/', origin);
					resetUrl.hash = new URLSearchParams({ resetToken: token }).toString();
					sendJson(response, 200, {
						message: 'If that email belongs to an account, you may receive a password reset link shortly.'
					});
					keepAlive(new Promise((resolveSend) => setImmediate(resolveSend)).then(async () => {
							try {
								if (deliverPasswordResetEmail) {
									await deliverPasswordResetEmail({
										to: user.email,
										resetUrl: resetUrl.toString(),
										expiresAt
									});
								} else {
									await smtpTransport.sendMail({
										from: smtpFrom,
										to: user.email,
										subject: 'Reset your Food 4 U password',
										text: `Use this link to reset your Food 4 U password. It expires in 15 minutes and can only be used once:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`
									});
								}
							} catch (error) {
								try {
									await mutateUsers(async (records) => {
										const index = records.findIndex((record) =>
											record.type === 'password_reset' && record.id === resetRecord.id);
										if (index < 0) return { value: null };
										records.splice(index, 1);
										return { changed: true };
									});
								} catch (error) {
									console.error('Could not revoke an undelivered password reset token:', error);
								}
								console.error('Could not deliver a password reset email:', {
									code: error.code,
									command: error.command,
									responseCode: error.responseCode
								});
							}
					}));
					return;
				}
				sendJson(response, 200, {
					message: 'If that email belongs to an account, you may receive a password reset link shortly.'
				});
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/auth/password-reset/complete') {
				validateSameOrigin(request);
				enforceAuthRateLimit(request, response);
				const payload = await readJson(request);
				if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
					throw new ApiError(400, 'A reset token and new password are required.');
				}
				const token = typeof payload.token === 'string' ? payload.token : '';
				const password = typeof payload.password === 'string' ? payload.password : '';
				if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
					throw new ApiError(400, 'This password reset link is invalid or has expired.');
				}
				if (password.length < minimumPasswordLength || password.length > 128
					|| Buffer.byteLength(password, 'utf8') > 512) {
					throw new ApiError(400, `Password must be between ${minimumPasswordLength} and 128 characters.`);
				}
				const tokenHash = createHash('sha256').update(token).digest('hex');
				const now = new Date().toISOString();
				const updated = await mutateUsers(async (records) => {
					const reset = records.find((record) =>
						record.type === 'password_reset'
						&& record.tokenHash === tokenHash
						&& record.expiresAt > now);
					if (!reset) return { value: false };
					const user = records.find((record) => record.type === 'user' && record.id === reset.userId);
					if (!user) return { value: false };
					const salt = randomBytes(16);
					user.passwordSalt = salt.toString('hex');
					user.passwordHash = (await scrypt(password, salt, 64)).toString('hex');
					for (let index = records.length - 1; index >= 0; index -= 1) {
						const record = records[index];
						if (record.type === 'session' && record.userId === user.id) records.splice(index, 1);
						if (record.type === 'password_reset' && record.userId === user.id) records.splice(index, 1);
					}
					return { changed: true, value: true };
				});
				if (!updated) throw new ApiError(400, 'This password reset link is invalid or has expired.');
				sendJson(response, 200, { message: 'Your password has been reset. Please sign in with your new password.' });
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/auth/signup') {
				validateSameOrigin(request);
				enforceAuthRateLimit(request, response);
				const payload = await readJson(request);
				if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
					throw new ApiError(400, 'Email and password are required.');
				}
				const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
				const password = typeof payload.password === 'string' ? payload.password : '';
				if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
					throw new ApiError(400, 'Enter a valid email address.');
				}
				if (password.length < minimumPasswordLength || password.length > 128
					|| Buffer.byteLength(password, 'utf8') > 512) {
					throw new ApiError(400, `Password must be between ${minimumPasswordLength} and 128 characters.`);
				}
				const salt = randomBytes(16);
				const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
				const created = await mutateUsers(async (records) => {
					if (records.some((record) => record.type === 'user' && record.email === email)) {
						return { value: false };
					}
					const userId = randomUUID();
					records.push({
						id: userId,
						type: 'user',
						email,
						passwordSalt: salt.toString('hex'),
						passwordHash,
						createdAt: new Date().toISOString()
					});
					return { changed: true, value: true };
				});
				if (!created) throw new ApiError(409, 'An account with this email already exists.');
				sendJson(response, 201, { message: 'Account created. You can sign in now.' });
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/auth/login') {
				validateSameOrigin(request);
				enforceAuthRateLimit(request, response);
				const payload = await readJson(request);
				if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
					throw new ApiError(400, 'Email and password are required.');
				}
				const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
				const password = typeof payload.password === 'string' ? payload.password : '';
				if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
					|| password.length < 1 || password.length > 128 || Buffer.byteLength(password, 'utf8') > 512) {
					throw new ApiError(401, 'Email or password is incorrect.');
				}
				const user = await mutateUsers(async (records) => ({
					value: records.find((record) => record.type === 'user' && record.email === email) ?? null
				}));
				const hasPassword = Boolean(user?.passwordSalt && user.passwordHash);
				const salt = hasPassword ? Buffer.from(user.passwordSalt, 'hex') : Buffer.alloc(16);
				const expectedHash = hasPassword ? Buffer.from(user.passwordHash, 'hex') : Buffer.alloc(64);
				const suppliedHash = Buffer.from(await scrypt(password, salt, 64));
				const passwordMatches = expectedHash.length === suppliedHash.length
					&& timingSafeEqual(expectedHash, suppliedHash);
				if (!user || !hasPassword || !passwordMatches) throw new ApiError(401, 'Email or password is incorrect.');
				const nativeClient = isNativeClient(request);
				const sessionToken = await issueSession(user, response, !nativeClient);
				sendJson(response, 200, {
					user: publicUser(user),
					...(nativeClient ? { sessionToken } : {})
				});
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
				validateSameOrigin(request);
				const { session } = await getAuthenticatedUser(request);
				await mutateUsers(async (records) => {
					const index = records.findIndex((record) => record.type === 'session' && record.id === session.id);
					if (index < 0) return { value: null };
					records.splice(index, 1);
					return { changed: true };
				});
				const clearCookie = [`${sessionCookieName}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
				if (cookieSecure) clearCookie.push('Secure');
				response.setHeader('Set-Cookie', clearCookie.join('; '));
				sendJson(response, 200, { message: 'You have signed out.' });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/account/data') {
				const { user } = await getAuthenticatedUser(request);
				sendJson(response, 200, await loadAccountData(user.id));
				return;
			}
			if (request.method === 'PUT' && url.pathname === '/api/account/data') {
				validateSameOrigin(request);
				const { user } = await getAuthenticatedUser(request);
				const payload = await readJson(request);
				if (payload?.userId !== user.id) throw new ApiError(403, 'Account data does not match the signed-in account.');
				const data = validateAccountData(payload);
				const updatedAt = new Date().toISOString();
				await saveAccountData(user.id, JSON.stringify(data.cart), JSON.stringify(data.favorites), updatedAt);
				sendJson(response, 200, { ...data, updatedAt });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/account/orders') {
				const { user } = await getAuthenticatedUser(request);
				const orders = await mutateOrders(async (records) => ({
					value: records
						.filter((order) => order.userId === user.id)
						.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
						.map((order) => customerView(order))
				}));
				sendJson(response, 200, { orders });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/account/orders/events') {
				const { user } = await getAuthenticatedUser(request);
				openEventStream(response, { userId: user.id });
				sendEvent(response, 'ready', { ok: true });
				return;
			}
			const trackingEventsMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/events$/);
			if (request.method === 'GET' && trackingEventsMatch) {
				const order = await findTrackableOrder(request, url, trackingEventsMatch[1]);
				openEventStream(response, { orderId: order.id });
				sendEvent(response, 'order', customerView(order));
				return;
			}
			const trackingMatch = url.pathname.match(/^\/api\/orders\/([^/]+)$/);
			if (request.method === 'GET' && trackingMatch) {
				const order = await findTrackableOrder(request, url, trackingMatch[1]);
				sendJson(response, 200, { order: customerView(order) });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/admin/orders') {
				await requireAdmin(request);
				const view = url.searchParams.get('view') ?? 'active';
				if (!['active', 'paid', 'unpaid', 'all'].includes(view)) {
					throw new ApiError(400, 'Choose a valid order view: active, paid, unpaid, or all.');
				}
				const orders = await mutateOrders(async (records) => ({
					value: records
						.filter((order) => {
							const paid = Boolean(order.fulfillment) || paidOrderStatuses.has(order.status);
							if (view === 'active') return paid && !finalFulfillmentStatuses.has(order.fulfillment);
							if (view === 'paid') return paid;
							if (view === 'unpaid') return order.status === 'created';
							return true;
						})
						.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
						.slice(0, 200)
						.map((order) => adminView(order))
				}));
				sendJson(response, 200, { orders });
				return;
			}
			const adminOrderMatch = url.pathname.match(/^\/api\/admin\/orders\/([^/]+)$/);
			if (request.method === 'PATCH' && adminOrderMatch) {
				validateSameOrigin(request);
				await requireAdmin(request);
				const payload = await readJson(request);
				const fulfillment = payload?.fulfillment;
				if (!fulfillmentStatuses.includes(fulfillment)) {
					throw new ApiError(400, `Fulfillment must be one of: ${fulfillmentStatuses.join(', ')}.`);
				}
				const result = await mutateOrders(async (orders) => {
					const order = orders.find((entry) => entry.id === adminOrderMatch[1]);
					if (!order) throw new ApiError(404, 'Order not found.');
					if (!order.fulfillment) throw new ApiError(409, 'Only paid orders can be updated.');
					if (order.fulfillment === fulfillment) return { value: { order, changed: false } };
					if (finalFulfillmentStatuses.has(order.fulfillment)) {
						throw new ApiError(409, `This order is already ${order.fulfillment} and cannot be changed.`);
					}
					order.fulfillment = fulfillment;
					if (fulfillment === 'delivered' && order.status === 'pay_on_delivery') {
						order.status = 'completed';
						order.completedAt = new Date().toISOString();
					}
					order.fulfillmentHistory = [
						...(Array.isArray(order.fulfillmentHistory) ? order.fulfillmentHistory : []),
						{ status: fulfillment, at: new Date().toISOString() }
					];
					return { changed: true, value: { order, changed: true } };
				});
				if (result.changed) {
					broadcastOrder(result.order);
					emailStatusChange(result.order);
				}
				sendJson(response, 200, { order: adminView(result.order) });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/admin/events') {
				await requireAdmin(request);
				openEventStream(response, { admin: true });
				sendEvent(response, 'ready', { ok: true });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/admin/menu') {
				await requireAdmin(request);
				sendJson(response, 200, { menu: await getMenu(), currency: paypalCurrency });
				return;
			}
			const adminMenuMatch = url.pathname.match(/^\/api\/admin\/menu\/([^/]+)$/);
			if (request.method === 'PATCH' && adminMenuMatch) {
				validateSameOrigin(request);
				await requireAdmin(request);
				const current = (await getMenu()).find((product) => product.id === adminMenuMatch[1]);
				if (!current) throw new ApiError(404, 'Dish not found.');
				const payload = await readJson(request);
				if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
					throw new ApiError(400, 'Send a price, an availability flag, or both.');
				}
				let priceCents = toCents(current.price);
				if ('price' in payload) {
					const price = payload.price;
					if (typeof price !== 'number' || !Number.isFinite(price) || price < 0.5 || price > maxMoneyAmount
						|| Math.abs(price * 100 - Math.round(price * 100)) > 1e-6) {
						throw new ApiError(400, `Price must be between 0.50 and ${maxMoneyAmount.toLocaleString('en')} with at most two decimals.`);
					}
					priceCents = toCents(price);
				}
				let available = current.available;
				if ('available' in payload) {
					if (typeof payload.available !== 'boolean') throw new ApiError(400, 'Availability must be true or false.');
					available = payload.available;
				}
				await saveMenuOverride(current.id, priceCents, available, new Date().toISOString());
				sendJson(response, 200, { product: (await getMenu()).find((product) => product.id === current.id) });
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/admin/promos') {
				await requireAdmin(request);
				sendJson(response, 200, { promos: (await listPromos()).map(adminPromoView), currency: paypalCurrency });
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/admin/promos') {
				validateSameOrigin(request);
				await requireAdmin(request);
				const promo = validatePromoInput(await readJson(request));
				const created = await createPromo([
					promo.code, promo.kind, promo.amount, promo.minSubtotalCents, promo.maxUses, promo.expiresAt, new Date().toISOString()
				]);
				if (created === 0) throw new ApiError(409, `The code ${promo.code} already exists.`);
				sendJson(response, 201, { promo: adminPromoView(await findPromo(promo.code)) });
				return;
			}
			const adminPromoMatch = url.pathname.match(/^\/api\/admin\/promos\/([^/]+)$/);
			if (adminPromoMatch && ['PATCH', 'DELETE'].includes(request.method)) {
				validateSameOrigin(request);
				await requireAdmin(request);
				let code;
				try { code = normalizePromoCode(decodeURIComponent(adminPromoMatch[1])); } catch { code = ''; }
				if (!(await findPromo(code))) throw new ApiError(404, 'Promo code not found.');
				if (request.method === 'DELETE') {
					await deletePromo(code);
					sendJson(response, 200, { deleted: code });
					return;
				}
				const payload = await readJson(request);
				if (typeof payload?.active !== 'boolean') throw new ApiError(400, 'Send active: true or false.');
				await setPromoActive(Boolean(payload.active), code);
				sendJson(response, 200, { promo: adminPromoView(await findPromo(code)) });
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/orders') {
				if (!payOnDeliveryEnabled) throw new ApiError(503, 'Pay on delivery is not available on this server.');
				validateSameOrigin(request);
				enforceRateLimit(orderRateLimits, request, response, 5, 'Too many orders from this connection. Please wait a few minutes and try again.');
				const payload = await readJson(request);
				const validated = await validateOrder(payload, await getMenu(), pricing, findPromo);
				const delivery = validateDeliveryDetails(payload.customer);
				if (validated.promoCode && (await claimPromoUse(validated.promoCode)) === 0) {
					throw new PromoError('That promo code has just been used up.');
				}
				const user = hasSessionCredentials(request) ? (await getAuthenticatedUser(request)).user : null;
				const trackingToken = randomBytes(32).toString('base64url');
				const now = new Date().toISOString();
				const order = {
					id: randomUUID(),
					createdAt: now,
					status: 'pay_on_delivery',
					paymentMethod: 'cash',
					userId: user?.id ?? null,
					currency: paypalCurrency,
					trackingTokenHash: hashToken(trackingToken),
					fulfillment: 'received',
					fulfillmentHistory: [{ status: 'received', at: now }],
					...validated,
					customer: { ...validated.customer, ...delivery }
				};
				await mutateOrders(async (orders) => {
					orders.push(order);
					return { changed: true };
				});
				broadcastOrder(order);
				emailNewOrder(order, request, trackingToken);
				sendJson(response, 201, { orderId: order.id, trackingToken, order: customerView(order) });
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/checkout/quote') {
				const payload = await readJson(request);
				const promoCode = normalizePromoCode(payload?.promoCode);
				let quote;
				let promoError = '';
				try {
					const promo = promoCode ? await findPromo(promoCode) : null;
					if (promoCode && !promo) throw new PromoError('That promo code isn’t valid.');
					quote = priceItems(payload?.items, await getMenu(), pricing, promo);
				} catch (error) {
					if (!(error instanceof PromoError)) throw error;
					promoError = error.message;
					quote = priceItems(payload?.items, await getMenu(), pricing);
				}
				const appliedPromo = quote.promoCode ? await findPromo(quote.promoCode) : null;
				sendJson(response, 200, {
					currency: paypalCurrency,
					subtotal: quote.subtotal,
					discount: quote.discount,
					promo: appliedPromo ? { code: appliedPromo.code, description: describePromo(appliedPromo, paypalCurrency) } : null,
					...(promoError ? { promoError } : {}),
					deliveryFee: quote.deliveryFee,
					tax: quote.tax,
					total: quote.total,
					taxRate: pricing.taxRate,
					freeDeliveryThreshold: publicPricing.freeDeliveryThreshold
				});
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/products') {
				const category = url.searchParams.get('category');
				const search = url.searchParams.get('search')?.trim().toLowerCase();
				if (category && category !== 'all' && !menuCategories.includes(category)) {
					throw new ApiError(400, 'Choose a valid menu category or all.');
				}
				const result = (await getMenu()).filter((product) => {
					const matchesCategory = !category || category === 'all' || product.category === category;
					const matchesSearch = !search || `${product.name} ${product.detail}`.toLowerCase().includes(search);
					return product.available && matchesCategory && matchesSearch;
				}).map(publicProduct);
				sendJson(response, 200, result);
				return;
			}
			if (request.method === 'GET' && url.pathname === '/api/paypal/config') {
				sendJson(response, 200, {
					enabled: paypalEnabled,
					clientId: paypalEnabled ? paypalClientId : null,
					currency: paypalCurrency,
					environment: paypalEnvironment
				});
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/paypal/orders') {
				if (!paypalEnabled) throw new ApiError(503, 'PayPal checkout is not configured.');
				const validated = await validateOrder(await readJson(request), await getMenu(), pricing, findPromo);
				if (validated.total < 0.01) {
					throw new ApiError(400, 'PayPal can’t take a free order. Choose pay on delivery instead.');
				}
				const user = hasSessionCredentials(request)
					? (await getAuthenticatedUser(request)).user
					: null;
				const trackingToken = randomBytes(32).toString('base64url');
				const order = {
					id: randomUUID(),
					createdAt: new Date().toISOString(),
					status: 'created',
					userId: user?.id ?? null,
					paypalOrderId: '',
					paypalCaptureId: '',
					currency: paypalCurrency,
					trackingTokenHash: hashToken(trackingToken),
					...validated
				};
				const money = (value) => ({ currency_code: order.currency, value: value.toFixed(2) });
				const paypalOrder = await paypalRequest('/v2/checkout/orders', {
					method: 'POST',
					requestId: order.id,
					body: {
						intent: 'CAPTURE',
						purchase_units: [{
							reference_id: order.id,
							custom_id: order.id,
							items: order.items.map((item) => ({
								name: itemLabel(item).slice(0, 127),
								sku: [item.productId, item.size, ...item.extras.map((extra) => extra.id)].join('-').slice(0, 127),
								quantity: String(item.quantity),
								unit_amount: money(item.unitPrice),
								...(order.tax > 0 ? { tax: money(item.unitTax) } : {}),
								category: 'PHYSICAL_GOODS'
							})),
							amount: {
								currency_code: order.currency,
								value: order.total.toFixed(2),
								breakdown: {
									item_total: money(order.subtotal),
									...(order.deliveryFee > 0 ? { shipping: money(order.deliveryFee) } : {}),
									...(order.tax > 0 ? { tax_total: money(order.tax) } : {}),
									...(order.discount > 0 ? { discount: money(order.discount) } : {})
								}
							}
						}],
						application_context: {
							brand_name: 'Food 4 U',
							return_url: 'food4u://checkout-return?result=success',
							cancel_url: 'food4u://checkout-return?result=cancelled',
							shipping_preference: 'GET_FROM_FILE',
							user_action: 'PAY_NOW'
						}
					}
				});
				if (typeof paypalOrder.id !== 'string' || paypalOrder.status !== 'CREATED') {
					console.error('PayPal returned an invalid create-order response.');
					throw new ApiError(502, 'PayPal could not create a checkout session.');
				}
				const approvalUrl = paypalOrder.links?.find((link) => link.rel === 'approve')?.href;
				if (typeof approvalUrl !== 'string' || !approvalUrl.startsWith('https://')) {
					console.error('PayPal did not return a valid approval URL.');
					throw new ApiError(502, 'PayPal could not create a checkout session.');
				}
				order.paypalOrderId = paypalOrder.id;
				await mutateOrders(async (orders) => {
					orders.push(order);
					return { changed: true };
				});
				sendJson(response, 201, { id: paypalOrder.id, approvalUrl, orderId: order.id, trackingToken });
				return;
			}
			const captureMatch = url.pathname.match(/^\/api\/paypal\/orders\/([^/]+)\/capture$/);
			if (request.method === 'POST' && captureMatch) {
				if (!paypalEnabled) throw new ApiError(503, 'PayPal checkout is not configured.');
				const paypalOrderId = captureMatch[1];
				const order = await mutateOrders(async (orders) => ({
					value: orders.find((entry) => entry.paypalOrderId === paypalOrderId)
				}));
				if (!order) throw new ApiError(404, 'Order not found.');
				if (order.status === 'completed') {
					sendJson(response, 200, {
						status: order.status,
						orderId: order.id,
						shippingAddressReceived: Boolean(order.customer.address)
					});
					return;
				}
				if (order.status !== 'created') throw new ApiError(409, 'This order cannot be captured.');
				const { orderDetails, purchaseUnit, capture } = await capturePayPalOrder(order);
				const shippingAddress = formatAddress(purchaseUnit.shipping?.address);
				const customerName = purchaseUnit.shipping?.name?.full_name || order.customer.name;
				const customerEmail = orderDetails.payer?.email_address || order.customer.email;
				let becamePaid = false;
				const updatedOrder = await mutateOrders(async (orders) => {
					const current = orders.find((entry) => entry.id === order.id);
					if (!current) throw new ApiError(404, 'Order not found.');
					if (current.status === 'created') {
						markOrderPaid(current, capture.id);
						current.paymentMethod = 'paypal';
						becamePaid = true;
						current.customer.name = customerName;
						current.customer.email = customerEmail;
						current.customer.address = shippingAddress;
						return { changed: true, value: current };
					}
					return { value: current };
				});
				broadcastOrder(updatedOrder);
				if (becamePaid && updatedOrder.promoCode) await countPromoUse(updatedOrder.promoCode);
				if (becamePaid) emailNewOrder(updatedOrder, request, '');
				sendJson(response, 200, {
					status: updatedOrder.status,
					orderId: updatedOrder.id,
					shippingAddressReceived: Boolean(updatedOrder.customer.address)
				});
				return;
			}
			if (request.method === 'POST' && url.pathname === '/api/paypal/webhook') {
				if (!paypalEnabled) throw new ApiError(503, 'PayPal is not configured on the server.');
				const event = await readJson(request);
				await verifyWebhook(request.headers, event);
				const resource = event.resource;
				const paypalOrderId = resource?.supplementary_data?.related_ids?.order_id;
				const captureId = resource?.id;
				if (typeof paypalOrderId === 'string' && typeof captureId === 'string') {
					let webhookChanged = false;
					let webhookBecamePaid = false;
					const updatedOrder = await mutateOrders(async (orders) => {
						const order = orders.find((entry) =>
							entry.paypalOrderId === paypalOrderId || entry.paypalCaptureId === captureId);
						if (!order) return { value: null };
						if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED'
							&& ['created', 'completed'].includes(order.status)
							&& resource.amount?.value === order.total.toFixed(2)
							&& resource.amount?.currency_code === order.currency) {
							webhookBecamePaid = order.status === 'created';
							webhookChanged = markOrderPaid(order, captureId);
							return { changed: webhookChanged, value: order };
						}
						if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED'
							&& order.paypalCaptureId === captureId
							&& ['completed', 'partially_refunded'].includes(order.status)) {
							const refundEventId = typeof event.id === 'string' ? event.id : '';
							const refundAmount = Number(resource.amount?.value);
							if (!refundEventId || !Number.isFinite(refundAmount) || refundAmount <= 0
								|| resource.amount?.currency_code !== order.currency) {
								return { value: order };
							}
							order.refunds ??= [];
							if (order.refunds.some((refund) => refund.eventId === refundEventId)) {
								return { value: order };
							}
							order.refunds.push({
								eventId: refundEventId,
								amount: refundAmount,
								createdAt: new Date().toISOString()
							});
							const refundedCents = order.refunds.reduce((sum, refund) => sum + Math.round(refund.amount * 100), 0);
							order.status = refundedCents >= Math.round(order.total * 100) ? 'refunded' : 'partially_refunded';
							webhookChanged = true;
							return { changed: true, value: order };
						}
						if (event.event_type === 'PAYMENT.CAPTURE.REVERSED'
							&& order.paypalCaptureId === captureId
							&& ['completed', 'partially_refunded'].includes(order.status)) {
							order.status = 'reversed';
							order.reversedAt = new Date().toISOString();
							webhookChanged = true;
							return { changed: true, value: order };
						}
						return { value: order };
					});
					if (!updatedOrder && event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
						console.error(`Verified PayPal webhook refers to an unknown order ${paypalOrderId}.`);
					}
					if (updatedOrder && webhookChanged) broadcastOrder(updatedOrder);
					if (updatedOrder && webhookBecamePaid && updatedOrder.promoCode) await countPromoUse(updatedOrder.promoCode);
					if (updatedOrder && webhookBecamePaid) emailNewOrder(updatedOrder, null, '');
				}
				sendJson(response, 200, { received: true });
				return;
			}
			const staticPath = url.pathname === '/admin' || url.pathname === '/admin/' ? '/admin.html' : url.pathname;
			if (!url.pathname.startsWith('/api') && await serveStaticFile(request, response, staticDirectory, staticPath)) return;
			sendJson(response, 404, { error: 'Route not found.' });
		} catch (error) {
			if (error instanceof ApiError) {
				sendJson(response, error.status, { error: error.message });
				return;
			}
			console.error('API request failed:', error);
			if (!response.headersSent) sendJson(response, 500, { error: 'The server could not complete the request.' });
			else response.destroy(error);
		}
	});
	const closeServer = server.close.bind(server);
	server.close = (callback) => {
		for (const stream of eventStreams) stream.response.end();
		return closeServer(callback);
	};
	server.on('close', () => {
		if (storePromise && !sharedStore) void storePromise.then((store) => store.close()).catch(() => {});
	});
	server.store = getStore;
	return server;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
	const port = Number(process.env.PORT ?? 3001);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error('PORT must be an integer between 1 and 65535.');
	}
	const server = createServer();
	server.listen(port, process.env.HOST ?? '127.0.0.1', () => {
		console.log(`Food 4 U API listening on http://127.0.0.1:${port}`);
	});
}
