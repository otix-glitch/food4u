import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServer } from './server.js';

const credentials = {
	PAYPAL_CLIENT_ID: 'test-client-id',
	PAYPAL_CLIENT_SECRET: 'test-client-secret',
	PAYPAL_ENV: 'sandbox',
	PAYPAL_CURRENCY: 'USD',
	PAYPAL_WEBHOOK_ID: 'test-webhook-id'
};
async function withApi(t, run, options = {}) {
	const directory = await mkdtemp(join(tmpdir(), 'food4u-api-'));
	const server = createServer({
		ordersFile: join(directory, 'orders.json'),
		authFile: join(directory, 'auth.json'),
		databaseFile: join(directory, 'accounts.sqlite'),
		...options
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
	t.after(async () => {
		await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
		await rm(directory, { recursive: true, force: true });
	});
	const address = server.address();
	await run(`http://127.0.0.1:${address.port}`, directory);
}

function jsonResponse(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

test('serves static storefront files and disables accounts in preview mode', async (t) => {
	const directory = await mkdtemp(join(tmpdir(), 'food4u-preview-'));
	const staticDirectory = join(directory, 'static');
	await mkdir(staticDirectory, { recursive: true });
	await writeFile(join(staticDirectory, 'index.html'), '<!doctype html><title>Preview</title>');
	const server = createServer({
		ordersFile: join(directory, 'orders.json'),
		authFile: join(directory, 'auth.json'),
		databaseFile: join(directory, 'accounts.sqlite'),
		staticDirectory,
		env: {
			APP_MODE: 'preview',
			PAYPAL_CLIENT_ID: 'preview-client-id',
			PAYPAL_CLIENT_SECRET: 'preview-client-secret'
		}
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
	t.after(async () => {
		await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
		await rm(directory, { recursive: true, force: true });
	});
	const baseUrl = `http://127.0.0.1:${server.address().port}`;
	const browserOrigin = 'http://localhost:8081';
	const preflight = await fetch(`${baseUrl}/api/products`, {
		method: 'OPTIONS',
		headers: {
			Origin: browserOrigin,
			'Access-Control-Request-Method': 'GET',
			'Access-Control-Request-Headers': 'x-food4u-client'
		}
	});
	assert.equal(preflight.status, 204);
	assert.equal(preflight.headers.get('access-control-allow-origin'), browserOrigin);
	assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET');
	assert.equal(preflight.headers.get('access-control-allow-headers'), 'x-food4u-client');
	const browserProducts = await fetch(`${baseUrl}/api/products`, {
		headers: { Origin: browserOrigin, 'x-food4u-client': 'food4u-mobile' }
	});
	assert.equal(browserProducts.status, 200);
	assert.equal(browserProducts.headers.get('access-control-allow-origin'), browserOrigin);
	const blockedPreflight = await fetch(`${baseUrl}/api/products`, {
		method: 'OPTIONS',
		headers: {
			Origin: 'https://untrusted.example',
			'Access-Control-Request-Method': 'GET',
			'Access-Control-Request-Headers': 'x-food4u-client'
		}
	});
	assert.equal(blockedPreflight.status, 404);
	assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);
	const page = await fetch(baseUrl);
	assert.equal(page.status, 200);
	assert.match(await page.text(), /<title>Preview<\/title>/);
	assert.deepEqual(await (await fetch(`${baseUrl}/api/config`)).json(), {
		accountsEnabled: false,
		passwordResetEnabled: false,
		socialProviders: { google: false },
		pricing: { currency: 'NGN', deliveryFee: 0, freeDeliveryThreshold: 0, taxRate: 0 },
		payOnDelivery: false,
		deliveryEtaMinutes: 35,
		orderEmails: false,
		whatsappNumber: null
	});
	const cashOrder = await fetch(`${baseUrl}/api/orders`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
		body: '{}'
	});
	assert.equal(cashOrder.status, 503);
	assert.equal((await (await fetch(`${baseUrl}/api/paypal/config`)).json()).enabled, false);
	assert.equal((await fetch(`${baseUrl}/api/account/orders`)).status, 503);
	assert.equal((await fetch(`${baseUrl}/api/admin/orders`)).status, 503);
	const signup = await fetch(`${baseUrl}/api/auth/signup`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ email: 'preview@example.com', password: 'StrongPassword!123' })
	});
	assert.equal(signup.status, 503);
});

function makePayPalFetch() {
	const requests = [];
	const fetchImpl = async (url, options) => {
		requests.push({ url, ...options });
		if (url.endsWith('/v1/oauth2/token')) {
			return jsonResponse({ access_token: 'test-access-token', expires_in: 3600 });
		}
		if (url.endsWith('/v2/checkout/orders') && options.method === 'POST') {
			return jsonResponse({
				id: 'PAYPAL-ORDER-1',
				status: 'CREATED',
				links: [{ rel: 'approve', href: 'https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-1' }]
			});
		}
		if (url.endsWith('/v2/checkout/orders/PAYPAL-ORDER-1/capture')) {
			const request = requests.find((entry) => entry.url.endsWith('/v2/checkout/orders') && entry.method === 'POST');
			const amount = JSON.parse(request.body).purchase_units[0].amount;
			return jsonResponse({
				id: 'PAYPAL-ORDER-1',
				status: 'COMPLETED',
				payer: { email_address: 'payer@example.com' },
				purchase_units: [{
					amount,
					shipping: {
						name: { full_name: 'Test Customer' },
						address: {
							address_line_1: '1 Example Street',
							admin_area_2: 'Lagos',
							country_code: 'NG'
						}
					},
					payments: {
						captures: [{
							id: 'PAYPAL-CAPTURE-1',
							status: 'COMPLETED',
							amount
						}]
					}
				}]
			});
		}
		if (url.endsWith('/v1/notifications/verify-webhook-signature')) {
			return jsonResponse({ verification_status: 'SUCCESS' });
		}
		throw new Error(`Unexpected mocked PayPal request: ${options.method} ${url}`);
	};
	return { fetchImpl, requests };
}

async function createPayPalOrder(baseUrl, items = [{ id: 'food-1', size: 'M', quantity: 2, unitPrice: 0.01 }]) {
	return fetch(`${baseUrl}/api/paypal/orders`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			customer: { name: 'Test Customer', email: 'customer@example.com' },
			items
		})
	});
}

