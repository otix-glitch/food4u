import { formatMoney } from './money.js';
// Live order tracking: the illustrated tracking dialog, the floating "track your order" pill,
// and the live connection that keeps both up to date.

const storageKey = 'food4u-tracked-orders-v1';
const steps = [
	{ status: 'received', label: 'Order received' },
	{ status: 'preparing', label: 'Kitchen is preparing your food' },
	{ status: 'out_for_delivery', label: 'Rider is on the way' },
	{ status: 'delivered', label: 'Delivered' }
];
const headlines = {
	received: 'The kitchen has your order',
	preparing: 'Your food is being prepared',
	out_for_delivery: 'Your rider is on the way!',
	delivered: 'Delivered · enjoy your meal!',
	cancelled: 'This order was cancelled'
};
const pillLabels = {
	received: 'Order received',
	preparing: 'Being prepared',
	out_for_delivery: 'Rider on the way',
	delivered: 'Delivered',
	cancelled: 'Order cancelled'
};
const sceneLabels = {
	received: 'Illustration: your receipt with a confirmation tick next to a Food 4 U bag.',
	preparing: 'Illustration: a chef stirring a steaming pot on the stove.',
	out_for_delivery: 'Illustration: a rider on an orange scooter carrying a Food 4 U delivery box down the street.',
	delivered: 'Illustration: your Food 4 U bag waiting at your front door.',
	cancelled: 'Illustration: a cancelled receipt.'
};
const finalStages = new Set(['delivered', 'cancelled']);

const dialog = document.querySelector('#tracking-dialog');
const pill = document.querySelector('#track-pill');
const whatsappLink = document.querySelector('#tracking-whatsapp');
let whatsappNumber = null;
fetch('/api/config')
	.then((response) => (response.ok ? response.json() : null))
	.then((config) => {
		whatsappNumber = typeof config?.whatsappNumber === 'string' ? config.whatsappNumber : null;
		if (current.order) renderWhatsapp(current.order);
	})
	.catch(() => { /* Without the shop's number the WhatsApp button stays hidden. */ });
const scene = document.querySelector('#tracking-scene');
const liveStatus = document.querySelector('#tracking-live');
const current = { ref: null, order: null, events: null, stage: '' };

/* ---------- Illustrations (static, trusted markup) ---------- */

function skyline(offset) {
	const buildings = [[10, 70, 50], [68, 95, 40], [116, 60, 60], [184, 85, 45], [237, 50, 55], [300, 80, 42], [350, 65, 46]];
	return buildings.map(([x, height, width]) => {
		const left = x + offset;
		const top = 150 - height;
		const windows = [];
		for (let y = top + 10; y < 140; y += 18) {
			for (let wx = left + 8; wx < left + width - 10; wx += 14) windows.push(`<rect x="${wx}" y="${y}" width="6" height="8" rx="1" class="sc-cream"/>`);
		}
		return `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="3" class="sc-sky-shape"/>${windows.join('')}`;
	}).join('');
}

function wheel(cx, cy) {
	return `<g class="sc-wheel"><circle cx="${cx}" cy="${cy}" r="18" class="sc-ink"/><circle cx="${cx}" cy="${cy}" r="9" class="sc-steel"/>`
		+ `<rect x="${cx - 1.5}" y="${cy - 15}" width="3" height="30" class="sc-ink"/><rect x="${cx - 15}" y="${cy - 1.5}" width="30" height="3" class="sc-ink"/></g>`;
}

