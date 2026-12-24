import { formatMoney } from './money.js';
const fulfillmentLabels = {
	received: 'New order',
	preparing: 'Preparing',
	out_for_delivery: 'Out for delivery',
	delivered: 'Delivered',
	cancelled: 'Cancelled'
};
const fulfillmentTones = { received: 'new', preparing: 'warn', out_for_delivery: 'info', delivered: 'ok', cancelled: 'danger' };
const nextStep = {
	received: { status: 'preparing', label: 'Start preparing' },
	preparing: { status: 'out_for_delivery', label: 'Send out for delivery' },
	out_for_delivery: { status: 'delivered', label: 'Mark delivered' }
};
const paymentLabels = {
	created: ['Awaiting payment', 'warn'],
	pay_on_delivery: ['Pay on delivery', 'warn'],
	completed: ['Paid', 'ok'],
	partially_refunded: ['Partly refunded', 'warn'],
	refunded: ['Refunded', 'danger'],
	reversed: ['Payment reversed', 'danger']
};

const state = { view: 'active', orders: [], paidOrders: new Map(), menu: [], currency: 'NGN', confirmingCancel: null, newOrderIds: new Set() };
const ordersElement = document.querySelector('#orders');
const toastElement = document.querySelector('#toast');
const liveStatus = document.querySelector('#live-status');
let toastTimer = 0;

try {
	if (JSON.parse(localStorage.getItem('food4u-theme')) === 'dark') document.documentElement.dataset.theme = 'dark';
} catch {
	// Theme preference is optional.
}

function h(tag, props = {}, ...children) {
	const element = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (value === undefined || value === null || value === false) continue;
		if (key === 'className') element.className = value;
		else if (key === 'dataset') Object.assign(element.dataset, value);
		else if (key.startsWith('on')) element.addEventListener(key.slice(2).toLowerCase(), value);
		else element.setAttribute(key, value === true ? '' : value);
	}
	element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
	return element;
}

function showToast(message) {
	window.clearTimeout(toastTimer);
	toastElement.textContent = message;
	toastElement.classList.add('is-visible');
	toastTimer = window.setTimeout(() => toastElement.classList.remove('is-visible'), 3200);
}

const money = (amount, currency = state.currency) => formatMoney(amount, currency);

function timeAgo(isoDate) {
	const seconds = Math.round((Date.now() - new Date(isoDate).valueOf()) / 1000);
	if (!Number.isFinite(seconds)) return '';
	if (seconds < 60) return 'just now';
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} h ago`;
	return new Date(isoDate).toLocaleDateString();
}

async function api(path, { method = 'GET', body } = {}) {
	const response = await fetch(path, {
		method,
		headers: body ? { 'Content-Type': 'application/json' } : {},
		...(body ? { body: JSON.stringify(body) } : {})
	});
	const result = await response.json().catch(() => ({}));
	if (!response.ok) {
		const error = new Error(result.error || `Request failed (${response.status}).`);
		error.status = response.status;
		throw error;
	}
	return result;
}

function showGate(title, message, showSignIn) {
	document.querySelector('#gate').hidden = false;
	document.querySelector('#gate-title').textContent = title;
	document.querySelector('#gate-message').replaceChildren(...message);
	document.querySelector('#gate-action').hidden = !showSignIn;
	liveStatus.hidden = true;
}

function matchesView(order) {
	const paid = Boolean(order.fulfillment);
	if (state.view === 'active') return paid && !['delivered', 'cancelled'].includes(order.fulfillment);
	if (state.view === 'paid') return paid;
	if (state.view === 'unpaid') return order.status === 'created';
	return true;
}

function renderStats() {
	const counts = { received: 0, preparing: 0, out_for_delivery: 0, delivered_today: 0 };
	const today = new Date().toDateString();
	for (const order of state.paidOrders.values()) {
		if (order.fulfillment in counts) counts[order.fulfillment] += 1;
		const deliveredAt = order.fulfillmentHistory?.findLast?.((entry) => entry.status === 'delivered')?.at;
		if (order.fulfillment === 'delivered' && deliveredAt && new Date(deliveredAt).toDateString() === today) {
			counts.delivered_today += 1;
		}
	}
	for (const [key, value] of Object.entries(counts)) {
		document.querySelector(`[data-stat="${key}"]`).textContent = String(value);
	}
}

async function updateFulfillment(order, fulfillment, button) {
	button.disabled = true;
	try {
		const { order: updated } = await api(`/api/admin/orders/${order.id}`, { method: 'PATCH', body: { fulfillment } });
		state.confirmingCancel = null;
		upsertOrder(updated);
		showToast(`Order #${shortId(order.id)} · ${fulfillmentLabels[fulfillment]}`);
	} catch (error) {
		button.disabled = false;
		showToast(error.message);
	}
}