test('serves the complete catalog and supports category and search filters', async (t) => {
	await withApi(t, async (baseUrl) => {
		const response = await fetch(`${baseUrl}/api/products`);
		const catalog = await response.json();
		assert.equal(response.status, 200);
		assert.equal(catalog.length, 23);
		assert.ok(catalog.every((product) => product.imageCredit?.author && /^https:\/\//.test(product.imageCredit.source)), 'every photo should be credited');
		const imagePaths = [...new Set(catalog.map((product) => product.image))];
		assert.equal(imagePaths.length, catalog.length, 'every product should have its own photo');
		for (const imagePath of imagePaths) {
			const imageResponse = await fetch(new URL(imagePath, baseUrl));
			assert.equal(imageResponse.status, 200, `${imagePath} should be available locally`);
			assert.match(imageResponse.headers.get('Content-Type'), /^image\//);
			assert.ok((await imageResponse.arrayBuffer()).byteLength > 1_000, `${imagePath} should contain photo data`);
		}
		assert.ok(catalog.every((product) => product.imageAlt.length > 10));

		const categoryResponse = await fetch(`${baseUrl}/api/products?category=rice`);
		const riceDishes = await categoryResponse.json();
		assert.equal(riceDishes.length, 4);
		assert.ok(riceDishes.every((product) => product.category === 'rice'));

		const searchResponse = await fetch(`${baseUrl}/api/products?search=party%20jollof`);
		const matches = await searchResponse.json();
		assert.ok(matches.some((product) => product.name === 'Party Jollof Rice & Chicken'));
	}, { staticDirectory: join(process.cwd(), 'public') });
});

test('keeps PayPal checkout disabled until server credentials are configured', async (t) => {
	await withApi(t, async (baseUrl) => {
		const configResponse = await fetch(`${baseUrl}/api/paypal/config`);
		const config = await configResponse.json();
		assert.equal(config.enabled, false);
		assert.equal(config.clientId, null);

		const orderResponse = await createPayPalOrder(baseUrl);
		assert.equal(orderResponse.status, 503);
		assert.match((await orderResponse.json()).error, /not configured/i);
	});
});

test('exposes Google sign-in only when its credentials are configured', async (t) => {
	await withApi(t, async (baseUrl, directory) => {
		const config = await (await fetch(`${baseUrl}/api/config`)).json();
		assert.deepEqual(config.socialProviders, { google: true });

		const authorization = await fetch(`${baseUrl}/api/auth/google/start`, { redirect: 'manual' });
		assert.equal(authorization.status, 302);
		const authorizationUrl = new URL(authorization.headers.get('location'));
		assert.equal(authorizationUrl.host, 'accounts.google.com');
		assert.equal(authorizationUrl.searchParams.get('client_id'), 'google-client-id');
		assert.equal(authorizationUrl.searchParams.get('redirect_uri'), 'http://localhost:5173/api/auth/google/callback');
		assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
		assert.equal(authorizationUrl.searchParams.get('scope'), 'openid email profile');

		const unavailableGitHubStart = await fetch(`${baseUrl}/api/auth/github/start`);
		assert.equal(unavailableGitHubStart.status, 404);
		const unavailableGitHubCallback = await fetch(`${baseUrl}/api/auth/github/callback`);
		assert.equal(unavailableGitHubCallback.status, 404);

		const disabledApi = createServer({
			ordersFile: join(directory, 'disabled-orders.json'),
			authFile: join(directory, 'disabled-auth.json'),
			databaseFile: join(directory, 'disabled-accounts.sqlite'),
			env: {}
		});
		await new Promise((resolve, reject) => {
			disabledApi.once('error', reject);
			disabledApi.listen(0, '127.0.0.1', resolve);
		});
		try {
			const disabledBaseUrl = `http://127.0.0.1:${disabledApi.address().port}`;
			const disabledConfig = await (await fetch(`${disabledBaseUrl}/api/config`)).json();
			assert.deepEqual(disabledConfig.socialProviders, { google: false });
			const unavailable = await fetch(`${disabledBaseUrl}/api/auth/google/start`);
			assert.equal(unavailable.status, 503);
			assert.match((await unavailable.json()).error, /google sign-in is not configured/i);
		} finally {
			await new Promise((resolve, reject) => disabledApi.close((error) => error ? reject(error) : resolve()));
		}
	}, {
		env: {
			APP_ORIGIN: 'http://localhost:5173',
			GOOGLE_CLIENT_ID: 'google-client-id',
			GOOGLE_CLIENT_SECRET: 'google-client-secret',
			GITHUB_CLIENT_ID: 'ignored-legacy-config'
		},
		oauthClient: {
			discovery: async (issuer, clientId) => ({ issuer, clientId }),
			ClientSecretPost: () => ({}),
			randomState: () => 'test-state',
			randomNonce: () => 'test-nonce',
			randomPKCECodeVerifier: () => 'test-verifier',
			calculatePKCECodeChallenge: async () => 'test-challenge',
			buildAuthorizationUrl: (configuration, parameters) => {
				const authorizationUrl = new URL('/o/oauth2/v2/auth', configuration.issuer);
				authorizationUrl.searchParams.set('client_id', configuration.clientId);
				for (const [key, value] of Object.entries(parameters)) {
					authorizationUrl.searchParams.set(key, value);
				}
				return authorizationUrl;
			}
		}
	});
});

test('requires configured email delivery before requesting a password reset', async (t) => {
	await withApi(t, async (baseUrl) => {
		const config = await (await fetch(`${baseUrl}/api/config`)).json();
		assert.equal(config.passwordResetEnabled, false);
		const response = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
			body: JSON.stringify({ email: 'customer@example.com' })
		});
		assert.equal(response.status, 503);
		assert.match((await response.json()).error, /email is not configured/i);
	}, { env: {} });
});

test('creates accounts with scrypt hashes and manages secure cookie sessions', async (t) => {
	const password = 'StrongPassword!123';
	await withApi(t, async (baseUrl, directory) => {
		const signup = await fetch(`${baseUrl}/api/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'https://shop.example.com' },
			body: JSON.stringify({ email: ' Customer@Example.com ', password })
		});
		assert.equal(signup.status, 201);
		assert.match((await signup.json()).message, /created/i);

		const login = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'https://shop.example.com' },
			body: JSON.stringify({ email: 'customer@example.com', password })
		});
		assert.equal(login.status, 200);
		const loginBody = await login.json();
		const { user } = loginBody;
		assert.equal(user.email, 'customer@example.com');
		assert.equal('passwordHash' in user, false);
		assert.equal('sessionToken' in loginBody, false);
		const cookie = login.headers.get('set-cookie');
		assert.match(cookie, /^dd_session=[^;]+/);
		assert.match(cookie, /HttpOnly/);
		assert.match(cookie, /SameSite=Strict/);
		assert.match(cookie, /Max-Age=604800/);
		assert.match(cookie, /Secure/);
		const sessionCookie = cookie.split(';', 1)[0];

		const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: sessionCookie } });
		assert.equal(me.status, 200);
		assert.equal((await me.json()).user.id, user.id);

		const restartedServer = createServer({
			ordersFile: join(directory, 'restarted-orders.json'),
			authFile: join(directory, 'auth.json'),
			databaseFile: join(directory, 'accounts.sqlite'),
			env: {}
		});
		await new Promise((resolve, reject) => {
			restartedServer.once('error', reject);
			restartedServer.listen(0, '127.0.0.1', resolve);
		});
		try {
			const address = restartedServer.address();
			const resumed = await fetch(`http://127.0.0.1:${address.port}/api/auth/me`, {
				headers: { Cookie: sessionCookie }
			});
			assert.equal(resumed.status, 200);
			assert.equal((await resumed.json()).user.id, user.id);
		} finally {
			await new Promise((resolve, reject) => restartedServer.close((error) => error ? reject(error) : resolve()));
		}

		const stored = await readFile(join(directory, 'auth.json'), 'utf8');
		assert.equal(stored.includes(password), false);
		const records = JSON.parse(stored);
		const savedUser = records.find((record) => record.type === 'user');
		const savedSession = records.find((record) => record.type === 'session');
		assert.match(savedUser.passwordHash, /^[0-9a-f]{128}$/);
		assert.notEqual(savedUser.passwordSalt, '');
		assert.equal('tokenHash' in savedSession, true);
		assert.equal(stored.includes(sessionCookie.split('=')[1]), false);

		const logout = await fetch(`${baseUrl}/api/auth/logout`, {
			method: 'POST',
			headers: { Origin: 'https://shop.example.com', Cookie: sessionCookie }
		});
		assert.equal(logout.status, 200);
		assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
		const afterLogout = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: sessionCookie } });
		assert.equal(afterLogout.status, 401);
	}, { env: { NODE_ENV: 'production', APP_ORIGIN: 'https://shop.example.com' } });
});