const scenes = {
	received: `<svg viewBox="0 0 400 200" class="sc-anim" aria-hidden="true">
		<circle cx="70" cy="40" r="26" class="sc-sky-shape"/><circle cx="345" cy="160" r="34" class="sc-sky-shape"/>
		<path d="M150 26h100v126l-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8z" class="sc-white"/>
		<rect x="166" y="44" width="56" height="8" rx="4" class="sc-orange"/>
		<rect x="166" y="66" width="68" height="6" rx="3" class="sc-sky-shape"/><rect x="166" y="80" width="52" height="6" rx="3" class="sc-sky-shape"/>
		<rect x="166" y="94" width="62" height="6" rx="3" class="sc-sky-shape"/><rect x="166" y="116" width="68" height="8" rx="4" class="sc-ink"/>
		<path d="M84 100h52l6 58H78z" class="sc-orange-dark"/><path d="M98 100v-10a12 12 0 0 1 24 0v10" fill="none" stroke="#7c2d12" stroke-width="5" stroke-linecap="round"/>
		<text x="110" y="138" text-anchor="middle" font-family="Poppins, sans-serif" font-size="15" font-weight="800" class="sc-white">F4U</text>
		<circle cx="262" cy="58" r="26" class="sc-ring" fill="none" stroke="#16a34a" stroke-width="4"/>
		<g class="sc-pop"><circle cx="262" cy="58" r="24" class="sc-green"/><path d="M251 58l8 8 15-16" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></g>
	</svg>`,
	preparing: `<svg viewBox="0 0 400 200" class="sc-anim" aria-hidden="true">
		<rect x="30" y="40" width="80" height="8" rx="4" class="sc-sky-shape"/><circle cx="48" cy="32" r="8" class="sc-orange"/><circle cx="68" cy="30" r="10" class="sc-green"/><rect x="82" y="22" width="16" height="18" rx="4" class="sc-cream"/>
		<rect x="0" y="146" width="400" height="10" class="sc-steel"/><rect x="0" y="156" width="400" height="44" class="sc-orange-dark"/>
		<rect x="60" y="166" width="70" height="26" rx="4" fill="#9a3412"/><rect x="270" y="166" width="70" height="26" rx="4" fill="#9a3412"/>
		<g transform="translate(176 140)"><path d="M-9 0Q-7-14 0-24Q7-14 9 0Z" class="sc-orange sc-flicker"/></g>
		<g transform="translate(200 140)"><path d="M-10 0Q-8-16 0-28Q8-16 10 0Z" fill="#facc15" class="sc-flicker"/></g>
		<g transform="translate(224 140)"><path d="M-9 0Q-7-14 0-24Q7-14 9 0Z" class="sc-orange sc-flicker"/></g>
		<rect x="160" y="140" width="80" height="6" rx="3" class="sc-ink"/>
		<g transform="translate(0 -24)">
		<g class="sc-stir"><path d="M214 96L238 36" class="sc-line" stroke="#92400e"/><ellipse cx="238" cy="34" rx="6" ry="9" fill="#92400e" transform="rotate(22 238 34)"/></g>
		<path d="M146 96h108l-8 40q-2 8-10 8h-72q-8 0-10-8z" class="sc-steel"/><rect x="140" y="88" width="120" height="10" rx="5" class="sc-ink"/>
		<rect x="128" y="102" width="20" height="8" rx="4" class="sc-ink"/><rect x="252" y="102" width="20" height="8" rx="4" class="sc-ink"/>
		<g><path d="M176 80q-8-10 0-20t0-20" class="sc-steam sc-rise"/><path d="M200 78q-8-10 0-20t0-20" class="sc-steam sc-rise"/><path d="M224 80q-8-10 0-20t0-20" class="sc-steam sc-rise"/></g>
		</g>
		<rect x="300" y="96" width="60" height="54" rx="22" class="sc-white"/><circle cx="330" cy="80" r="15" class="sc-skin"/>
		<path d="M323 84q7 6 14 0" fill="none" stroke="#3f2a14" stroke-width="2.5" stroke-linecap="round"/><circle cx="324" cy="77" r="2" class="sc-ink"/><circle cx="336" cy="77" r="2" class="sc-ink"/>
		<circle cx="318" cy="56" r="10" class="sc-white"/><circle cx="330" cy="50" r="12" class="sc-white"/><circle cx="342" cy="56" r="10" class="sc-white"/><rect x="316" y="56" width="28" height="12" rx="3" class="sc-white"/>
		<path d="M306 110L274 84" stroke="#ffffff" stroke-width="10" stroke-linecap="round"/><circle cx="272" cy="82" r="5" class="sc-skin"/>
	</svg>`,
	out_for_delivery: `<svg viewBox="0 0 400 200" class="sc-anim" aria-hidden="true">
		<circle cx="335" cy="42" r="20" fill="#fde68a"/>
		<g class="sc-scroll-slow">${skyline(0)}${skyline(400)}</g>
		<rect x="0" y="150" width="400" height="50" class="sc-road"/>
		<g class="sc-scroll-fast">${Array.from({ length: 16 }, (_, index) => `<rect x="${index * 50}" y="174" width="26" height="5" rx="2" class="sc-white"/>`).join('')}</g>
		<g><rect x="70" y="104" width="34" height="4" rx="2" class="sc-white sc-speed"/><rect x="58" y="118" width="40" height="4" rx="2" class="sc-white sc-speed"/><rect x="74" y="132" width="30" height="4" rx="2" class="sc-white sc-speed"/></g>
		<g class="sc-bob">
			<path d="M118 132q0-30 30-32h46q10 0 10 10v22z" class="sc-orange"/>
			<rect x="196" y="124" width="46" height="10" rx="4" class="sc-orange-dark"/>
			<path d="M236 136l12-46q3-8 11-6l3 1-10 51z" class="sc-orange"/>
			<path d="M228 144q22-28 44 0z" class="sc-orange-dark"/>
			<path d="M257 88l-6 54" class="sc-line"/><path d="M256 88l-2-12M246 78l18-5" class="sc-line"/>
			<circle cx="266" cy="98" r="5" fill="#fef08a"/>
			<rect x="150" y="94" width="48" height="9" rx="4" class="sc-ink"/>
			<rect x="104" y="54" width="56" height="46" rx="7" class="sc-orange-dark"/><rect x="101" y="49" width="62" height="9" rx="4" class="sc-orange"/>
			<text x="132" y="84" text-anchor="middle" font-family="Poppins, sans-serif" font-size="15" font-weight="800" class="sc-white">F4U</text>
			<path d="M180 98l34 4 8 22" fill="none" stroke="#1e3a8a" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
			<rect x="214" y="121" width="18" height="8" rx="3" class="sc-ink"/>
			<path d="M172 100q-3-30 18-41l16 6q-9 18-10 37z" fill="#fb923c"/>
			<path d="M198 68l26 10 22-1" fill="none" stroke="#fb923c" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
			<circle cx="247" cy="77" r="4.5" class="sc-skin"/>
			<circle cx="200" cy="46" r="12" class="sc-skin"/>
			<path d="M186 47a14 14 0 0 1 28-3l1 5h-29z" class="sc-orange-dark"/><rect x="204" y="42" width="12" height="5" rx="2" class="sc-glass"/>
			${wheel(152, 144)}${wheel(250, 144)}
		</g>
	</svg>`,
	delivered: `<svg viewBox="0 0 400 200" class="sc-anim" aria-hidden="true">
		<g><rect x="70" y="30" width="6" height="10" rx="1" class="sc-orange sc-confetti"/><rect x="110" y="20" width="6" height="10" rx="1" class="sc-green sc-confetti"/><rect x="300" y="24" width="6" height="10" rx="1" class="sc-orange sc-confetti"/><rect x="340" y="40" width="6" height="10" rx="1" fill="#facc15" class="sc-confetti"/><rect x="250" y="16" width="6" height="10" rx="1" class="sc-green sc-confetti"/><rect x="150" y="12" width="6" height="10" rx="1" fill="#facc15" class="sc-confetti"/></g>
		<rect x="0" y="160" width="400" height="40" fill="#86efac"/>
		<rect x="120" y="82" width="160" height="80" class="sc-cream"/>
		<path d="M104 86L200 32l96 54z" class="sc-orange-dark"/>
		<rect x="186" y="112" width="34" height="50" rx="3" class="sc-orange"/><circle cx="212" cy="138" r="3" class="sc-cream"/>
		<rect x="136" y="100" width="34" height="28" rx="3" class="sc-glass"/><rect x="236" y="100" width="34" height="28" rx="3" class="sc-glass"/>
		<rect x="152" y="100" width="2" height="28" class="sc-cream"/><rect x="252" y="100" width="2" height="28" class="sc-cream"/>
		<rect x="176" y="160" width="54" height="6" rx="2" class="sc-steel"/>
		<path d="M226 136h28l4 26h-36z" class="sc-orange-dark"/><path d="M233 136v-5a7 7 0 0 1 14 0v5" fill="none" stroke="#7c2d12" stroke-width="3" stroke-linecap="round"/>
		<text x="240" y="155" text-anchor="middle" font-family="Poppins, sans-serif" font-size="9" font-weight="800" class="sc-white">F4U</text>
		<circle cx="330" cy="92" r="26" class="sc-ring" fill="none" stroke="#16a34a" stroke-width="4"/>
		<g class="sc-pop"><circle cx="330" cy="92" r="24" class="sc-green"/><path d="M319 92l8 8 15-16" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></g>
	</svg>`,
	cancelled: `<svg viewBox="0 0 400 200" class="sc-anim" aria-hidden="true">
		<path d="M150 26h100v126l-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8-10-8-10 8z" class="sc-white"/>
		<rect x="166" y="48" width="68" height="6" rx="3" class="sc-sky-shape"/><rect x="166" y="64" width="52" height="6" rx="3" class="sc-sky-shape"/><rect x="166" y="80" width="62" height="6" rx="3" class="sc-sky-shape"/>
		<g class="sc-pop"><circle cx="262" cy="58" r="24" fill="#dc2626"/><path d="M252 48l20 20M272 48l-20 20" stroke="#fff" stroke-width="6" stroke-linecap="round"/></g>
	</svg>`
};

