import { formatMoney } from './money.js';
const authDialog = document.querySelector('#auth-dialog');
const authForm = document.querySelector('#auth-form');
const passwordResetRequestForm = document.querySelector('#password-reset-request-form');
const passwordResetForm = document.querySelector('#password-reset-form');
const authTrigger = document.querySelector('#auth-trigger');
const authTriggerLabel = document.querySelector('#auth-trigger-label');
const authAvatar = document.querySelector('#auth-avatar');
const authAvatarPlaceholder = document.querySelector('#auth-avatar-placeholder');
const demoAccountDialog = document.querySelector('#demo-account-dialog');
const demoOrderList = document.querySelector('#demo-order-list');
const authMessage = document.querySelector('#auth-message');
const authSubmit = document.querySelector('#auth-submit');
const authModeToggle = document.querySelector('#auth-mode-toggle');
const authModeDescription = document.querySelector('#auth-mode-description');
const authTitle = document.querySelector('#auth-title');
const authDescription = document.querySelector('#auth-description');
const authSignedIn = document.querySelector('#auth-signed-in');
const authEmail = document.querySelector('#auth-email');
const authModeActions = document.querySelector('#auth-mode-actions');
const authPassword = document.querySelector('#auth-password-input');
const authWarning = document.querySelector('#auth-warning');
const authRecoveryActions = document.querySelector('#auth-recovery-actions');
const socialLoginActions = document.querySelector('#social-login-actions');
const socialLoginSeparator = document.querySelector('#social-login-separator');
const resetRequestEmail = document.querySelector('#reset-request-email');
const resetNewPassword = document.querySelector('#reset-new-password');
const resetConfirmPassword = document.querySelector('#reset-confirm-password');
let currentUser = null;
let mode = 'sign_in';
const initialUrl = new URL(window.location.href);
let resetToken = initialUrl.searchParams.get('resetToken')
	?? new URLSearchParams(initialUrl.hash.slice(1)).get('resetToken')
	?? '';