test('rejects duplicate accounts and weak passwords, and does not reveal login account existence', async (t) => {
	await withApi(t, async (baseUrl) => {
		const signup = (email, password) => fetch(`${baseUrl}/api/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
			body: JSON.stringify({ email, password })
		});
		assert.equal((await signup('customer@example.com', 'StrongPassword!123')).status, 201);
		assert.equal((await signup('customer@example.com', 'OtherStrongPass!2')).status, 409);
		assert.equal((await signup('new@example.com', 'short')).status, 400);

		const login = (email) => fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
			body: JSON.stringify({ email, password: 'WrongPassword!123' })
		});
		const known = await login('customer@example.com');
		const unknown = await login('unknown@example.com');
		assert.equal(known.status, 401);
		assert.equal(unknown.status, 401);
		assert.deepEqual(await known.json(), await unknown.json());
	}, { env: {} });
});

test('rejects password sign-in for accounts without a local password', async (t) => {
	await withApi(t, async (baseUrl, directory) => {
		await writeFile(join(directory, 'auth.json'), JSON.stringify([{
			id: 'google-user',
			type: 'user',
			email: 'google@example.com',
			emailVerified: true,
			providerIdentities: [{ provider: 'google', subject: 'google-subject' }],
			createdAt: new Date().toISOString()
		}]));
		const response = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
			body: JSON.stringify({ email: 'google@example.com', password: 'StrongPassword!123' })
		});
		assert.equal(response.status, 401);
		assert.match((await response.json()).error, /email or password is incorrect/i);
	}, { env: {} });
});

test('resets passwords using single-use tokens and revokes existing sessions', async (t) => {
	const emails = [];
	let resolveDelivery;
	const deliveryCompleted = new Promise((resolve) => { resolveDelivery = resolve; });
	const password = 'StrongPassword!123';
	const nextPassword = 'AnotherStrongPass!456';
	await withApi(t, async (baseUrl, directory) => {
		const origin = 'http://localhost:5173';
		const signup = await fetch(`${baseUrl}/api/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email: 'reset@example.com', password })
		});
		assert.equal(signup.status, 201);
		const login = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email: 'reset@example.com', password })
		});
		assert.equal(login.status, 200);
		const sessionCookie = login.headers.get('set-cookie').split(';', 1)[0];

		const requestReset = (email) => fetch(`${baseUrl}/api/auth/password-reset/request`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email })
		});
		const unknown = await requestReset('unknown@example.com');
		const known = await requestReset('RESET@example.com');
		await deliveryCompleted;
		assert.equal(unknown.status, 200);
		assert.equal(known.status, 200);
		assert.deepEqual(await unknown.json(), await known.json());
		assert.equal(emails.length, 1);
		assert.equal(emails[0].to, 'reset@example.com');
		const resetUrl = new URL(emails[0].resetUrl);
		assert.equal(resetUrl.search, '');
		const token = new URLSearchParams(resetUrl.hash.slice(1)).get('resetToken');
		assert.match(token, /^[A-Za-z0-9_-]{43}$/);
		const stored = await readFile(join(directory, 'auth.json'), 'utf8');
		assert.equal(stored.includes(token), false);

		const completeReset = (resetToken, newPassword) => fetch(`${baseUrl}/api/auth/password-reset/complete`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ token: resetToken, password: newPassword })
		});
		const reset = await completeReset(token, nextPassword);
		assert.equal(reset.status, 200);
		assert.match((await reset.json()).message, /reset/i);
		assert.equal((await completeReset(token, nextPassword)).status, 400);
		assert.equal((await fetch(`${baseUrl}/api/auth/me`, {
			headers: { Cookie: sessionCookie }
		})).status, 401);

		const oldPasswordLogin = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email: 'reset@example.com', password })
		});
		assert.equal(oldPasswordLogin.status, 401);
		const newPasswordLogin = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email: 'reset@example.com', password: nextPassword })
		});
		assert.equal(newPasswordLogin.status, 200);
	}, {
		env: {},
		deliverPasswordResetEmail: async (message) => {
			emails.push(message);
			resolveDelivery();
		}
	});
});