/* ---------- Helpers ---------- */

const shortId = (id) => id.slice(0, 6).toUpperCase();
const money = (amount, currency) => formatMoney(amount, currency);
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const stageOf = (order) => (['refunded', 'reversed'].includes(order.status) ? 'cancelled' : order.fulfillment || 'received');
const isFinal = (order) => finalStages.has(stageOf(order));

function loadRefs() {
	try {
		const refs = JSON.parse(localStorage.getItem(storageKey));
		return Array.isArray(refs) ? refs.filter((ref) => typeof ref?.orderId === 'string') : [];
	} catch {
		return [];
	}
}

function saveRefs(refs) {
	try {
		localStorage.setItem(storageKey, JSON.stringify(refs.slice(0, 5)));
	} catch {
		// Tracking still works for this visit without storage.
	}
}

function rememberRef(ref) {
	saveRefs([ref, ...loadRefs().filter((entry) => entry.orderId !== ref.orderId)]);
}

function forgetRef(orderId) {
	saveRefs(loadRefs().filter((entry) => entry.orderId !== orderId));
}

function orderUrl(ref, suffix = '') {
	const query = ref.trackingToken ? `?${new URLSearchParams({ token: ref.trackingToken })}` : '';
	return `/api/orders/${encodeURIComponent(ref.orderId)}${suffix}${query}`;
}