const shortId = (id) => id.slice(0, 6).toUpperCase();

function orderCard(order) {
	const [paymentLabel, paymentTone] = paymentLabels[order.status] ?? [order.status, ''];
	const step = nextStep[order.fulfillment];
	const actions = h('div', { className: 'actions' });
	if (step) {
		actions.append(h('button', {
			className: 'button',
			type: 'button',
			onClick: (event) => updateFulfillment(order, step.status, event.currentTarget)
		}, step.label));
	}
	if (order.fulfillment && !['delivered', 'cancelled'].includes(order.fulfillment)) {
		if (state.confirmingCancel === order.id) {
			actions.append(h('div', { className: 'confirm', role: 'group', 'aria-label': 'Confirm cancellation' },
				h('span', {}, 'Cancel this order? Refund it in PayPal.'),
				h('button', {
					className: 'button danger',
					type: 'button',
					onClick: (event) => updateFulfillment(order, 'cancelled', event.currentTarget)
				}, 'Yes, cancel'),
				h('button', {
					className: 'button secondary',
					type: 'button',
					onClick: () => { state.confirmingCancel = null; renderOrders(); }
				}, 'Keep')));
		} else {
			actions.append(h('button', {
				className: 'button secondary',
				type: 'button',
				onClick: () => { state.confirmingCancel = order.id; renderOrders(); }
			}, 'Cancel order'));
		}
	}

	return h('article', {
		className: `order-card${state.newOrderIds.has(order.id) ? ' is-new' : ''}`,
		'aria-label': `Order ${shortId(order.id)}`
	},
	h('div', { className: 'order-top' },
		h('div', {},
			h('div', { className: 'order-id' }, `#${shortId(order.id)}`),
			h('div', { className: 'order-time', title: new Date(order.createdAt).toLocaleString() },
				timeAgo(order.createdAt),
				order.estimatedDeliveryAt ? ` · due ${new Date(order.estimatedDeliveryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '')),
		h('div', { className: 'order-total' }, money(order.total, order.currency))),
	h('div', { className: 'chips' },
		order.fulfillment ? h('span', { className: 'chip', dataset: { tone: fulfillmentTones[order.fulfillment] } }, fulfillmentLabels[order.fulfillment]) : null,
		h('span', { className: 'chip', dataset: { tone: paymentTone } }, paymentLabel)),
	h('div', { className: 'customer' },
		h('strong', {}, order.customer.name || 'Customer'),
		order.customer.phone ? h('a', { href: `tel:${order.customer.phone.replace(/[^\d+]/g, '')}`, className: 'phone' }, order.customer.phone) : null,
		order.customer.email ? h('span', {}, order.customer.email) : null,
		h('span', {}, order.customer.address || 'No delivery address yet'),
		order.customer.notes ? h('span', { className: 'notes' }, `Note: ${order.customer.notes}`) : null),
	h('ul', { className: 'items' }, order.items.map((item) => h('li', {},
		h('span', {}, `${item.quantity} × ${item.name}`,
			item.extras?.length ? h('span', { className: 'extras' }, item.extras.map((extra) => extra.name).join(' · ')) : null),
		h('span', {}, money(item.unitPrice * item.quantity, order.currency))))),
	h('div', { className: 'totals' },
		h('div', {}, h('span', {}, 'Subtotal'), h('span', {}, money(order.subtotal, order.currency))),
		order.promoCode ? h('div', { className: 'discount' }, h('span', {}, `Promo ${order.promoCode}`),
			h('span', {}, order.discount ? `-${money(order.discount, order.currency)}` : 'Free delivery')) : null,
		order.deliveryFee ? h('div', {}, h('span', {}, 'Delivery'), h('span', {}, money(order.deliveryFee, order.currency))) : null,
		order.tax ? h('div', {}, h('span', {}, 'Tax'), h('span', {}, money(order.tax, order.currency))) : null),
	actions.childElementCount ? actions : null);
}

function renderOrders() {
	const labels = { active: 'active', paid: 'paid', unpaid: 'unpaid', all: '' };
	const count = state.orders.length;
	document.querySelector('#orders-summary').textContent = `${count} ${labels[state.view]} ${count === 1 ? 'order' : 'orders'}`.replace(/\s+/g, ' ');
	if (count === 0) {
		ordersElement.replaceChildren(h('p', { className: 'empty' },
			state.view === 'active' ? 'No active orders. New paid orders appear here automatically.' : 'No orders to show.'));
	} else {
		ordersElement.replaceChildren(...state.orders.map(orderCard));
	}
	renderStats();
}

function upsertOrder(order) {
	if (order.fulfillment) state.paidOrders.set(order.id, order);
	const index = state.orders.findIndex((entry) => entry.id === order.id);
	const isNew = index < 0;
	if (matchesView(order)) {
		if (isNew) state.orders.unshift(order);
		else state.orders[index] = order;
	} else if (!isNew) {
		state.orders.splice(index, 1);
	}
	renderOrders();
	return isNew;
}

async function loadOrders() {
	document.querySelector('#orders-summary').textContent = 'Loading orders…';
	const { orders } = await api(`/api/admin/orders?view=${state.view}`);
	state.orders = orders;
	renderOrders();
}

let audioContext = null;
let soundOn = true;
try { soundOn = localStorage.getItem('food4u-admin-sound') !== 'off'; } catch { /* default on */ }

// A short two-note chime made with the Web Audio API, so no sound file is needed.
function playChime() {
	if (!soundOn) return;
	try {
		audioContext ??= new AudioContext();
		const now = audioContext.currentTime;
		for (const [index, frequency] of [880, 1318.5].entries()) {
			const oscillator = audioContext.createOscillator();
			const gain = audioContext.createGain();
			oscillator.type = 'sine';
			oscillator.frequency.value = frequency;
			gain.gain.setValueAtTime(0.0001, now + index * 0.18);
			gain.gain.exponentialRampToValueAtTime(0.25, now + index * 0.18 + 0.02);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.18 + 0.5);
			oscillator.connect(gain).connect(audioContext.destination);
			oscillator.start(now + index * 0.18);
			oscillator.stop(now + index * 0.18 + 0.55);
		}
	} catch {
		// Sound is a nice-to-have; browsers may block it until the page is clicked.
	}
}

function setupSoundToggle() {
	const button = document.querySelector('#sound-toggle');
	const render = () => {
		button.textContent = soundOn ? '🔔 Sound on' : '🔕 Sound off';
		button.setAttribute('aria-pressed', String(soundOn));
	};
	button.hidden = false;
	render();
	button.addEventListener('click', () => {
		soundOn = !soundOn;
		try { localStorage.setItem('food4u-admin-sound', soundOn ? 'on' : 'off'); } catch { /* optional */ }
		render();
		if (soundOn) playChime();
	});
}

function connectLiveUpdates() {
	const events = new EventSource('/api/admin/events');
	events.addEventListener('open', () => {
		liveStatus.dataset.state = 'live';
		liveStatus.textContent = 'Live';
	});
	events.addEventListener('error', () => {
		if (events.readyState === EventSource.CLOSED) {
			liveStatus.dataset.state = 'off';
			liveStatus.textContent = 'Live updates stopped · refresh the page';
		} else {
			liveStatus.dataset.state = 'reconnecting';
			liveStatus.textContent = 'Reconnecting…';
		}
	});
	events.addEventListener('order', (event) => {
		let order;
		try { order = JSON.parse(event.data); } catch { return; }
		const known = state.orders.some((entry) => entry.id === order.id);
		if (!known && order.fulfillment === 'received') {
			playChime();
			state.newOrderIds.add(order.id);
			window.setTimeout(() => state.newOrderIds.delete(order.id), 5000);
			showToast(`New order from ${order.customer.name || 'a customer'} · ${money(order.total, order.currency)}`);
			document.title = '(New order) Food 4 U — Kitchen dashboard';
		}
		upsertOrder(order);
	});
}

function menuRow(product) {
	const priceInput = h('input', {
		type: 'number',
		inputmode: 'decimal',
		min: '0.50',
		max: '10000000',
		step: '0.01',
		value: String(product.price),
		'aria-label': `Price for ${product.name}`
	});
	const availableInput = h('input', { type: 'checkbox', 'aria-label': `${product.name} is on the menu` });
	availableInput.checked = product.available;
	const availabilityText = h('span', {}, product.available ? 'Available' : 'Hidden');
	const status = h('span', { className: 'row-status', role: 'status' });
	const save = h('button', { className: 'button', type: 'button', disabled: true }, 'Save');
	const row = h('tr', { className: product.available ? '' : 'is-unavailable' },
		h('td', {}, h('div', { className: 'dish' },
			h('img', { src: product.image, alt: '', loading: 'lazy' }),
			h('div', {}, h('strong', {}, product.name), h('span', {}, product.category)))),
		h('td', {},
			h('label', { className: 'price-input' }, h('span', { 'aria-hidden': 'true' }, state.currency), priceInput),
			product.price !== product.basePrice ? h('div', { className: 'base-price' }, `Menu default ${money(product.basePrice)}`) : null),
		h('td', {}, h('label', { className: 'switch' }, availableInput, h('span', { className: 'switch-track', 'aria-hidden': 'true' }), availabilityText)),
		h('td', {}, h('div', { className: 'actions' }, save, status)));

	const isDirty = () => Number(priceInput.value) !== product.price || availableInput.checked !== product.available;
	const refresh = () => {
		save.disabled = !isDirty();
		availabilityText.textContent = availableInput.checked ? 'Available' : 'Hidden';
		status.textContent = '';
	};
	priceInput.addEventListener('input', refresh);
	availableInput.addEventListener('change', refresh);
	save.addEventListener('click', async () => {
		const price = Math.round(Number(priceInput.value) * 100) / 100;
		if (!Number.isFinite(price) || price < 0.5 || price > 1000) {
			status.textContent = 'Enter a price from 0.50 to 1000.';
			status.dataset.error = 'true';
			return;
		}
		save.disabled = true;
		status.dataset.error = 'false';
		status.textContent = 'Saving…';
		try {
			const { product: updated } = await api(`/api/admin/menu/${product.id}`, {
				method: 'PATCH',
				body: { price, available: availableInput.checked }
			});
			const index = state.menu.findIndex((entry) => entry.id === updated.id);
			state.menu[index] = updated;
			const replacement = menuRow(updated);
			row.replaceWith(replacement);
			replacement.querySelector('.row-status').textContent = 'Saved';
		} catch (error) {
			save.disabled = false;
			status.dataset.error = 'true';
			status.textContent = error.message;
		}
	});
	return row;
}

async function loadMenu() {
	const { menu, currency } = await api('/api/admin/menu');
	state.menu = menu;
	state.currency = currency;
	document.querySelector('#menu-rows').replaceChildren(...menu.map(menuRow));
}

function promoRow(promo) {
	const activeInput = h('input', { type: 'checkbox', 'aria-label': `${promo.code} can be used` });
	activeInput.checked = promo.active;
	const activeText = h('span', {}, promo.active ? 'On' : 'Paused');
	const expired = promo.expiresAt && new Date(promo.expiresAt) <= new Date();
	const usedUp = promo.maxUses !== null && promo.uses >= promo.maxUses;
	activeInput.addEventListener('change', async () => {
		activeInput.disabled = true;
		try {
			const { promo: updated } = await api(`/api/admin/promos/${encodeURIComponent(promo.code)}`, {
				method: 'PATCH', body: { active: activeInput.checked }
			});
			row.replaceWith(promoRow(updated));
			showToast(`${updated.code} ${updated.active ? 'is on' : 'is paused'}`);
		} catch (error) {
			activeInput.checked = !activeInput.checked;
			activeInput.disabled = false;
			showToast(error.message);
		}
	});
	let confirming = false;
	const remove = h('button', { className: 'button secondary', type: 'button' }, 'Delete');
	remove.addEventListener('click', async () => {
		if (!confirming) {
			confirming = true;
			remove.textContent = 'Confirm delete';
			remove.className = 'button danger';
			return;
		}
		remove.disabled = true;
		try {
			await api(`/api/admin/promos/${encodeURIComponent(promo.code)}`, { method: 'DELETE' });
			row.remove();
			showToast(`${promo.code} deleted`);
			if (!document.querySelector('#promo-rows').childElementCount) renderPromos([]);
		} catch (error) {
			remove.disabled = false;
			showToast(error.message);
		}
	});
	remove.addEventListener('blur', () => {
		confirming = false;
		remove.textContent = 'Delete';
		remove.className = 'button secondary';
	});
	const row = h('tr', { className: promo.active && !expired && !usedUp ? '' : 'is-unavailable' },
		h('td', {}, h('span', { className: 'promo-code' }, promo.code)),
		h('td', {}, promo.description,
			promo.minSubtotal > 0 ? h('span', { className: 'promo-note' }, `Orders over ${money(promo.minSubtotal)}`) : null),
		h('td', {}, promo.maxUses === null ? `${promo.uses}` : `${promo.uses} of ${promo.maxUses}`,
			usedUp ? h('span', { className: 'promo-note' }, 'All used') : null),
		h('td', {}, promo.expiresAt ? new Date(promo.expiresAt).toLocaleDateString() : 'Never',
			expired ? h('span', { className: 'promo-note' }, 'Expired') : null),
		h('td', {}, h('label', { className: 'switch' }, activeInput, h('span', { className: 'switch-track', 'aria-hidden': 'true' }), activeText)),
		h('td', {}, remove));
	return row;
}

function renderPromos(promos) {
	const rows = document.querySelector('#promo-rows');
	if (promos.length === 0) {
		rows.replaceChildren(h('tr', {}, h('td', { colspan: '6', className: 'empty' }, 'No promo codes yet. Create one above.')));
		return;
	}
	rows.replaceChildren(...promos.map(promoRow));
}

async function loadPromos() {
	const { promos, currency } = await api('/api/admin/promos');
	state.currency = currency;
	renderPromos(promos);
}

function setupPromoForm() {
	const form = document.querySelector('#promo-form');
	const kind = form.elements.kind;
	const amount = form.elements.amount;
	const error = document.querySelector('#promo-form-error');
	const syncAmount = () => {
		const percent = kind.value === 'percent';
		document.querySelector('#promo-amount-field').hidden = kind.value === 'free_delivery';
		amount.required = kind.value !== 'free_delivery';
		document.querySelector('#promo-amount-label').textContent = percent ? 'Percent' : `Amount (${state.currency})`;
		amount.min = percent ? '1' : '0.01';
		amount.max = percent ? '100' : '10000000';
		amount.step = percent ? '1' : '0.01';
	};
	kind.addEventListener('change', syncAmount);
	syncAmount();
	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		error.textContent = '';
		const button = form.querySelector('button[type="submit"]');
		const optionalNumber = (input) => input.value.trim() === '' ? null : Number(input.value);
		const expires = form.elements.expires.value;
		const body = {
			code: form.elements.code.value.trim().toUpperCase(),
			kind: kind.value,
			...(kind.value === 'free_delivery' ? {} : { amount: Number(amount.value) }),
			minSubtotal: optionalNumber(form.elements.minSubtotal) ?? 0,
			maxUses: optionalNumber(form.elements.maxUses),
			// The code works until the end of the chosen day in the shop's time zone.
			...(expires ? { expiresAt: new Date(`${expires}T23:59:59.999`).toISOString() } : {})
		};
		button.disabled = true;
		try {
			const { promo } = await api('/api/admin/promos', { method: 'POST', body });
			form.reset();
			syncAmount();
			showToast(`${promo.code} created · ${promo.description}`);
			await loadPromos();
		} catch (requestError) {
			error.textContent = requestError.message;
		} finally {
			button.disabled = false;
		}
	});
}

function selectTab(name) {
	for (const tab of ['orders', 'menu', 'promos']) {
		document.querySelector(`#tab-${tab}`).setAttribute('aria-selected', String(tab === name));
		document.querySelector(`#panel-${tab}`).hidden = tab !== name;
	}
	if (name === 'menu') void loadMenu().catch((error) => showToast(error.message));
	if (name === 'promos') void loadPromos().catch((error) => showToast(error.message));
}

async function start() {
	try {
		const { user } = await api('/api/auth/me');
		if (!user.isAdmin) {
			const code = h('code', {}, 'ADMIN_EMAILS');
			showGate('Admin access required', [`${user.email} is not an admin account. Add it to `, code, ' in the server settings, then restart the API.'], false);
			return;
		}
	} catch (error) {
		if (error.status === 401) {
			showGate('Sign in to continue', ['Sign in on the storefront with an admin account, then come back to this page.'], true);
		} else if (error.status === 503) {
			showGate('Dashboard unavailable', ['Accounts are turned off on this server, so the dashboard is unavailable.'], false);
		} else {
			showGate('Could not reach the server', [error.message], false);
		}
		return;
	}

	document.querySelector('#gate').hidden = true;
	document.querySelector('#tabs').hidden = false;
	document.querySelector('#panel-orders').hidden = false;
	document.querySelector('#tab-orders').addEventListener('click', () => selectTab('orders'));
	document.querySelector('#tab-menu').addEventListener('click', () => selectTab('menu'));
	document.querySelector('#tab-promos').addEventListener('click', () => selectTab('promos'));
	setupPromoForm();
	document.querySelectorAll('[data-view]').forEach((button) => {
		button.addEventListener('click', () => {
			state.view = button.dataset.view;
			state.confirmingCancel = null;
			document.querySelectorAll('[data-view]').forEach((entry) => entry.setAttribute('aria-pressed', String(entry === button)));
			void loadOrders().catch((error) => showToast(error.message));
		});
	});
	window.addEventListener('focus', () => { document.title = 'Food 4 U — Kitchen dashboard'; });
	setupSoundToggle();
	window.setInterval(renderOrders, 60_000);
	try {
		const [{ orders: paidOrders }] = await Promise.all([api('/api/admin/orders?view=paid'), loadOrders()]);
		for (const order of paidOrders) state.paidOrders.set(order.id, order);
		renderStats();
	} catch (error) {
		showToast(error.message);
	}
	connectLiveUpdates();
}

void start();