test('rejects expired password reset links', async (t) => {
	let deliveredEmail;
	let resolveDelivery;
	const deliveryCompleted = new Promise((resolve) => { resolveDelivery = resolve; });
	const password = 'StrongPassword!123';
	await withApi(t, async (baseUrl, directory) => {
		const origin = 'http://localhost:5173';
		const signup = await fetch(`${baseUrl}/api/auth/signup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email: 'expired@example.com', password })
		});
		assert.equal(signup.status, 201);
		const request = await fetch(`${baseUrl}/api/auth/password-reset/request`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ email: 'expired@example.com' })
		});
		assert.equal(request.status, 200);
		await deliveryCompleted;
		const token = new URLSearchParams(new URL(deliveredEmail.resetUrl).hash.slice(1)).get('resetToken');
		const records = JSON.parse(await readFile(join(directory, 'auth.json'), 'utf8'));
		records.find((record) => record.type === 'password_reset').expiresAt = '2000-01-01T00:00:00.000Z';
		await writeFile(join(directory, 'auth.json'), JSON.stringify(records));

		const reset = await fetch(`${baseUrl}/api/auth/password-reset/complete`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: JSON.stringify({ token, password: 'AnotherStrongPass!456' })
		});
		assert.equal(reset.status, 400);
		assert.match((await reset.json()).error, /invalid or has expired/i);
	}, {
		env: {},
		deliverPasswordResetEmail: async (message) => {
			deliveredEmail = message;
			resolveDelivery();
		}
	});
});

test('requires a trusted origin for account mutations and rate-limits login attempts', async (t) => {
	await withApi(t, async (baseUrl) => {
		const request = (origin) => fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
			body: JSON.stringify({ email: 'person@example.com', password: 'WrongPassword!123' })
		});
		assert.equal((await request('https://attacker.example')).status, 403);
		assert.equal((await request('null')).status, 403);
		assert.equal((await request(undefined)).status, 403);
		const spoofedNativeClient = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Origin: 'https://attacker.example',
				'x-food4u-client': 'food4u-mobile'
			},
			body: JSON.stringify({ email: 'person@example.com', password: 'WrongPassword!123' })
		});
		assert.equal(spoofedNativeClient.status, 403);
		for (let attempt = 0; attempt < 10; attempt += 1) {
			assert.equal((await request('http://localhost:5173')).status, 401);
		}
		const limited = await request('http://localhost:5173');
		assert.equal(limited.status, 429);
		assert.ok(Number(limited.headers.get('retry-after')) > 0);
	}, { env: {} });
});

test('persists account data in SQLite and isolates it between accounts', async (t) => {
	await withApi(t, async (baseUrl) => {
		const origin = 'http://localhost:5173';
		const password = 'StrongPassword!123';
		const createAccount = async (email) => {
			const response = await fetch(`${baseUrl}/api/auth/signup`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: origin },
				body: JSON.stringify({ email, password })
			});
			assert.equal(response.status, 201);
		};
		const signIn = async (email) => {
			const response = await fetch(`${baseUrl}/api/auth/login`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: origin },
				body: JSON.stringify({ email, password })
			});
			assert.equal(response.status, 200);
			return {
				user: (await response.json()).user,
				cookie: response.headers.get('set-cookie').split(';', 1)[0]
			};
		};
		await createAccount('first@example.com');
		await createAccount('second@example.com');
		const first = await signIn('first@example.com');
		const firstData = {
			userId: first.user.id,
			cart: [{ id: 'food-1', size: 'M', quantity: 2 }],
			favorites: ['food-2', 'food-3']
		};
		const saveResponse = await fetch(`${baseUrl}/api/account/data`, {
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json',
				Origin: origin,
				Cookie: first.cookie
			},
			body: JSON.stringify(firstData)
		});
		assert.equal(saveResponse.status, 200);
		const savedData = await saveResponse.json();
		assert.deepEqual(savedData.cart, firstData.cart);

		const firstRead = await fetch(`${baseUrl}/api/account/data`, {
			headers: { Cookie: first.cookie }
		});
		assert.deepEqual(await firstRead.json(), {
			cart: firstData.cart,
			favorites: firstData.favorites,
			updatedAt: savedData.updatedAt
		});

		const second = await signIn('second@example.com');
		const secondRead = await fetch(`${baseUrl}/api/account/data`, {
			headers: { Cookie: second.cookie }
		});
		assert.deepEqual(await secondRead.json(), { cart: [], favorites: [], updatedAt: null });

		const crossAccountWrite = await fetch(`${baseUrl}/api/account/data`, {
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json',
				Origin: origin,
				Cookie: second.cookie
			},
			body: JSON.stringify(firstData)
		});
		assert.equal(crossAccountWrite.status, 403);
		assert.deepEqual(await (await fetch(`${baseUrl}/api/account/data`, {
			headers: { Cookie: first.cookie }
		})).json(), {
			cart: firstData.cart,
			favorites: firstData.favorites,
			updatedAt: savedData.updatedAt
		});
	}, { env: {} });
});

test('supports secure bearer sessions for native mobile clients', async (t) => {
	await withApi(t, async (baseUrl) => {
		const headers = {
			'Content-Type': 'application/json',
			'x-food4u-client': 'food4u-mobile'
		};
		const password = 'StrongPassword!123';
		const signup = await fetch(`${baseUrl}/api/auth/signup`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ email: 'mobile@example.com', password })
		});
		assert.equal(signup.status, 201);

		const login = await fetch(`${baseUrl}/api/auth/login`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ email: 'mobile@example.com', password })
		});
		assert.equal(login.status, 200);
		const { user, sessionToken } = await login.json();
		assert.equal(user.email, 'mobile@example.com');
		assert.match(sessionToken, /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{40,60}$/);
		assert.equal(login.headers.get('set-cookie'), null);

		const authenticatedHeaders = {
			'x-food4u-client': 'food4u-mobile',
			Authorization: `Bearer ${sessionToken}`
		};
		const accountData = await fetch(`${baseUrl}/api/account/data`, {
			headers: authenticatedHeaders
		});
		assert.equal(accountData.status, 200);
		assert.deepEqual(await accountData.json(), { cart: [], favorites: [], updatedAt: null });

		const save = await fetch(`${baseUrl}/api/account/data`, {
			method: 'PUT',
			headers: { ...authenticatedHeaders, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				userId: user.id,
				cart: [{ id: 'food-1', size: 'M', quantity: 2 }],
				favorites: ['food-2']
			})
		});
		assert.equal(save.status, 200);

		const logout = await fetch(`${baseUrl}/api/auth/logout`, {
			method: 'POST',
			headers: authenticatedHeaders
		});
		assert.equal(logout.status, 200);
		assert.equal((await fetch(`${baseUrl}/api/auth/me`, {
			headers: authenticatedHeaders
		})).status, 401);
	}, { env: { NODE_ENV: 'production', APP_ORIGIN: 'https://shop.example.com' } });
});

test('creates and captures PayPal orders using catalog prices and persists shipping details', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl, directory) => {
		const configResponse = await fetch(`${baseUrl}/api/paypal/config`);
		const config = await configResponse.json();
		assert.equal(config.enabled, true);
		assert.equal(config.clientId, credentials.PAYPAL_CLIENT_ID);
		assert.equal(JSON.stringify(config).includes(credentials.PAYPAL_CLIENT_SECRET), false);

		const createResponse = await createPayPalOrder(baseUrl);
		const created = await createResponse.json();
		assert.equal(createResponse.status, 201);
		assert.equal(created.id, 'PAYPAL-ORDER-1');
		assert.equal(created.approvalUrl, 'https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-1');
		const remoteOrderRequest = paypal.requests.find((request) =>
			request.url.endsWith('/v2/checkout/orders') && request.method === 'POST');
		const remoteOrder = JSON.parse(remoteOrderRequest.body);
		assert.equal(remoteOrder.purchase_units[0].amount.value, '9000.00');
		assert.equal(remoteOrder.purchase_units[0].items[0].unit_amount.value, '4500.00');
		assert.equal(remoteOrder.application_context.shipping_preference, 'GET_FROM_FILE');
		assert.equal(remoteOrder.application_context.return_url, 'food4u://checkout-return?result=success');
		assert.equal(remoteOrder.application_context.cancel_url, 'food4u://checkout-return?result=cancelled');
		assert.match(remoteOrderRequest.headers.Authorization, /^Bearer test-access-token$/);

		const captureResponse = await fetch(`${baseUrl}/api/paypal/orders/${created.id}/capture`, { method: 'POST' });
		const capture = await captureResponse.json();
		assert.equal(captureResponse.status, 200);
		assert.equal(capture.status, 'completed');
		assert.equal(capture.shippingAddressReceived, true);
		const duplicateCapture = await fetch(`${baseUrl}/api/paypal/orders/${created.id}/capture`, { method: 'POST' });
		assert.equal(duplicateCapture.status, 200);
		assert.equal((await duplicateCapture.json()).status, 'completed');
		assert.equal(paypal.requests.filter((request) =>
			request.url.endsWith('/v2/checkout/orders/PAYPAL-ORDER-1/capture')).length, 1);

		const storedOrders = JSON.parse(await readFile(join(directory, 'orders.json'), 'utf8'));
		assert.equal(storedOrders.length, 1);
		assert.equal(storedOrders[0].status, 'completed');
		assert.equal(storedOrders[0].total, 9000);
		assert.equal(storedOrders[0].paypalCaptureId, 'PAYPAL-CAPTURE-1');
		assert.equal(storedOrders[0].customer.address, '1 Example Street, Lagos, NG');
		assert.equal(storedOrders[0].customer.email, 'payer@example.com');
	}, { env: credentials, fetchImpl: paypal.fetchImpl });
});

test('shows only the signed-in account its own order history', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const origin = 'http://localhost:5173';
		const password = 'StrongPassword!123';
		const createAndSignIn = async (email) => {
			const signup = await fetch(`${baseUrl}/api/auth/signup`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: origin },
				body: JSON.stringify({ email, password })
			});
			assert.equal(signup.status, 201);
			const login = await fetch(`${baseUrl}/api/auth/login`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: origin },
				body: JSON.stringify({ email, password })
			});
			assert.equal(login.status, 200);
			return login.headers.get('set-cookie').split(';', 1)[0];
		};
		const firstCookie = await createAndSignIn('buyer@example.com');
		const orderResponse = await fetch(`${baseUrl}/api/paypal/orders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Cookie: firstCookie },
			body: JSON.stringify({
				customer: { name: 'Buyer', email: 'buyer@example.com' },
				items: [{ id: 'food-1', size: 'M', quantity: 1 }]
			})
		});
		assert.equal(orderResponse.status, 201);
		const captureResponse = await fetch(`${baseUrl}/api/paypal/orders/PAYPAL-ORDER-1/capture`, { method: 'POST' });
		assert.equal(captureResponse.status, 200);

		const ownOrders = await fetch(`${baseUrl}/api/account/orders`, {
			headers: { Cookie: firstCookie }
		});
		const { orders } = await ownOrders.json();
		assert.equal(orders.length, 1);
		assert.equal(orders[0].status, 'completed');
		assert.equal(orders[0].total, 4500);
		assert.equal('paypalOrderId' in orders[0], false);

		const secondCookie = await createAndSignIn('other@example.com');
		const otherOrders = await fetch(`${baseUrl}/api/account/orders`, {
			headers: { Cookie: secondCookie }
		});
		assert.deepEqual((await otherOrders.json()).orders, []);
	}, { env: credentials, fetchImpl: paypal.fetchImpl });
});

test('rejects invalid cart items before contacting PayPal', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const response = await createPayPalOrder(baseUrl, [{ id: 'missing', size: 'M', quantity: 1 }]);
		assert.equal(response.status, 400);
		assert.match((await response.json()).error, /unknown product/i);
		assert.equal(paypal.requests.length, 0);
	}, { env: credentials, fetchImpl: paypal.fetchImpl });
});