function toast(message, tone = 'success') {
	window.dispatchEvent(new CustomEvent('food4u:toast', { detail: { message, tone } }));
}

/* ---------- Rendering ---------- */

function etaText(order) {
	const stage = stageOf(order);
	if (stage === 'delivered') {
		const deliveredAt = order.fulfillmentHistory.findLast?.((entry) => entry.status === 'delivered')?.at;
		return deliveredAt ? `Delivered at ${clock(deliveredAt)}` : 'Delivered';
	}
	if (stage === 'cancelled') return 'If you already paid, a refund will follow.';
	if (!order.estimatedDeliveryAt) return '';
	const minutes = Math.round((new Date(order.estimatedDeliveryAt).valueOf() - Date.now()) / 60000);
	return minutes > 1
		? `Arriving around ${clock(order.estimatedDeliveryAt)} · about ${minutes} min`
		: 'Arriving any minute now';
}

function renderSteps(order) {
	const list = document.querySelector('#tracking-steps');
	const stage = stageOf(order);
	const reachedIndex = steps.findIndex((step) => step.status === stage);
	list.hidden = stage === 'cancelled';
	list.replaceChildren(...steps.map((step, index) => {
		const item = document.createElement('li');
		item.dataset.state = index < reachedIndex || (index === reachedIndex && stage === 'delivered')
			? 'done'
			: index === reachedIndex ? 'current' : 'upcoming';
		const label = document.createElement('span');
		label.textContent = step.label;
		const at = order.fulfillmentHistory.find((entry) => entry.status === step.status)?.at;
		const time = document.createElement('time');
		if (at) {
			time.dateTime = at;
			time.textContent = clock(at);
		}
		item.append(label, time);
		return item;
	}));
}

