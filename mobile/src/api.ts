export type Product = {
  id: string;
  name: string;
  price: number;
  category: string;
  detail: string;
  image: string;
  imageAlt: string;
  tag: string;
  extras?: ProductExtra[];
};
export type ProductExtra = { id: string; name: string; price: number };
export type OrderItem = { id: string; size: string; quantity: number; extras?: string[] };

export type AccountUser = { id: string; email: string; createdAt: string };
export type AccountData = {
  cart: OrderItem[];
  favorites: string[];
  updatedAt: string | null;
};
export type PayPalSettings = { enabled: boolean; currency: string; environment: string };
export type MobileOrder = { id: string; approvalUrl: string; orderId: string; trackingToken: string };
export type CapturedOrder = { status: string; orderId: string; shippingAddressReceived: boolean };
export type Fulfillment = 'received' | 'preparing' | 'out_for_delivery' | 'delivered' | 'cancelled';
export type AccountOrder = {
  id: string;
  createdAt: string;
  status: string;
  fulfillment: Fulfillment | null;
  currency: string;
  total: number;
};
export type CheckoutQuote = {
  currency: string;
  subtotal: number;
  deliveryFee: number;
  tax: number;
  taxRate: number;
  total: number;
};
export type TrackedOrder = { orderId: string; trackingToken: string };

const fulfillmentValues = new Set(['received', 'preparing', 'out_for_delivery', 'delivered', 'cancelled']);

function readFulfillment(value: unknown): Fulfillment | null {
  return typeof value === 'string' && fulfillmentValues.has(value) ? value as Fulfillment : null;
}

export function describeOrderStatus(order: Pick<AccountOrder, 'status' | 'fulfillment'>) {
  if (order.status === 'created') return 'Awaiting payment';
  if (order.status === 'refunded') return 'Refunded';
  if (order.status === 'reversed') return 'Payment reversed';
  switch (order.fulfillment) {
    case 'received': return 'Order received';
    case 'preparing': return 'Being prepared';
    case 'out_for_delivery': return 'On its way';
    case 'delivered': return 'Delivered';
    case 'cancelled': return 'Cancelled';
    default: return 'Paid';
  }
}

export function isOrderFinished(order: Pick<AccountOrder, 'status' | 'fulfillment'>) {
  return order.fulfillment === 'delivered'
    || order.fulfillment === 'cancelled'
    || order.status === 'refunded'
    || order.status === 'reversed';
}

export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3001').replace(/\/+$/, '');
export const IS_DEMO_BUILD = process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
// The shop's currency; keep it the same as CURRENCY in the server's .env.
export const CURRENCY = (process.env.EXPO_PUBLIC_CURRENCY || 'NGN').trim().toUpperCase();
export const ASSET_BASE_URL = (
  process.env.EXPO_PUBLIC_ASSET_URL || API_BASE_URL
).replace(/\/+$/, '');
const clientHeaders = { 'x-food4u-client': 'food4u-mobile' };

export async function apiRequest(
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): Promise<unknown> {
  if (!__DEV__ && !isHttpsUrl(API_BASE_URL)) {
    throw new Error('The mobile app needs a deployed HTTPS API before it can connect.');
  }
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...clientHeaders,
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(result) && typeof result.error === 'string'
      ? result.error
      : `Request failed (${response.status}).`;
    throw new ApiRequestError(message, response.status);
  }
  return result;
}

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAccountUser(value: unknown): value is AccountUser {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.email === 'string'
    && typeof value.createdAt === 'string';
}

export async function signIn(email: string, password: string) {
  const result = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (!isRecord(result) || !isAccountUser(result.user) || typeof result.sessionToken !== 'string') {
    throw new Error('The sign-in service returned an invalid response.');
  }
  return { user: result.user, token: result.sessionToken };
}