test('verifies PayPal webhooks and applies refund notifications idempotently', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl, directory) => {
		const createResponse = await createPayPalOrder(baseUrl, [{ id: 'food-1', size: 'M', quantity: 1 }]);
		assert.equal(createResponse.status, 201);
		const captureResponse = await fetch(`${baseUrl}/api/paypal/orders/PAYPAL-ORDER-1/capture`, { method: 'POST' });
		assert.equal(captureResponse.status, 200);

		const event = {
			id: 'REFUND-EVENT-1',
			event_type: 'PAYMENT.CAPTURE.REFUNDED',
			resource: {
				id: 'PAYPAL-CAPTURE-1',
				amount: { currency_code: 'USD', value: '10.00' },
				supplementary_data: { related_ids: { order_id: 'PAYPAL-ORDER-1' } }
			}
		};
		for (let index = 0; index < 2; index += 1) {
			const webhookResponse = await fetch(`${baseUrl}/api/paypal/webhook`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'paypal-auth-algo': 'test',
					'paypal-cert-url': 'https://api.paypal.com/cert',
					'paypal-transmission-id': 'test-transmission',
					'paypal-transmission-sig': 'test-signature',
					'paypal-transmission-time': '2026-01-01T00:00:00Z'
				},
				body: JSON.stringify(event)
			});
			assert.equal(webhookResponse.status, 200);
		}
		const storedOrders = JSON.parse(await readFile(join(directory, 'orders.json'), 'utf8'));
		assert.equal(storedOrders[0].status, 'partially_refunded');
		assert.equal(storedOrders[0].refunds.length, 1);
		assert.equal(storedOrders[0].refunds[0].amount, 10);
		const verificationRequest = paypal.requests.find((request) =>
			request.url.endsWith('/v1/notifications/verify-webhook-signature'));
		assert.equal(JSON.parse(verificationRequest.body).webhook_id, credentials.PAYPAL_WEBHOOK_ID);
	}, { env: credentials, fetchImpl: paypal.fetchImpl });
});

test('reports malformed JSON and unknown routes as client errors', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const malformedResponse = await fetch(`${baseUrl}/api/paypal/orders`, {
			method: 'POST',
			body: '{'
		});
		assert.equal(malformedResponse.status, 400);
		assert.match((await malformedResponse.json()).error, /valid JSON/);

		const missingResponse = await fetch(`${baseUrl}/api/missing`);
		assert.equal(missingResponse.status, 404);
		const removedChatResponse = await fetch(`${baseUrl}/api/chat/completions`, { method: 'POST' });
		assert.equal(removedChatResponse.status, 404);
	}, { env: credentials, fetchImpl: paypal.fetchImpl });
});

const shopOrigin = 'http://localhost:5173';
const testPassword = 'StrongPassword!123';

async function signUpAndSignIn(baseUrl, email) {
	const signup = await fetch(`${baseUrl}/api/auth/signup`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: shopOrigin },
		body: JSON.stringify({ email, password: testPassword })
	});
	assert.equal(signup.status, 201);
	const login = await fetch(`${baseUrl}/api/auth/login`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: shopOrigin },
		body: JSON.stringify({ email, password: testPassword })
	});
	assert.equal(login.status, 200);
	return { cookie: login.headers.get('set-cookie').split(';', 1)[0], user: (await login.json()).user };
}

async function placePaidOrder(baseUrl, items = [{ id: 'food-1', size: 'M', quantity: 1 }], cookie) {
	const created = await fetch(`${baseUrl}/api/paypal/orders`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
		body: JSON.stringify({ customer: { name: 'Test Customer', email: 'customer@example.com' }, items })
	});
	assert.equal(created.status, 201);
	const body = await created.json();
	const capture = await fetch(`${baseUrl}/api/paypal/orders/${body.id}/capture`, { method: 'POST' });
	assert.equal(capture.status, 200);
	return body;
}

function adminRequest(baseUrl, path, cookie, { method = 'GET', body } = {}) {
	return fetch(`${baseUrl}${path}`, {
		method,
		headers: {
			Cookie: cookie,
			...(body ? { 'Content-Type': 'application/json', Origin: shopOrigin } : {})
		},
		...(body ? { body: JSON.stringify(body) } : {})
	});
}

// Reads Server-Sent Events from a fetch response until `predicate` matches one.
async function waitForEvent(response, predicate) {
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) throw new Error('The event stream ended before the expected event arrived.');
			buffer += decoder.decode(value, { stream: true });
			let boundary;
			while ((boundary = buffer.indexOf('\n\n')) >= 0) {
				const block = buffer.slice(0, boundary);
				buffer = buffer.slice(boundary + 2);
				const event = block.match(/^event: (.+)$/m)?.[1];
				const data = block.match(/^data: (.+)$/m)?.[1];
				if (event && data && predicate(event, JSON.parse(data))) return JSON.parse(data);
			}
		}
	} finally {
		await reader.cancel();
	}
}

test('adds delivery fees and per-item tax to quotes and PayPal orders', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl, directory) => {
		const config = await (await fetch(`${baseUrl}/api/config`)).json();
		assert.deepEqual(config.pricing, { currency: 'USD', deliveryFee: 1500, freeDeliveryThreshold: 12000, taxRate: 7.5 });

		const quoteResponse = await fetch(`${baseUrl}/api/checkout/quote`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ items: [{ id: 'food-1', size: 'M', quantity: 2 }] })
		});
		const quote = await quoteResponse.json();
		assert.equal(quoteResponse.status, 200);
		// 2 × 4,500 = 9,000; tax 337.50 per unit (7.5% of 4,500) × 2 = 675; delivery 1,500.
		assert.equal(quote.subtotal, 9000);
		assert.equal(quote.tax, 675);
		assert.equal(quote.deliveryFee, 1500);
		assert.equal(quote.total, 11175);

		const freeDelivery = await (await fetch(`${baseUrl}/api/checkout/quote`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ items: [{ id: 'food-1', size: 'M', quantity: 3 }] })
		})).json();
		assert.equal(freeDelivery.deliveryFee, 0);

		const created = await createPayPalOrder(baseUrl, [{ id: 'food-1', size: 'M', quantity: 2 }]);
		assert.equal(created.status, 201);
		const { id } = await created.json();
		const remoteOrder = JSON.parse(paypal.requests.find((request) =>
			request.url.endsWith('/v2/checkout/orders') && request.method === 'POST').body);
		const unit = remoteOrder.purchase_units[0];
		assert.equal(unit.amount.value, '11175.00');
		assert.deepEqual(unit.amount.breakdown, {
			item_total: { currency_code: 'USD', value: '9000.00' },
			shipping: { currency_code: 'USD', value: '1500.00' },
			tax_total: { currency_code: 'USD', value: '675.00' }
		});
		assert.equal(unit.items[0].tax.value, '337.50');

		const capture = await fetch(`${baseUrl}/api/paypal/orders/${id}/capture`, { method: 'POST' });
		assert.equal(capture.status, 200);
		const [stored] = JSON.parse(await readFile(join(directory, 'orders.json'), 'utf8'));
		assert.equal(stored.total, 11175);
		assert.equal(stored.fulfillment, 'received');
	}, {
		env: { ...credentials, DELIVERY_FEE: '1500', FREE_DELIVERY_THRESHOLD: '12000', TAX_RATE: '7.5' },
		fetchImpl: paypal.fetchImpl
	});
});

test('rejects invalid pricing settings at startup', async (t) => {
	const directory = await mkdtemp(join(tmpdir(), 'food4u-pricing-'));
	t.after(() => rm(directory, { recursive: true, force: true }));
	const databaseFile = join(directory, 'accounts.sqlite');
	assert.throws(() => createServer({ databaseFile, env: { TAX_RATE: '80' } }), /TAX_RATE/);
	assert.throws(() => createServer({ databaseFile, env: { DELIVERY_FEE: 'free' } }), /DELIVERY_FEE/);
});

test('turns PayPal off for a naira shop and keeps pay on delivery', async (t) => {
	await withApi(t, async (baseUrl) => {
		const paypalConfig = await (await fetch(`${baseUrl}/api/paypal/config`)).json();
		assert.equal(paypalConfig.enabled, false);
		const config = await (await fetch(`${baseUrl}/api/config`)).json();
		assert.equal(config.pricing.currency, 'NGN');
		assert.equal(config.payOnDelivery, true);
	}, { env: { ...credentials, CURRENCY: 'NGN' } });
});