function renderSummary(order) {
	const container = document.querySelector('#tracking-summary');
	const rows = order.items.map((item) => {
		const extras = Array.isArray(item.extras) && item.extras.length
			? ` (${item.extras.map((extra) => extra.name).join(', ')})`
			: '';
		return [`${item.quantity} × ${item.name}${extras}`, money(item.unitPrice * item.quantity, order.currency)];
	});
	rows.push(['Subtotal', money(order.subtotal, order.currency)]);
	if (order.discount) rows.push([`Promo ${order.promoCode ?? ''}`.trim(), `-${money(order.discount, order.currency)}`]);
	if (order.deliveryFee) rows.push(['Delivery', money(order.deliveryFee, order.currency)]);
	if (order.tax) rows.push(['Tax', money(order.tax, order.currency)]);
	container.replaceChildren(...rows.map(([label, value]) => {
		const row = document.createElement('div');
		row.className = 'tracking-summary-row';
		const name = document.createElement('span');
		name.textContent = label;
		const amount = document.createElement('span');
		amount.textContent = value;
		row.append(name, amount);
		return row;
	}));
	const total = document.createElement('div');
	total.className = 'tracking-summary-row total';
	const totalLabel = document.createElement('span');
	totalLabel.textContent = 'Total';
	const totalValue = document.createElement('span');
	totalValue.textContent = money(order.total, order.currency);
	total.append(totalLabel, totalValue);
	container.append(total);
	if (order.status === 'pay_on_delivery') {
		const note = document.createElement('p');
		note.textContent = `Pay ${money(order.total, order.currency)} to the rider in cash or by bank transfer.`;
		container.append(note);
	}
	document.querySelector('#tracking-summary-title').textContent = `Order details · ${money(order.total, order.currency)}`;
}

function render(order) {
	const stage = stageOf(order);
	if (current.stage !== stage) {
		scene.innerHTML = scenes[stage] ?? scenes.received;
		scene.setAttribute('aria-label', sceneLabels[stage] ?? sceneLabels.received);
		current.stage = stage;
	}
	document.querySelector('#tracking-title').textContent = `Order #${shortId(order.id)}`;
	const placed = new Date(order.createdAt);
	document.querySelector('#tracking-subtitle').textContent = `Placed ${placed.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${clock(order.createdAt)}`
		+ (order.paymentMethod === 'cash' ? ' · Pay on delivery' : '');
	document.querySelector('#tracking-headline').textContent = headlines[stage] ?? 'Order placed';
	document.querySelector('#tracking-eta').textContent = etaText(order);
	renderSteps(order);
	renderSummary(order);
	renderWhatsapp(order);
	renderLiveStatus();
	renderPill();
}

function savedDelivery() {
	try {
		const saved = JSON.parse(localStorage.getItem('food4u-delivery-details-v1') ?? 'null');
		return saved && typeof saved === 'object' ? saved : {};
	} catch {
		return {};
	}
}