export async function signUp(email: string, password: string) {
  const result = await apiRequest('/api/auth/signup', {
    method: 'POST',
    body: { email, password },
  });
  if (!isRecord(result) || typeof result.message !== 'string') {
    throw new Error('The sign-up service returned an invalid response.');
  }
}

export async function requestPasswordReset(email: string) {
  const result = await apiRequest('/api/auth/password-reset/request', {
    method: 'POST',
    body: { email },
  });
  if (!isRecord(result) || typeof result.message !== 'string') {
    throw new Error('The password reset service returned an invalid response.');
  }
}

export async function getAccountData(token: string): Promise<AccountData> {
  const result = await apiRequest('/api/account/data', { token });
  if (!isRecord(result) || !Array.isArray(result.cart) || !Array.isArray(result.favorites)) {
    throw new Error('The account service returned invalid shopping data.');
  }
  const cart = result.cart.filter(
    (item): item is AccountData['cart'][number] =>
      isRecord(item)
      && typeof item.id === 'string'
      && typeof item.size === 'string'
      && typeof item.quantity === 'number'
      && Number.isSafeInteger(item.quantity)
      && item.quantity > 0
      && item.quantity <= 99
      && (item.extras === undefined
        || (Array.isArray(item.extras) && item.extras.every((extra) => typeof extra === 'string'))),
  );
  const favorites = result.favorites.filter((id): id is string => typeof id === 'string');
  if (cart.length !== result.cart.length || favorites.length !== result.favorites.length) {
    throw new Error('The account service returned invalid shopping data.');
  }
  return {
    cart,
    favorites,
    updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
  };
}

export async function saveAccountData(token: string, userId: string, data: AccountData) {
  const result = await apiRequest('/api/account/data', {
    method: 'PUT',
    token,
    body: { userId, cart: data.cart, favorites: data.favorites },
  });
  if (!isRecord(result) || typeof result.updatedAt !== 'string') {
    throw new Error('The account service did not confirm your saved changes.');
  }
}

export async function getPayPalSettings(): Promise<PayPalSettings> {
  const result = await apiRequest('/api/paypal/config');
  if (
    !isRecord(result)
    || typeof result.enabled !== 'boolean'
    || typeof result.currency !== 'string'
    || typeof result.environment !== 'string'
  ) {
    throw new Error('The checkout service returned invalid settings.');
  }
  return {
    enabled: result.enabled,
    currency: result.currency,
    environment: result.environment,
  };
}

export async function getAccountOrders(token: string): Promise<AccountOrder[]> {
  const result = await apiRequest('/api/account/orders', { token });
  if (!isRecord(result) || !Array.isArray(result.orders)) {
    throw new Error('The account service returned invalid order history.');
  }
  const orders = result.orders.flatMap((order) => {
    const parsed = readAccountOrder(order);
    return parsed ? [parsed] : [];
  });
  if (orders.length !== result.orders.length) {
    throw new Error('The account service returned invalid order history.');
  }
  return orders;
}

function readAccountOrder(order: unknown): AccountOrder | null {
  if (
    !isRecord(order)
    || typeof order.id !== 'string'
    || typeof order.createdAt !== 'string'
    || typeof order.status !== 'string'
    || typeof order.currency !== 'string'
    || typeof order.total !== 'number'
    || !Number.isFinite(order.total)
  ) {
    return null;
  }
  return {
    id: order.id,
    createdAt: order.createdAt,
    status: order.status,
    fulfillment: readFulfillment(order.fulfillment),
    currency: order.currency,
    total: order.total,
  };
}

export async function getCheckoutQuote(
  items: OrderItem[],
): Promise<CheckoutQuote> {
  const result = await apiRequest('/api/checkout/quote', { method: 'POST', body: { items } });
  const numbers = ['subtotal', 'deliveryFee', 'tax', 'taxRate', 'total'] as const;
  if (
    !isRecord(result)
    || typeof result.currency !== 'string'
    || numbers.some((key) => typeof result[key] !== 'number' || !Number.isFinite(result[key]))
  ) {
    throw new Error('The checkout service returned an invalid price.');
  }
  return {
    currency: result.currency,
    subtotal: result.subtotal as number,
    deliveryFee: result.deliveryFee as number,
    tax: result.tax as number,
    taxRate: result.taxRate as number,
    total: result.total as number,
  };
}