test('shares a valid WhatsApp number with the storefront', async (t) => {
	const directory = await mkdtemp(join(tmpdir(), 'food4u-whatsapp-'));
	assert.throws(() => createServer({ databaseFile: join(directory, 'a.sqlite'), env: { WHATSAPP_NUMBER: '0801' } }), /WHATSAPP_NUMBER/);
	const server = createServer({
		ordersFile: join(directory, 'orders.json'),
		authFile: join(directory, 'auth.json'),
		databaseFile: join(directory, 'b.sqlite'),
		env: { WHATSAPP_NUMBER: '+234 801-234-5678' }
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(async () => {
		server.closeAllConnections?.();
		await new Promise((resolve) => server.close(resolve));
		await rm(directory, { recursive: true, force: true });
	});
	const config = await (await fetch(`http://127.0.0.1:${server.address().port}/api/config`)).json();
	assert.equal(config.whatsappNumber, '2348012345678');
});

test('restricts the admin API to configured admin accounts', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const customer = await signUpAndSignIn(baseUrl, 'customer@example.com');
		assert.equal(admin.user.isAdmin, true);
		assert.equal(customer.user.isAdmin, false);

		assert.equal((await fetch(`${baseUrl}/api/admin/orders`)).status, 401);
		assert.equal((await adminRequest(baseUrl, '/api/admin/orders', customer.cookie)).status, 403);
		assert.equal((await adminRequest(baseUrl, '/api/admin/menu', customer.cookie)).status, 403);
		assert.equal((await adminRequest(baseUrl, '/api/admin/menu/food-1', customer.cookie, {
			method: 'PATCH', body: { price: 1 }
		})).status, 403);

		const { orderId } = await placePaidOrder(baseUrl);
		const list = await adminRequest(baseUrl, '/api/admin/orders', admin.cookie);
		assert.equal(list.status, 200);
		const { orders } = await list.json();
		assert.equal(orders.length, 1);
		assert.equal(orders[0].id, orderId);
		assert.equal(orders[0].fulfillment, 'received');
		assert.equal(orders[0].customer.address, '1 Example Street, Lagos, NG');
		assert.equal('trackingTokenHash' in orders[0], false);

		const invalid = await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
			method: 'PATCH', body: { fulfillment: 'teleported' }
		});
		assert.equal(invalid.status, 400);
		const noOrigin = await fetch(`${baseUrl}/api/admin/orders/${orderId}`, {
			method: 'PATCH',
			headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
			body: JSON.stringify({ fulfillment: 'preparing' })
		});
		assert.equal(noOrigin.status, 403);

		for (const fulfillment of ['preparing', 'out_for_delivery', 'delivered']) {
			const update = await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
				method: 'PATCH', body: { fulfillment }
			});
			assert.equal(update.status, 200);
			assert.equal((await update.json()).order.fulfillment, fulfillment);
		}
		const afterDelivery = await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
			method: 'PATCH', body: { fulfillment: 'cancelled' }
		});
		assert.equal(afterDelivery.status, 409);

		const history = await (await adminRequest(baseUrl, '/api/admin/orders?view=paid', admin.cookie)).json();
		assert.deepEqual(history.orders[0].fulfillmentHistory.map((entry) => entry.status),
			['received', 'preparing', 'out_for_delivery', 'delivered']);
		assert.deepEqual((await (await adminRequest(baseUrl, '/api/admin/orders', admin.cookie)).json()).orders, []);
	}, { env: { ...credentials, ADMIN_EMAILS: ' Owner@Example.com ' }, fetchImpl: paypal.fetchImpl });
});

test('refuses fulfillment updates for unpaid orders', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const created = await createPayPalOrder(baseUrl);
		const { orderId } = await created.json();
		const unpaid = await (await adminRequest(baseUrl, '/api/admin/orders?view=unpaid', admin.cookie)).json();
		assert.equal(unpaid.orders.length, 1);
		const update = await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
			method: 'PATCH', body: { fulfillment: 'preparing' }
		});
		assert.equal(update.status, 409);
	}, { env: { ...credentials, ADMIN_EMAILS: 'owner@example.com' }, fetchImpl: paypal.fetchImpl });
});

test('applies admin menu prices and availability to the storefront and checkout', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const invalidPrice = await adminRequest(baseUrl, '/api/admin/menu/food-1', admin.cookie, {
			method: 'PATCH', body: { price: 12.345 }
		});
		assert.equal(invalidPrice.status, 400);
		assert.equal((await adminRequest(baseUrl, '/api/admin/menu/food-999', admin.cookie, {
			method: 'PATCH', body: { price: 10 }
		})).status, 404);

		const priced = await adminRequest(baseUrl, '/api/admin/menu/food-1', admin.cookie, {
			method: 'PATCH', body: { price: 12.25 }
		});
		assert.equal(priced.status, 200);
		assert.equal((await priced.json()).product.price, 12.25);
		const hidden = await adminRequest(baseUrl, '/api/admin/menu/food-2', admin.cookie, {
			method: 'PATCH', body: { available: false }
		});
		assert.equal((await hidden.json()).product.available, false);

		const catalog = await (await fetch(`${baseUrl}/api/products`)).json();
		assert.equal(catalog.length, 22);
		assert.equal(catalog.find((product) => product.id === 'food-1').price, 12.25);
		assert.equal(catalog.some((product) => product.id === 'food-2'), false);
		assert.equal('available' in catalog[0], false);

		const { menu } = await (await adminRequest(baseUrl, '/api/admin/menu', admin.cookie)).json();
		assert.equal(menu.length, 23);
		assert.equal(menu.find((product) => product.id === 'food-1').basePrice, 4500);

		const unavailable = await createPayPalOrder(baseUrl, [{ id: 'food-2', size: 'M', quantity: 1 }]);
		assert.equal(unavailable.status, 409);
		assert.match((await unavailable.json()).error, /not available/);
		const order = await createPayPalOrder(baseUrl, [{ id: 'food-1', size: 'M', quantity: 2 }]);
		assert.equal(order.status, 201);
		const remoteOrder = JSON.parse(paypal.requests.find((request) =>
			request.url.endsWith('/v2/checkout/orders') && request.method === 'POST').body);
		assert.equal(remoteOrder.purchase_units[0].amount.value, '24.50');
	}, { env: { ...credentials, ADMIN_EMAILS: 'owner@example.com' }, fetchImpl: paypal.fetchImpl });
});

test('lets customers track orders by token or account and streams live status changes', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const { orderId, trackingToken } = await placePaidOrder(baseUrl);
		assert.match(trackingToken, /^[A-Za-z0-9_-]{43}$/);

		const tracked = await fetch(`${baseUrl}/api/orders/${orderId}?token=${trackingToken}`);
		assert.equal(tracked.status, 200);
		const { order } = await tracked.json();
		assert.equal(order.fulfillment, 'received');
		assert.equal('customer' in order, false);
		assert.equal((await fetch(`${baseUrl}/api/orders/${orderId}?token=${'x'.repeat(43)}`)).status, 404);
		assert.equal((await fetch(`${baseUrl}/api/orders/${orderId}`)).status, 404);
		assert.equal((await fetch(`${baseUrl}/api/orders/not-an-order?token=${trackingToken}`)).status, 404);
		assert.equal((await fetch(`${baseUrl}/api/orders/${orderId}`, { headers: { Cookie: admin.cookie } })).status, 404);

		const stream = await fetch(`${baseUrl}/api/orders/${orderId}/events?token=${trackingToken}`);
		assert.equal(stream.status, 200);
		assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
		const adminStream = await adminRequest(baseUrl, '/api/admin/events', admin.cookie);
		assert.equal(adminStream.status, 200);
		const customerUpdate = waitForEvent(stream, (event, data) => event === 'order' && data.fulfillment === 'preparing');
		const adminUpdate = waitForEvent(adminStream, (event, data) => event === 'order' && data.fulfillment === 'preparing');
		const update = await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
			method: 'PATCH', body: { fulfillment: 'preparing' }
		});
		assert.equal(update.status, 200);
		assert.equal((await customerUpdate).id, orderId);
		assert.equal((await adminUpdate).customer.name, 'Test Customer');
	}, { env: { ...credentials, ADMIN_EMAILS: 'owner@example.com' }, fetchImpl: paypal.fetchImpl });
});