// A wa.me link opens WhatsApp with the order written out; the customer checks it and presses send.
function renderWhatsapp(order) {
	if (!whatsappNumber || stageOf(order) === 'cancelled') {
		whatsappLink.hidden = true;
		whatsappLink.removeAttribute('href');
		return;
	}
	const lines = [`Hi Food 4 U! I just placed order #${shortId(order.id)}.`, ''];
	for (const item of order.items) {
		const extras = Array.isArray(item.extras) && item.extras.length
			? ` (${item.extras.map((extra) => extra.name).join(', ')})`
			: '';
		lines.push(`${item.quantity} × ${item.name}${extras}`);
	}
	if (order.promoCode) lines.push(`Promo: ${order.promoCode}`);
	lines.push('', `Total: ${money(order.total, order.currency)}${order.paymentMethod === 'cash' ? ' (pay on delivery)' : ' (paid online)'}`);
	const delivery = savedDelivery();
	const details = [['Name', delivery.name], ['Phone', delivery.phone], ['Address', delivery.address]]
		.filter(([, value]) => typeof value === 'string' && value.trim());
	if (details.length) lines.push('', ...details.map(([label, value]) => `${label}: ${value.trim()}`));
	whatsappLink.href = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(lines.join('\n'))}`;
	whatsappLink.hidden = false;
}

function renderLiveStatus() {
	if (!current.order || isFinal(current.order)) {
		liveStatus.textContent = '';
		liveStatus.dataset.live = 'false';
		return;
	}
	const open = current.events?.readyState === EventSource.OPEN;
	liveStatus.dataset.live = String(open);
	liveStatus.textContent = open ? 'Live · this page updates by itself' : 'Connecting for live updates…';
}

function renderPill() {
	const order = current.order;
	if (!order) {
		pill.hidden = true;
		return;
	}
	pill.hidden = false;
	document.querySelector('#track-pill-status').textContent = pillLabels[stageOf(order)] ?? 'Your order';
	const eta = etaText(order);
	document.querySelector('#track-pill-eta').textContent = isFinal(order) ? 'Tap to see details' : eta || 'Tap to follow it';
}

/* ---------- Live connection ---------- */

function closeStream() {
	current.events?.close();
	current.events = null;
}

function connectStream() {
	closeStream();
	if (!current.ref || !current.order || isFinal(current.order)) return;
	const ref = current.ref;
	const events = new EventSource(orderUrl(ref, '/events'));
	current.events = events;
	events.addEventListener('open', renderLiveStatus);
	events.addEventListener('error', renderLiveStatus);
	events.addEventListener('order', (event) => {
		if (current.ref?.orderId !== ref.orderId) return;
		let order;
		try { order = JSON.parse(event.data); } catch { return; }
		const before = current.order ? stageOf(current.order) : '';
		current.order = order;
		render(order);
		const after = stageOf(order);
		if (before && before !== after && !dialog.open) {
			toast(after === 'out_for_delivery' ? 'Your rider is on the way!' : `Your order: ${pillLabels[after]}`, after === 'cancelled' ? 'warning' : 'success');
		}
		if (isFinal(order)) closeStream();
	});
}

/* ---------- Public flow ---------- */

async function follow(ref, { open = false, order = null } = {}) {
	if (current.ref?.orderId !== ref.orderId) {
		closeStream();
		current.stage = '';
	}
	current.ref = ref;
	if (order) {
		current.order = order;
		render(order);
	}
	if (open && !dialog.open) dialog.showModal();
	if (!order) {
		try {
			const response = await fetch(orderUrl(ref));
			const result = await response.json().catch(() => null);
			if (!response.ok || !result?.order) {
				if (response.status === 404) forgetRef(ref.orderId);
				throw new Error(result?.error || 'We could not find that order.');
			}
			if (current.ref?.orderId !== ref.orderId) return;
			current.order = result.order;
			render(result.order);
		} catch (error) {
			if (current.ref?.orderId !== ref.orderId) return;
			if (!current.order) {
				current.ref = null;
				renderPill();
				if (dialog.open) dialog.close();
				if (open) toast(error instanceof Error ? error.message : 'We could not load that order.', 'warning');
			}
			return;
		}
	}
	connectStream();
}

document.querySelector('#tracking-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
	if (event.target === dialog) dialog.close();
});
dialog.addEventListener('close', () => {
	// Once a finished order has been seen, stop showing it.
	if (current.order && isFinal(current.order)) {
		forgetRef(current.order.id);
		current.ref = null;
		current.order = null;
		renderPill();
	}
});
pill.addEventListener('click', () => {
	if (current.order) {
		render(current.order);
		dialog.showModal();
	}
});

window.addEventListener('food4u:order-placed', (event) => {
	const { orderId, trackingToken, order } = event.detail;
	rememberRef({ orderId, trackingToken });
	void follow({ orderId, trackingToken }, { open: true, order });
});

window.addEventListener('food4u:track-order', (event) => {
	const saved = loadRefs().find((ref) => ref.orderId === event.detail.orderId);
	void follow(saved ?? { orderId: event.detail.orderId, trackingToken: '' }, { open: true });
});

// Refresh the countdown every 30 seconds.
window.setInterval(() => {
	if (!current.order || isFinal(current.order)) return;
	document.querySelector('#tracking-eta').textContent = etaText(current.order);
	renderPill();
}, 30_000);

function start() {
	const url = new URL(window.location.href);
	const linkedOrder = url.searchParams.get('track');
	const linkedToken = url.searchParams.get('token');
	if (linkedOrder && linkedToken) {
		url.searchParams.delete('track');
		url.searchParams.delete('token');
		window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
		const ref = { orderId: linkedOrder, trackingToken: linkedToken };
		rememberRef(ref);
		void follow(ref, { open: true });
		return;
	}
	const [latest] = loadRefs();
	if (latest) void follow(latest);
}

start();