function clearResetTokenFromUrl() {
	const url = new URL(window.location.href);
	url.searchParams.delete('resetToken');
	const hashParams = new URLSearchParams(url.hash.slice(1));
	if (hashParams.has('resetToken')) {
		hashParams.delete('resetToken');
		url.hash = hashParams.size ? hashParams.toString() : '';
	}
	window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

function updateCurrentUser(user) {
	currentUser = user;
	window.food4uAccount = user;
	window.dispatchEvent(new CustomEvent('food4u:account', { detail: { user } }));
	renderAuth();
	if (user) void loadAccountOrders(user);
	else {
		accountOrders = [];
		closeOrderStream();
		document.querySelector('#account-orders').replaceChildren();
		document.querySelector('#account-orders-message').textContent = 'Sign in to see your orders.';
	}
}

function showMessage(element, text, isError = false) {
	element.textContent = text;
	element.dataset.error = String(isError);
}

const progressSteps = ['received', 'preparing', 'out_for_delivery', 'delivered'];
const progressLabels = ['Received', 'Preparing', 'On the way', 'Delivered'];
const finalFulfillment = new Set(['delivered', 'cancelled']);
let accountOrders = [];
let orderEvents = null;

function describeOrder(order) {
	if (order.status === 'created') return ['Awaiting payment', ''];
	if (order.status === 'refunded') return ['Refunded', 'stopped'];
	if (order.status === 'reversed') return ['Payment reversed', 'stopped'];
	const labels = {
		received: ['Order received · the kitchen has it', ''],
		preparing: ['Being prepared now', ''],
		out_for_delivery: ['On its way to you', ''],
		delivered: ['Delivered · enjoy!', 'done'],
		cancelled: ['Cancelled', 'stopped']
	};
	return labels[order.fulfillment] ?? ['Paid', ''];
}

function isActiveOrder(order) {
	return Boolean(order.fulfillment) && !finalFulfillment.has(order.fulfillment)
		&& !['refunded', 'reversed'].includes(order.status);
}

function renderAccountOrders() {
	const orderList = document.querySelector('#account-orders');
	const message = document.querySelector('#account-orders-message');
	message.dataset.error = 'false';
	if (accountOrders.length === 0) {
		orderList.replaceChildren();
		message.textContent = 'You have not placed any orders yet.';
		return;
	}
	message.textContent = '';
	orderList.replaceChildren(...accountOrders.map((order) => {
		const item = document.createElement('li');
		item.className = 'account-order';
		const top = document.createElement('div');
		top.className = 'account-order-top';
		const date = new Date(order.createdAt);
		const dateText = document.createElement('span');
		dateText.textContent = Number.isNaN(date.valueOf()) ? 'Date unavailable' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
		const amount = document.createElement('span');
		amount.textContent = formatMoney(order.total, order.currency);
		top.append(dateText, amount);
		const details = document.createElement('p');
		details.className = 'account-order-items';
		details.textContent = Array.isArray(order.items)
			? order.items.map((entry) => {
				const extras = Array.isArray(entry.extras) && entry.extras.length
					? ` (${entry.extras.map((extra) => extra.name).join(', ')})`
					: '';
				return `${entry.name}${extras} × ${entry.quantity}`;
			}).join(', ')
			: 'Order details unavailable.';
		const [label, tone] = describeOrder(order);
		const status = document.createElement('p');
		status.className = 'order-status-label';
		status.dataset.tone = tone;
		status.textContent = label;
		if (isActiveOrder(order) && orderEvents) {
			const live = document.createElement('span');
			live.className = 'live-badge';
			live.textContent = ' Live';
			status.append(' ', live);
		}
		item.append(top, details, status);
		const reached = progressSteps.indexOf(order.fulfillment);
		if (reached >= 0) {
			const progress = document.createElement('ol');
			progress.className = 'order-progress';
			progress.setAttribute('aria-label', `Progress: step ${reached + 1} of ${progressSteps.length}, ${progressLabels[reached]}`);
			for (let index = 0; index < progressSteps.length; index += 1) {
				const step = document.createElement('li');
				step.dataset.reached = String(index <= reached);
				progress.append(step);
			}
			const stepLabels = document.createElement('div');
			stepLabels.className = 'order-progress-labels';
			stepLabels.setAttribute('aria-hidden', 'true');
			for (const text of progressLabels) {
				const span = document.createElement('span');
				span.textContent = text;
				stepLabels.append(span);
			}
			item.append(progress, stepLabels);
		}
		const buttons = document.createElement('div');
		buttons.className = 'account-order-buttons';
		if (order.fulfillment) {
			const track = document.createElement('button');
			track.type = 'button';
			track.className = 'account-order-track';
			track.textContent = isActiveOrder(order) ? 'Track live →' : 'View details →';
			track.addEventListener('click', () => {
				authDialog.close();
				window.dispatchEvent(new CustomEvent('food4u:track-order', { detail: { orderId: order.id } }));
			});
			buttons.append(track);
		}
		if (Array.isArray(order.items) && order.items.length) {
			const reorder = document.createElement('button');
			reorder.type = 'button';
			reorder.className = 'account-order-track';
			reorder.textContent = 'Order again';
			reorder.setAttribute('aria-label', `Order again: ${details.textContent}`);
			reorder.addEventListener('click', () => {
				authDialog.close();
				window.dispatchEvent(new CustomEvent('food4u:reorder', { detail: { items: order.items } }));
			});
			buttons.append(reorder);
		}
		if (buttons.childElementCount) item.append(buttons);
		return item;
	}));
}

function closeOrderStream() {
	orderEvents?.close();
	orderEvents = null;
}

// Keeps one live connection open while the customer has an order in progress.
function syncOrderStream() {
	const needsStream = Boolean(currentUser) && accountOrders.some(isActiveOrder);
	if (!needsStream) {
		closeOrderStream();
		return;
	}
	if (orderEvents) return;
	const events = new EventSource('/api/account/orders/events');
	orderEvents = events;
	events.addEventListener('order', (event) => {
		let order;
		try { order = JSON.parse(event.data); } catch { return; }
		const index = accountOrders.findIndex((entry) => entry.id === order.id);
		const previous = index >= 0 ? accountOrders[index] : null;
		if (index >= 0) accountOrders[index] = order;
		else accountOrders.unshift(order);
		if (previous && previous.fulfillment !== order.fulfillment) {
			const [label, tone] = describeOrder(order);
			window.dispatchEvent(new CustomEvent('food4u:toast', {
				detail: { message: `Your order: ${label}`, tone: tone === 'stopped' ? 'warning' : 'success' }
			}));
		}
		renderAccountOrders();
		syncOrderStream();
	});
	events.addEventListener('error', () => {
		if (events.readyState === EventSource.CLOSED && orderEvents === events) {
			orderEvents = null;
			renderAccountOrders();
		}
	});
}

async function loadAccountOrders(user) {
	const orderList = document.querySelector('#account-orders');
	const message = document.querySelector('#account-orders-message');
	if (accountOrders.length === 0) {
		orderList.replaceChildren();
		message.textContent = 'Loading your orders…';
	}
	try {
		const response = await fetch('/api/account/orders');
		let result;
		try {
			result = await response.json();
		} catch {
			throw new Error('The account service returned an invalid order-history response.');
		}
		if (!response.ok) throw new Error(result.error || 'Could not load your order history.');
		if (currentUser?.id !== user.id) return;
		accountOrders = Array.isArray(result.orders) ? result.orders : [];
		syncOrderStream();
		renderAccountOrders();
	} catch (error) {
		if (currentUser?.id !== user.id) return;
		console.error('Could not load order history:', error);
		message.textContent = error instanceof Error ? error.message : 'Could not load your order history.';
		message.dataset.error = 'true';
	}
}

window.addEventListener('food4u:order-placed', () => {
	if (currentUser) void loadAccountOrders(currentUser);
});

window.addEventListener('food4u:account-data-status', (event) => {
	const message = document.querySelector('#account-data-message');
	message.textContent = event.detail.message;
	message.dataset.error = String(event.detail.isError);
});

async function authRequest(path, { method = 'GET', body } = {}) {
	let response;
	try {
		response = await fetch(`/api/auth/${path}`, {
			method,
			headers: body ? { 'Content-Type': 'application/json' } : {},
			...(body ? { body: JSON.stringify(body) } : {}),
			signal: AbortSignal.timeout(15000)
		});
	} catch {
		throw new Error('Could not reach the account service. Please try again.');
	}

	let result;
	try {
		result = await response.json();
	} catch {
		throw new Error('The account service returned an invalid response.');
	}
	if (!response.ok) throw new Error(result.error || 'The account request failed. Please try again.');
	return result;
}

function renderAuth() {
	const isSignedIn = Boolean(currentUser);
	const isAccountMode = mode === 'sign_in' || mode === 'sign_up';
	authTriggerLabel.textContent = isSignedIn ? 'Account' : 'Sign in';
	authTrigger.setAttribute('aria-label', isSignedIn ? `Account for ${currentUser.email}` : 'Sign in to your account');
	authAvatar.hidden = true;
	authAvatarPlaceholder.hidden = false;
	if (isSignedIn && typeof currentUser.avatarUrl === 'string') {
		try {
			const avatarUrl = new URL(currentUser.avatarUrl);
			if (avatarUrl.protocol === 'https:') {
				authAvatar.src = avatarUrl.href;
				authAvatar.hidden = false;
				authAvatarPlaceholder.hidden = true;
			}
		} catch {
			// Accounts without a valid profile image use the default avatar.
		}
	}
	authForm.hidden = isSignedIn || !isAccountMode;
	passwordResetRequestForm.hidden = isSignedIn || mode !== 'forgot';
	passwordResetForm.hidden = isSignedIn || mode !== 'reset';
	authRecoveryActions.hidden = isSignedIn || mode !== 'sign_in';
	const showSocialLogin = !isSignedIn && mode === 'sign_in'
		&& [...socialLoginActions.querySelectorAll('[data-oauth-provider]')].some((button) => !button.hidden);
	socialLoginActions.hidden = !showSocialLogin;
	socialLoginSeparator.hidden = !showSocialLogin;
	authModeActions.hidden = isSignedIn || !isAccountMode;
	authSignedIn.hidden = !isSignedIn;
	document.querySelector('#admin-link').hidden = !(isSignedIn && currentUser.isAdmin === true);
	if (isSignedIn) authEmail.textContent = currentUser.email;
	authTitle.textContent = isSignedIn ? 'Your account'
		: mode === 'sign_up' ? 'Create account'
			: mode === 'forgot' ? 'Reset your password'
				: mode === 'reset' ? 'Choose a new password' : 'Sign in';
	authDescription.textContent = isSignedIn
		? 'Your Food 4 U account.'
		: mode === 'sign_up' ? 'Create an account with your email and password.'
			: mode === 'forgot' ? 'Enter your email and we’ll send a reset link if an account matches.'
				: mode === 'reset' ? 'Choose a new password for your account.'
					: 'Sign in to your Food 4 U account.';
	authModeDescription.textContent = mode === 'sign_up' ? 'Already have an account?' : 'New here?';
	authModeToggle.textContent = mode === 'sign_up' ? 'Sign in' : 'Create account';
	authSubmit.textContent = mode === 'sign_up' ? 'Create account' : 'Sign in';
	authPassword.autocomplete = mode === 'sign_up' ? 'new-password' : 'current-password';
	authWarning.hidden = isSignedIn || !isAccountMode;
}

function renderDemoOrders() {
	let savedOrders = [];
	try {
		const parsed = JSON.parse(localStorage.getItem('food4u-demo-orders') ?? '[]');
		if (Array.isArray(parsed)) {
			savedOrders = parsed.filter((order) => order && typeof order.id === 'string'
				&& typeof order.createdAt === 'string' && Number.isFinite(Number(order.total)));
		}
	} catch {
		console.warn('Could not read the sample order history from local storage.');
	}
	const orders = savedOrders.length ? savedOrders : [{
		id: 'F4U-DEMO-2048',
		createdAt: '2026-10-12T12:00:00.000Z',
		total: 4500,
		currency: 'NGN',
		items: [{ name: 'Party Jollof Rice & Chicken', size: 'M', quantity: 1 }]
	}];
	demoOrderList.replaceChildren();
	for (const order of orders.slice(0, 5)) {
		const item = document.createElement('li');
		const date = new Date(order.createdAt);
		const dateLabel = Number.isNaN(date.valueOf()) ? 'Sample date' : date.toLocaleDateString();
		const dishes = Array.isArray(order.items)
			? order.items.map((entry) => `${entry.name} × ${entry.quantity}`).join(', ')
			: 'Sample dishes';
		item.textContent = `${dateLabel} · ${order.id} · ${formatMoney(Number(order.total), order.currency ?? 'NGN')} · ${dishes}`;
		demoOrderList.append(item);
	}
}

authAvatar.addEventListener('error', () => {
	authAvatar.hidden = true;
	authAvatarPlaceholder.hidden = false;
});

function openDemoProfile() {
	if (authDialog.open) authDialog.close();
	renderDemoOrders();
	demoAccountDialog.showModal();
}

document.querySelector('#demo-profile-button').addEventListener('click', openDemoProfile);
document.querySelector('#demo-profile-trigger')?.addEventListener('click', openDemoProfile);
document.querySelector('[data-close-demo-account]').addEventListener('click', () => demoAccountDialog.close());
demoAccountDialog.addEventListener('click', (event) => {
	if (event.target === demoAccountDialog) demoAccountDialog.close();
});
window.addEventListener('food4u:demo-order', renderDemoOrders);
window.addEventListener('food4u:open-demo-profile', () => {
	renderDemoOrders();
	demoAccountDialog.showModal();
});
renderDemoOrders();

async function loadCurrentUser() {
	let returnProvider = '';
	let returnError = '';
	try {
		const response = await fetch('/api/config');
		const config = await response.json();
		if (!response.ok) throw new Error('Could not load account settings.');
		if (!config.accountsEnabled) {
			authTrigger.hidden = true;
			return;
		}
		const providers = config.socialProviders ?? {};
		for (const button of socialLoginActions.querySelectorAll('[data-oauth-provider]')) {
			button.hidden = providers[button.dataset.oauthProvider] !== true;
		}
		returnProvider = new URLSearchParams(window.location.search).get('auth') ?? '';
		returnError = new URLSearchParams(window.location.search).get('authError') ?? '';
		if (resetToken) {
			mode = 'reset';
			renderAuth();
			authDialog.showModal();
			return;
		}
		if (returnProvider || returnError) {
			const url = new URL(window.location.href);
			url.searchParams.delete('auth');
			url.searchParams.delete('authError');
			window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
		}
	} catch (error) {
		console.error('Could not load account settings:', error);
	}
	try {
		const result = await authRequest('me');
		updateCurrentUser(result.user);
	} catch (error) {
		if (error.message !== 'Sign in to continue.' && error.message !== 'Your sign-in has expired. Please sign in again.') {
			console.error('Could not load the current account:', error);
		}
		updateCurrentUser(null);
	}
	if (returnProvider) {
		mode = 'sign_in';
		renderAuth();
		showMessage(authMessage, 'You are signed in with Google.');
		authDialog.showModal();
	} else if (returnError) {
		mode = 'sign_in';
		renderAuth();
		const messages = {
			oauth_cancelled: 'Sign-in was cancelled.',
			unverified_email: 'The provider did not return a verified email address.',
			email_conflict: 'This email belongs to an existing account. Sign in with that account first.',
			oauth_failed: 'Could not complete sign-in. Please try again.'
		};
		showMessage(authMessage, messages[returnError] ?? messages.oauth_failed, true);
		authDialog.showModal();
	}
}

authTrigger.addEventListener('click', () => {
	showMessage(authMessage, '');
	renderAuth();
	if (currentUser) void loadAccountOrders(currentUser);
	authDialog.showModal();
});

document.querySelector('#auth-close').addEventListener('click', () => authDialog.close());
authDialog.addEventListener('click', (event) => {
	if (event.target === authDialog) authDialog.close();
});

socialLoginActions.addEventListener('click', (event) => {
	const button = event.target.closest('[data-oauth-provider]');
	if (!button || button.hidden) return;
	window.location.assign(`/api/auth/${encodeURIComponent(button.dataset.oauthProvider)}/start`);
});

authModeToggle.addEventListener('click', () => {
	mode = mode === 'sign_in' ? 'sign_up' : 'sign_in';
	authForm.reset();
	showMessage(authMessage, '');
	renderAuth();
});

document.querySelector('#auth-forgot-password').addEventListener('click', () => {
	resetRequestEmail.value = authForm.elements.email.value.trim();
	mode = 'forgot';
	showMessage(authMessage, '');
	renderAuth();
});

document.querySelectorAll('[data-auth-back]').forEach((button) => {
	button.addEventListener('click', () => {
		mode = 'sign_in';
		resetToken = '';
		passwordResetRequestForm.reset();
		passwordResetForm.reset();
		showMessage(authMessage, '');
		clearResetTokenFromUrl();
		renderAuth();
	});
});

passwordResetRequestForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const submit = passwordResetRequestForm.querySelector('button[type="submit"]');
	submit.disabled = true;
	showMessage(authMessage, '');
	try {
		const result = await authRequest('password-reset/request', {
			method: 'POST',
			body: { email: resetRequestEmail.value.trim() }
		});
		showMessage(authMessage, result.message);
	} catch (error) {
		console.error('Could not request a password reset:', error);
		showMessage(authMessage, error instanceof Error ? error.message : 'Could not request a password reset.', true);
	} finally {
		submit.disabled = false;
	}
});

passwordResetForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const submit = passwordResetForm.querySelector('button[type="submit"]');
	submit.disabled = true;
	showMessage(authMessage, '');
	if (resetNewPassword.value !== resetConfirmPassword.value) {
		showMessage(authMessage, 'The passwords do not match.', true);
		submit.disabled = false;
		return;
	}
	try {
		const result = await authRequest('password-reset/complete', {
			method: 'POST',
			body: { token: resetToken, password: resetNewPassword.value }
		});
		resetToken = '';
		passwordResetForm.reset();
		mode = 'sign_in';
		clearResetTokenFromUrl();
		renderAuth();
		showMessage(authMessage, result.message);
	} catch (error) {
		console.error('Could not reset the password:', error);
		showMessage(authMessage, error instanceof Error ? error.message : 'Could not reset your password.', true);
	} finally {
		submit.disabled = false;
	}
});

authForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	authSubmit.disabled = true;
	authModeToggle.disabled = true;
	showMessage(authMessage, '');
	const email = authForm.elements.email.value.trim();
	const password = authPassword.value;
	try {
		if (mode === 'sign_up') {
			const result = await authRequest('signup', {
				method: 'POST',
				body: { email, password }
			});
			authForm.reset();
			mode = 'sign_in';
			renderAuth();
			showMessage(authMessage, result.message);
			return;
		}

		const result = await authRequest('login', {
			method: 'POST',
			body: { email, password }
		});
		updateCurrentUser(result.user);
		authForm.reset();
		renderAuth();
		authDialog.close();
	} catch (error) {
		console.error('Email sign-in failed:', error);
		showMessage(authMessage, error instanceof Error ? error.message : 'Sign-in failed. Please try again.', true);
	} finally {
		authSubmit.disabled = false;
		authModeToggle.disabled = false;
	}
});

document.querySelector('#auth-sign-out').addEventListener('click', async () => {
	const button = document.querySelector('#auth-sign-out');
	button.disabled = true;
	try {
		await authRequest('logout', { method: 'POST', body: {} });
		updateCurrentUser(null);
		authForm.reset();
		showMessage(authMessage, 'You have signed out.');
	} catch (error) {
		console.error('Could not sign out:', error);
		showMessage(authMessage, error instanceof Error ? error.message : 'Could not sign out. Please try again.', true);
	} finally {
		button.disabled = false;
	}
});

loadCurrentUser();