test('streams order updates to the signed-in owner', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const buyer = await signUpAndSignIn(baseUrl, 'buyer@example.com');
		assert.equal((await fetch(`${baseUrl}/api/account/orders/events`)).status, 401);
		const { orderId } = await placePaidOrder(baseUrl, undefined, buyer.cookie);
		const ownOrder = await fetch(`${baseUrl}/api/orders/${orderId}`, { headers: { Cookie: buyer.cookie } });
		assert.equal(ownOrder.status, 200);

		const stream = await fetch(`${baseUrl}/api/account/orders/events`, { headers: { Cookie: buyer.cookie } });
		assert.equal(stream.status, 200);
		const update = waitForEvent(stream, (event, data) => event === 'order' && data.fulfillment === 'out_for_delivery');
		await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
			method: 'PATCH', body: { fulfillment: 'out_for_delivery' }
		});
		const order = await update;
		assert.equal(order.id, orderId);
		assert.deepEqual(order.fulfillmentHistory.map((entry) => entry.status), ['received', 'out_for_delivery']);

		const { orders } = await (await fetch(`${baseUrl}/api/account/orders`, { headers: { Cookie: buyer.cookie } })).json();
		assert.equal(orders[0].fulfillment, 'out_for_delivery');
		assert.equal(orders[0].subtotal, 4500);
	}, { env: { ...credentials, ADMIN_EMAILS: 'owner@example.com' }, fetchImpl: paypal.fetchImpl });
});

const deliveryCustomer = {
	name: 'Ada Customer',
	email: 'ada@example.com',
	phone: '+234 801 234 5678',
	address: '12 Admiralty Way, Lekki, Lagos',
	notes: 'Gate code 4321'
};

function placeCashOrder(baseUrl, { customer = deliveryCustomer, items = [{ id: 'food-1', size: 'M', quantity: 2 }], headers = {} } = {}) {
	return fetch(`${baseUrl}/api/orders`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: shopOrigin, ...headers },
		body: JSON.stringify({ customer, items })
	});
}

async function waitFor(check) {
	for (let attempt = 0; attempt < 50; attempt += 1) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error('Timed out waiting for the expected condition.');
}

test('places pay-on-delivery orders and emails the shop and the customer', async (t) => {
	const emails = [];
	await withApi(t, async (baseUrl, directory) => {
		const config = await (await fetch(`${baseUrl}/api/config`)).json();
		assert.equal(config.payOnDelivery, true);
		assert.equal(config.orderEmails, true);
		assert.equal(config.deliveryEtaMinutes, 40);

		const response = await placeCashOrder(baseUrl);
		assert.equal(response.status, 201);
		const { orderId, trackingToken, order } = await response.json();
		assert.equal(order.status, 'pay_on_delivery');
		assert.equal(order.paymentMethod, 'cash');
		assert.equal(order.fulfillment, 'received');
		assert.equal(order.total, 10500);
		const eta = new Date(order.estimatedDeliveryAt).valueOf() - new Date(order.createdAt).valueOf();
		assert.equal(Math.round(eta / 60000), 40);

		const [stored] = JSON.parse(await readFile(join(directory, 'orders.json'), 'utf8'));
		assert.equal(stored.customer.phone, '+234 801 234 5678');
		assert.equal(stored.customer.notes, 'Gate code 4321');
		assert.equal('trackingToken' in stored, false);

		await waitFor(() => emails.length === 2);
		const shopEmail = emails.find((email) => email.to === 'kitchen@example.com');
		assert.match(shopEmail.subject, /^New Food 4 U order #[0-9A-F]{6} · NGN 10,500\.00$/);
		assert.match(shopEmail.text, /\+234 801 234 5678/);
		assert.match(shopEmail.text, /Gate code 4321/);
		assert.match(shopEmail.text, /2 × Party Jollof Rice & Chicken/);
		assert.match(shopEmail.text, /Payment: Pay on delivery/);
		assert.match(shopEmail.text, /http:\/\/localhost:5173\/admin/);
		const customerEmail = emails.find((email) => email.to === 'ada@example.com');
		assert.match(customerEmail.subject, /is confirmed$/);
		const trackingLink = customerEmail.text.match(/Follow your order live: (\S+)/)[1];
		const linkUrl = new URL(trackingLink);
		assert.equal(linkUrl.searchParams.get('track'), orderId);
		assert.equal(linkUrl.searchParams.get('token'), trackingToken);
		const tracked = await fetch(`${baseUrl}/api/orders/${orderId}?token=${trackingToken}`);
		assert.equal(tracked.status, 200);
	}, {
		env: { DELIVERY_FEE: '1500', DELIVERY_ETA_MINUTES: '40', ORDER_NOTIFICATION_EMAIL: 'Kitchen@Example.com' },
		deliverEmail: async (email) => { emails.push(email); }
	});
});

test('validates delivery details and rate-limits pay-on-delivery orders', async (t) => {
	await withApi(t, async (baseUrl) => {
		const badPhone = await placeCashOrder(baseUrl, { customer: { ...deliveryCustomer, phone: '12' } });
		assert.equal(badPhone.status, 400);
		assert.match((await badPhone.json()).error, /phone/i);
		const badAddress = await placeCashOrder(baseUrl, { customer: { ...deliveryCustomer, address: 'x' } });
		assert.equal(badAddress.status, 400);
		const noOrigin = await placeCashOrder(baseUrl, { headers: { Origin: '' } });
		assert.equal(noOrigin.status, 403);
		const unknownDish = await placeCashOrder(baseUrl, { items: [{ id: 'nope', size: 'M', quantity: 1 }] });
		assert.equal(unknownDish.status, 400);
		// The three rejected orders above count toward the limit of 5 per 15 minutes
		// (the origin check runs first, so the request without an origin does not).
		assert.equal((await placeCashOrder(baseUrl)).status, 201);
		assert.equal((await placeCashOrder(baseUrl)).status, 201);
		assert.equal((await placeCashOrder(baseUrl)).status, 429);
	}, { env: {} });
});

test('marks pay-on-delivery orders paid when delivered and emails status changes', async (t) => {
	const emails = [];
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const { orderId } = await (await placeCashOrder(baseUrl)).json();
		await waitFor(() => emails.length === 2);
		const list = await (await adminRequest(baseUrl, '/api/admin/orders', admin.cookie)).json();
		assert.equal(list.orders[0].customer.phone, '+234 801 234 5678');
		assert.equal(list.orders[0].paymentMethod, 'cash');

		for (const fulfillment of ['preparing', 'out_for_delivery']) {
			await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, { method: 'PATCH', body: { fulfillment } });
		}
		await waitFor(() => emails.length === 3);
		assert.match(emails[2].subject, /is on its way$/);
		assert.equal(emails[2].to, 'ada@example.com');

		const delivered = await adminRequest(baseUrl, `/api/admin/orders/${orderId}`, admin.cookie, {
			method: 'PATCH', body: { fulfillment: 'delivered' }
		});
		const { order } = await delivered.json();
		assert.equal(order.status, 'completed');
		assert.equal(order.estimatedDeliveryAt, null);
		assert.equal(emails.length, 3);
	}, {
		env: { ADMIN_EMAILS: 'owner@example.com' },
		deliverEmail: async (email) => { emails.push(email); }
	});
});