export async function getTrackedOrder(tracked: TrackedOrder, token: string | null): Promise<AccountOrder> {
  const query = new URLSearchParams({ token: tracked.trackingToken }).toString();
  const result = await apiRequest(`/api/orders/${encodeURIComponent(tracked.orderId)}?${query}`, {
    token: token ?? undefined,
  });
  const order = isRecord(result) ? readAccountOrder(result.order) : null;
  if (!order) throw new Error('The order tracking service returned an invalid response.');
  return order;
}

export async function createPayPalOrder(
  token: string | null,
  customer: { name: string; email: string },
  items: OrderItem[],
): Promise<MobileOrder> {
  const result = await apiRequest('/api/paypal/orders', {
    method: 'POST',
    token: token ?? undefined,
    body: { customer, items },
  });
  if (
    !isRecord(result)
    || typeof result.id !== 'string'
    || typeof result.approvalUrl !== 'string'
    || typeof result.orderId !== 'string'
    || typeof result.trackingToken !== 'string'
  ) {
    throw new Error('The checkout service returned an invalid PayPal order.');
  }
  const approvalUrl = new URL(result.approvalUrl);
  if (approvalUrl.protocol !== 'https:') {
    throw new Error('The checkout service returned an unsafe PayPal URL.');
  }
  return {
    id: result.id,
    approvalUrl: approvalUrl.href,
    orderId: result.orderId,
    trackingToken: result.trackingToken,
  };
}

export async function capturePayPalOrder(token: string | null, orderId: string): Promise<CapturedOrder> {
  const result = await apiRequest(`/api/paypal/orders/${encodeURIComponent(orderId)}/capture`, {
    method: 'POST',
    token: token ?? undefined,
  });
  if (
    !isRecord(result)
    || typeof result.status !== 'string'
    || typeof result.orderId !== 'string'
    || typeof result.shippingAddressReceived !== 'boolean'
  ) {
    throw new Error('The checkout service returned an invalid payment confirmation.');
  }
  return {
    status: result.status,
    orderId: result.orderId,
    shippingAddressReceived: result.shippingAddressReceived,
  };
}

function isProduct(value: unknown): value is Product {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'price' in value &&
    typeof value.price === 'number' &&
    Number.isFinite(value.price) &&
    'category' in value &&
    typeof value.category === 'string' &&
    'detail' in value &&
    typeof value.detail === 'string' &&
    'image' in value &&
    typeof value.image === 'string' &&
    'imageAlt' in value &&
    typeof value.imageAlt === 'string' &&
    'tag' in value &&
    typeof value.tag === 'string' &&
    (!('extras' in value) || (Array.isArray(value.extras) && value.extras.every(isProductExtra)))
  );
}

function isProductExtra(value: unknown): value is ProductExtra {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string'
    && 'name' in value && typeof value.name === 'string'
    && 'price' in value && typeof value.price === 'number' && Number.isFinite(value.price);
}

export async function getProducts(): Promise<Product[]> {
  const result: unknown = await apiRequest('/api/products');
  if (!Array.isArray(result)) {
    throw new Error('The menu service returned an invalid response.');
  }
  if (!result.every(isProduct)) {
    throw new Error('The menu service returned invalid dish data.');
  }

  return result;
}

export async function getAuthenticatedUser(token: string) {
  const result = await apiRequest('/api/auth/me', { token });
  if (!isRecord(result) || !isAccountUser(result.user)) {
    throw new Error('The account service returned an invalid response.');
  }
  return { user: result.user };
}