test('prices dish add-ons, keeps each combination as its own line, and shows them on orders', async (t) => {
	const emails = [];
	await withApi(t, async (baseUrl) => {
		const [jollof] = await (await fetch(`${baseUrl}/api/products?search=jollof`)).json();
		assert.deepEqual(jollof.extras.map((extra) => extra.id), ['extra-chicken', 'extra-dodo', 'moi-moi', 'coleslaw', 'less-pepper']);

		const items = [
			{ id: 'food-1', size: 'M', quantity: 2, extras: ['less-pepper', 'extra-dodo'] },
			{ id: 'food-1', size: 'M', quantity: 1 }
		];
		const quote = await (await fetch(`${baseUrl}/api/checkout/quote`, {
			method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items })
		})).json();
		assert.equal(quote.subtotal, 14500);
		assert.equal(quote.tax, 1450);
		assert.equal(quote.discount, 0);

		for (const extras of [['pepperoni'], ['moi-moi', 'moi-moi'], 'moi-moi']) {
			const rejected = await fetch(`${baseUrl}/api/checkout/quote`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ items: [{ id: 'food-1', size: 'M', quantity: 1, extras }] })
			});
			assert.equal(rejected.status, 400);
		}

		const response = await placeCashOrder(baseUrl, { items });
		assert.equal(response.status, 201);
		const { order } = await response.json();
		assert.equal(order.items.length, 2);
		assert.deepEqual(order.items[0].extras.map((extra) => extra.name), ['Extra dodo', 'Less pepper']);
		assert.equal(order.items[0].unitPrice, 5000);
		assert.deepEqual(order.items[1].extras, []);
		await waitFor(() => emails.length === 2);
		assert.match(emails[0].text, /2 × Party Jollof Rice & Chicken \(Extra dodo, Less pepper\) — NGN 10,000\.00/);

		const { cookie, user } = await signUpAndSignIn(baseUrl, 'extras@example.com');
		const save = (cart) => fetch(`${baseUrl}/api/account/data`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json', Origin: shopOrigin, Cookie: cookie },
			body: JSON.stringify({ userId: user.id, cart, favorites: [] })
		});
		const saved = await save(items);
		assert.equal(saved.status, 200);
		assert.deepEqual((await saved.json()).cart[0].extras, ['extra-dodo', 'less-pepper']);
		const duplicate = await save([
			{ id: 'food-1', size: 'M', quantity: 1, extras: ['moi-moi', 'less-pepper'] },
			{ id: 'food-1', size: 'M', quantity: 1, extras: ['less-pepper', 'moi-moi'] }
		]);
		assert.equal(duplicate.status, 400);
	}, {
		env: { TAX_RATE: '10', ORDER_NOTIFICATION_EMAIL: 'kitchen@example.com' },
		deliverEmail: async (email) => { emails.push(email); }
	});
});

test('lets admins manage promo codes and applies them to quotes and orders', async (t) => {
	const paypal = makePayPalFetch();
	await withApi(t, async (baseUrl) => {
		const admin = await signUpAndSignIn(baseUrl, 'owner@example.com');
		const customer = await signUpAndSignIn(baseUrl, 'customer@example.com');
		const createPromo = (cookie, body) => adminRequest(baseUrl, '/api/admin/promos', cookie, { method: 'POST', body });
		assert.equal((await createPromo(customer.cookie, { code: 'SAVE10', kind: 'percent', amount: 10 })).status, 403);
		assert.equal((await createPromo(admin.cookie, { code: 'x', kind: 'percent', amount: 10 })).status, 400);
		assert.equal((await createPromo(admin.cookie, { code: 'HALF', kind: 'percent', amount: 0.5 })).status, 400);
		assert.equal((await createPromo(admin.cookie, { code: 'OLD', kind: 'fixed', amount: 5, expiresAt: '2020-01-01T00:00:00Z' })).status, 400);

		const created = await createPromo(admin.cookie, { code: ' save10 ', kind: 'percent', amount: 10, minSubtotal: 5000, maxUses: 1 });
		assert.equal(created.status, 201);
		const { promo } = await created.json();
		assert.equal(promo.code, 'SAVE10');
		assert.equal(promo.description, '10% off');
		assert.equal(promo.uses, 0);
		assert.equal((await createPromo(admin.cookie, { code: 'SAVE10', kind: 'fixed', amount: 1 })).status, 409);
		assert.equal((await createPromo(admin.cookie, { code: 'FIVEOFF', kind: 'fixed', amount: 500 })).status, 201);
		assert.equal((await createPromo(admin.cookie, { code: 'FREEDEL', kind: 'free_delivery' })).status, 201);

		const quote = async (promoCode, items = [{ id: 'food-1', size: 'M', quantity: 2 }]) => (await fetch(`${baseUrl}/api/checkout/quote`, {
			method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items, promoCode })
		})).json();
		const discounted = await quote('save10');
		assert.equal(discounted.subtotal, 9000);
		assert.equal(discounted.discount, 900);
		assert.equal(discounted.deliveryFee, 1500);
		assert.equal(discounted.total, 9600);
		assert.deepEqual(discounted.promo, { code: 'SAVE10', description: '10% off' });
		const unknown = await quote('NOPE');
		assert.equal(unknown.promoError, 'That promo code isn’t valid.');
		assert.equal(unknown.discount, 0);
		assert.equal(unknown.total, 10500);
		assert.match((await quote('SAVE10', [{ id: 'food-1', size: 'M', quantity: 1 }])).promoError, /^Spend at least USD 5,000\.00/);
		const freeDelivery = await quote('FREEDEL');
		assert.equal(freeDelivery.deliveryFee, 0);
		assert.equal(freeDelivery.total, 9000);

		const order = await fetch(`${baseUrl}/api/orders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: shopOrigin },
			body: JSON.stringify({ customer: deliveryCustomer, items: [{ id: 'food-1', size: 'M', quantity: 2 }], promoCode: 'SAVE10' })
		});
		assert.equal(order.status, 201);
		const placed = (await order.json()).order;
		assert.equal(placed.total, 9600);
		assert.equal(placed.discount, 900);
		assert.equal(placed.promoCode, 'SAVE10');
		const usedUp = await fetch(`${baseUrl}/api/orders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: shopOrigin },
			body: JSON.stringify({ customer: deliveryCustomer, items: [{ id: 'food-1', size: 'M', quantity: 2 }], promoCode: 'SAVE10' })
		});
		assert.equal(usedUp.status, 400);
		assert.equal((await usedUp.json()).error, 'That promo code has been fully used.');

		const paused = await adminRequest(baseUrl, '/api/admin/promos/FIVEOFF', admin.cookie, { method: 'PATCH', body: { active: false } });
		assert.equal((await paused.json()).promo.active, false);
		assert.equal((await quote('FIVEOFF')).promoError, 'That promo code isn’t valid.');
		await adminRequest(baseUrl, '/api/admin/promos/FIVEOFF', admin.cookie, { method: 'PATCH', body: { active: true } });

		const paypalOrder = await fetch(`${baseUrl}/api/paypal/orders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				customer: { name: 'Test Customer', email: 'customer@example.com' },
				items: [{ id: 'food-1', size: 'M', quantity: 2, extras: ['moi-moi'] }],
				promoCode: 'fiveoff'
			})
		});
		assert.equal(paypalOrder.status, 201);
		const paypalBody = JSON.parse(paypal.requests.find((entry) => entry.url.endsWith('/v2/checkout/orders')).body);
		const unit = paypalBody.purchase_units[0];
		assert.equal(unit.items[0].name, 'Party Jollof Rice & Chicken (Add moi moi)');
		assert.equal(unit.items[0].sku, 'food-1-M-moi-moi');
		assert.deepEqual(unit.amount.breakdown.discount, { currency_code: 'USD', value: '500.00' });
		assert.equal(unit.amount.value, '12000.00');
		const capture = await fetch(`${baseUrl}/api/paypal/orders/${(await paypalOrder.json()).id}/capture`, { method: 'POST' });
		assert.equal(capture.status, 200);

		const list = await (await adminRequest(baseUrl, '/api/admin/promos', admin.cookie)).json();
		assert.deepEqual(Object.fromEntries(list.promos.map((entry) => [entry.code, entry.uses])), { SAVE10: 1, FIVEOFF: 1, FREEDEL: 0 });
		const remove = () => fetch(`${baseUrl}/api/admin/promos/FREEDEL`, {
			method: 'DELETE', headers: { Cookie: admin.cookie, Origin: shopOrigin }
		});
		assert.equal((await adminRequest(baseUrl, '/api/admin/promos/FREEDEL', admin.cookie, { method: 'DELETE' })).status, 403);
		assert.equal((await remove()).status, 200);
		assert.equal((await remove()).status, 404);
	}, { env: { ...credentials, ADMIN_EMAILS: 'owner@example.com', DELIVERY_FEE: '1500' }, fetchImpl: paypal.fetchImpl });
});
