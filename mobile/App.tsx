import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import {
  API_BASE_URL,
  ASSET_BASE_URL,
  IS_DEMO_BUILD,
  ApiRequestError,
  apiRequest,
  capturePayPalOrder,
  createPayPalOrder,
  getAccountData,
  getAccountOrders,
  getAuthenticatedUser,
  getCheckoutQuote,
  getPayPalSettings,
  getProducts,
  getTrackedOrder,
  CURRENCY,
  describeOrderStatus,
  isOrderFinished,
  requestPasswordReset,
  saveAccountData,
  signIn,
  signUp,
  type AccountData,
  type AccountOrder,
  type AccountUser,
  type CheckoutQuote,
  type Product,
  type TrackedOrder,
} from './src/api';

// Add-ons are chosen on the website; the app keeps them so a synced cart stays intact.
type CartLine = { productId: string; quantity: number; extras?: string[] };

const lineKey = (line: CartLine) => `${line.productId}:${(line.extras ?? []).join(',')}`;
const toOrderItem = (line: CartLine) => ({
  id: line.productId,
  size: 'M',
  quantity: line.quantity,
  ...(line.extras?.length ? { extras: line.extras } : {}),
});
const fromAccountItem = (item: AccountData['cart'][number]): CartLine => ({
  productId: item.id,
  quantity: item.quantity,
  ...(item.extras?.length ? { extras: [...item.extras].sort() } : {}),
});

const categories = [
  { id: 'all', label: 'Everything' },
  { id: 'rice', label: 'Rice dishes' },
  { id: 'swallow', label: 'Soups & swallow' },
  { id: 'grills', label: 'Grills & suya' },
  { id: 'pepper-soup', label: 'Pepper soup' },
  { id: 'beans', label: 'Beans & breakfast' },
  { id: 'small-chops', label: 'Small chops & sides' },
  { id: 'drinks', label: 'Drinks' },
  { id: 'specials', label: 'Chef’s specials' },
];

const cartStorageKey = 'food4u-mobile-cart-v1';
const favoritesStorageKey = 'food4u-mobile-favorites-v1';
const sessionStorageKey = 'food4u-mobile-session-v1';
const trackedOrderStorageKey = 'food4u-mobile-tracked-order-v1';
const trackingPollMilliseconds = 15000;
const trackingSteps = ['received', 'preparing', 'out_for_delivery', 'delivered'] as const;

function readTrackedOrder(value: string | null): TrackedOrder | null {
  if (!value) return null;
  const parsed: unknown = JSON.parse(value);
  if (
    typeof parsed === 'object'
    && parsed !== null
    && 'orderId' in parsed
    && typeof parsed.orderId === 'string'
    && 'trackingToken' in parsed
    && typeof parsed.trackingToken === 'string'
  ) {
    return { orderId: parsed.orderId, trackingToken: parsed.trackingToken };
  }
  return null;
}

function readCart(value: string | null): CartLine[] {
  if (!value) return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (line): line is CartLine =>
      typeof line === 'object' &&
      line !== null &&
      typeof line.productId === 'string' &&
      Number.isSafeInteger(line.quantity) &&
      line.quantity > 0 &&
      line.quantity <= 99 &&
      (line.extras === undefined
        || (Array.isArray(line.extras) && line.extras.every((extra: unknown) => typeof extra === 'string'))),
  );
}

function readFavorites(value: string | null): string[] {
  if (!value) return [];
  const parsed: unknown = JSON.parse(value);
  return Array.isArray(parsed)
    ? parsed.filter((id): id is string => typeof id === 'string')
    : [];
}

function mergeCart(
  accountCart: AccountData['cart'],
  guestCart: CartLine[],
): CartLine[] {
  const merged = new Map<string, CartLine>();
  for (const line of [...accountCart.map(fromAccountItem), ...guestCart]) {
    const existing = merged.get(lineKey(line));
    merged.set(lineKey(line), existing
      ? { ...existing, quantity: Math.min(99, existing.quantity + line.quantity) }
      : line);
  }
  return [...merged.values()];
}

const currencySymbols: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };

// ₦4,500 for whole amounts, ₦4,837.50 otherwise. Built by hand so it works on every JS engine.
function formatPrice(price: number, currency = CURRENCY) {
  const whole = Math.round(price * 100) % 100 === 0;
  const [units, decimals] = Math.abs(price).toFixed(2).split('.');
  const grouped = units.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = currencySymbols[currency] ?? `${currency} `;
  return `${price < 0 ? '-' : ''}${symbol}${grouped}${whole ? '' : `.${decimals}`}`;
}

function imageUri(path: string) {
  return `${ASSET_BASE_URL}${path}`;
}

export default function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [accountUser, setAccountUser] = useState<AccountUser | null>(null);
  const [accountOrders, setAccountOrders] = useState<AccountOrder[]>([]);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [accountReady, setAccountReady] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'sign-in' | 'sign-up' | 'reset'>('sign-in');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [checkoutReady, setCheckoutReady] = useState(false);
  const [checkoutName, setCheckoutName] = useState('');
  const [checkoutEmail, setCheckoutEmail] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [payPalEnabled, setPayPalEnabled] = useState(false);
  const [payPalCurrency, setPayPalCurrency] = useState('USD');
  const [checkoutError, setCheckoutError] = useState('');
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [trackedOrder, setTrackedOrder] = useState<TrackedOrder | null>(null);
  const [trackedStatus, setTrackedStatus] = useState<AccountOrder | null>(null);
  const accountSyncQueue = useRef(Promise.resolve());

  useEffect(() => {
    if (IS_DEMO_BUILD) return;
    AsyncStorage.getItem(trackedOrderStorageKey)
      .then((value) => setTrackedOrder(readTrackedOrder(value)))
      .catch((error: unknown) => console.error('Could not restore the tracked order:', error));
  }, []);

  // Poll the order's status until it is delivered, cancelled or refunded. React Native has no
  // built-in EventSource, so the app polls the same tracking endpoint the website streams from.
  useEffect(() => {
    if (!trackedOrder || IS_DEMO_BUILD) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const order = await getTrackedOrder(trackedOrder, sessionToken);
        if (!active) return;
        setTrackedStatus(order);
        if (isOrderFinished(order)) return;
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiRequestError && error.status === 404) {
          setTrackedOrder(null);
          setTrackedStatus(null);
          void AsyncStorage.removeItem(trackedOrderStorageKey);
          return;
        }
        console.error('Could not refresh the tracked order:', error);
      }
      timer = setTimeout(() => void poll(), trackingPollMilliseconds);
    };
    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [sessionToken, trackedOrder]);

  useEffect(() => {
    if (!cartOpen || IS_DEMO_BUILD || cart.length === 0) {
      setQuote(null);
      setQuoteError('');
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      getCheckoutQuote(cart.map(toOrderItem))
        .then((result) => {
          if (!active) return;
          setQuote(result);
          setQuoteError('');
        })
        .catch((error: unknown) => {
          if (!active) return;
          setQuote(null);
          setQuoteError(error instanceof Error ? error.message : 'Could not price your order.');
        });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cart, cartOpen]);

  useEffect(() => {
    if (!accountOpen || !sessionToken) return;
    let active = true;
    getAccountOrders(sessionToken)
      .then((orders) => { if (active) setAccountOrders(orders); })
      .catch((error: unknown) => console.error('Could not refresh order history:', error));
    return () => {
      active = false;
    };
  }, [accountOpen, sessionToken]);

  function dismissTrackedOrder() {
    setTrackedOrder(null);
    setTrackedStatus(null);
    AsyncStorage.removeItem(trackedOrderStorageKey).catch((error: unknown) => {
      console.error('Could not clear the tracked order:', error);
    });
  }

  useEffect(() => {
    let active = true;
    getProducts()
      .then((items) => {
        if (active) {
          setProducts(items);
          setLoadError('');
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'Could not load the menu.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      AsyncStorage.getItem(cartStorageKey),
      AsyncStorage.getItem(favoritesStorageKey),
      IS_DEMO_BUILD ? Promise.resolve(null) : SecureStore.getItemAsync(sessionStorageKey),
    ])
      .then(async ([savedCart, savedFavorites, savedToken]) => {
        if (!active) return;
        const guestCart = readCart(savedCart);
        const guestFavorites = readFavorites(savedFavorites);
        setCart(guestCart);
        setFavorites(guestFavorites);
        setStorageReady(true);
        if (!savedToken) return;
        try {
          const [{ user }, data, orders] = await Promise.all([
            getAuthenticatedUser(savedToken),
            getAccountData(savedToken),
            getAccountOrders(savedToken),
          ]);
          if (!active) return;
          setAccountUser(user);
          setSessionToken(savedToken);
          setCheckoutEmail(user.email);
          setAccountOrders(orders);
          if (data.updatedAt === null) {
            setCart(mergeCart(data.cart, guestCart));
            setFavorites([...new Set([...data.favorites, ...guestFavorites])]);
          } else {
            setCart(data.cart.map(fromAccountItem));
            setFavorites(data.favorites);
          }
          setAccountReady(true);
        } catch (error) {
          console.error('Could not restore the mobile account session:', error);
          if (error instanceof ApiRequestError && error.status === 401) {
            await SecureStore.deleteItemAsync(sessionStorageKey);
            if (active) setStorageError('Your saved sign-in has expired. Please sign in again.');
          } else if (active) {
            setStorageError('Your account could not be reached. Check your connection and try again.');
          }
        }
      })
      .catch((error: unknown) => {
        console.error('Could not restore saved mobile shopping data:', error);
        if (active) {
          setStorageError('Saved items could not be restored on this device.');
          setStorageReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    AsyncStorage.multiSet([
      [cartStorageKey, JSON.stringify(cart)],
      [favoritesStorageKey, JSON.stringify(favorites)],
    ]).catch((error: unknown) => {
      console.error('Could not save mobile shopping data:', error);
      setStorageError('Your changes could not be saved on this device.');
    });
  }, [cart, favorites, storageReady]);

  useEffect(() => {
    let active = true;
    getPayPalSettings()
      .then((settings) => {
        if (!active) return;
        setPayPalEnabled(!IS_DEMO_BUILD && settings.enabled);
        setPayPalCurrency(settings.currency);
      })
      .catch((error: unknown) => {
        console.error('Could not load mobile checkout settings:', error);
        if (active) setCheckoutError('Checkout settings could not be loaded.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!sessionToken || !accountUser || !accountReady) return;
    if (IS_DEMO_BUILD) return;
    const accountData: AccountData = {
      cart: cart.map(toOrderItem),
      favorites,
      updatedAt: null,
    };
    accountSyncQueue.current = accountSyncQueue.current
      .then(() => saveAccountData(sessionToken, accountUser.id, accountData))
      .catch((error: unknown) => {
        console.error('Could not sync mobile shopping data:', error);
        setStorageError('Your account could not be synced. Check your connection and try again.');
      });
  }, [accountReady, accountUser, cart, favorites, sessionToken]);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products.filter((product) => {
      const matchesCategory = category === 'all' || product.category === category;
      const matchesQuery = `${product.name} ${product.detail}`.toLowerCase().includes(query);
      const matchesFavorites = !favoritesOnly || favorites.includes(product.id);
      return matchesCategory && matchesQuery && matchesFavorites;
    });
  }, [category, favorites, favoritesOnly, products, search]);

  const cartItems = useMemo(
    () =>
      cart.flatMap((line) => {
        const product = products.find((item) => item.id === line.productId);
        if (!product) return [];
        const extras = (line.extras ?? []).flatMap((extraId) => {
          const extra = product.extras?.find((entry) => entry.id === extraId);
          return extra ? [extra] : [];
        });
        const unitPrice = product.price + extras.reduce((total, extra) => total + extra.price, 0);
        return [{ key: lineKey(line), product, extras, unitPrice, quantity: line.quantity }];
      }),
    [cart, products],
  );
  const cartCount = cartItems.reduce((total, item) => total + item.quantity, 0);
  const cartTotal = cartItems.reduce((total, item) => total + item.unitPrice * item.quantity, 0);

  function addToCart(product: Product) {
    setCart((current) => {
      const key = lineKey({ productId: product.id, quantity: 1 });
      const existing = current.find((line) => lineKey(line) === key);
      if (existing) {
        return current.map((line) =>
          lineKey(line) === key
            ? { ...line, quantity: Math.min(99, line.quantity + 1) }
            : line,
        );
      }
      return [...current, { productId: product.id, quantity: 1 }];
    });
  }

  function changeQuantity(key: string, delta: number) {
    setCart((current) =>
      current.flatMap((line) => {
        if (lineKey(line) !== key) return [line];
        const quantity = line.quantity + delta;
        return quantity > 0 ? [{ ...line, quantity }] : [];
      }),
    );
  }

  function toggleFavorite(productId: string) {
    setFavorites((current) =>
      current.includes(productId)
        ? current.filter((id) => id !== productId)
        : [...current, productId],
    );
  }

  async function submitAccountForm() {
    setAuthBusy(true);
    setAuthMessage('');
    try {
      if (authMode === 'reset') {
        await requestPasswordReset(authEmail.trim());
        setAuthMessage('If this email belongs to an account, a password reset link may be sent. Complete the reset on the Food 4 U website, then sign in here.');
        return;
      }
      if (authMode === 'sign-up') {
        await signUp(authEmail.trim(), authPassword);
      }
      const result = await signIn(authEmail.trim(), authPassword);
      await SecureStore.setItemAsync(sessionStorageKey, result.token);
      const [data, orders] = await Promise.all([
        getAccountData(result.token),
        getAccountOrders(result.token),
      ]);
      setAccountReady(false);
      setAccountUser(result.user);
      setSessionToken(result.token);
      setAccountOrders(orders);
      setCheckoutEmail(result.user.email);
      if (data.updatedAt === null) {
        setCart(mergeCart(data.cart, cart));
        setFavorites([...new Set([...data.favorites, ...favorites])]);
      } else {
        setCart(data.cart.map(fromAccountItem));
        setFavorites(data.favorites);
      }
      setAccountReady(true);
      setAccountOpen(false);
      setAuthPassword('');
      Alert.alert('You’re signed in', `Your order and saved dishes are synced to ${result.user.email}.`);
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : 'Could not sign in. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!sessionToken) return;
    setAuthBusy(true);
    setAuthMessage('');
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', token: sessionToken });
      await SecureStore.deleteItemAsync(sessionStorageKey);
      setSessionToken(null);
      setAccountUser(null);
      setAccountOrders([]);
      setAccountReady(false);
      setAccountOpen(false);
      Alert.alert('Signed out', 'Your account has been signed out on this device.');
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : 'Could not sign out. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function startCheckout() {
    if (!payPalEnabled) {
      setCheckoutError('Online checkout is not enabled on the shop server yet.');
      return;
    }
    if (!checkoutName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(checkoutEmail.trim())) {
      setCheckoutError('Enter your name and a valid email address to continue.');
      return;
    }
    setCheckoutBusy(true);
    setCheckoutError('');
    try {
      const order = await createPayPalOrder(
        sessionToken,
        { name: checkoutName.trim(), email: checkoutEmail.trim() },
        cart.map(toOrderItem),
      );
      const redirectUrl = Linking.createURL('checkout-return');
      const result = await WebBrowser.openAuthSessionAsync(order.approvalUrl, redirectUrl);
      if (result.type !== 'success') {
        setCheckoutError('Payment was not completed. Your order is still in your cart.');
        return;
      }
      const returnedUrl = new URL(result.url);
      const returnedOrderId = returnedUrl.searchParams.get('token');
      const checkoutResult = returnedUrl.searchParams.get('result');
      if (checkoutResult === 'cancelled') {
        setCheckoutError('Payment was cancelled. Your order is still in your cart.');
        return;
      }
      if (checkoutResult !== 'success' || returnedOrderId !== order.id) {
        throw new Error('PayPal returned an unexpected checkout confirmation.');
      }
      const capture = await capturePayPalOrder(sessionToken, returnedOrderId);
      if (capture.status !== 'completed') {
        throw new Error('PayPal has not confirmed the payment yet. Your order is still in your cart.');
      }
      const tracked = { orderId: order.orderId, trackingToken: order.trackingToken };
      setTrackedStatus(null);
      setTrackedOrder(tracked);
      AsyncStorage.setItem(trackedOrderStorageKey, JSON.stringify(tracked)).catch((error: unknown) => {
        console.error('Could not save the tracked order:', error);
      });
      setCart([]);
      setCheckoutReady(false);
      setCartOpen(false);
      Alert.alert(
        'Order confirmed',
        capture.shippingAddressReceived
          ? 'Your payment and delivery address have been confirmed. Follow your order at the top of the menu.'
          : 'Your payment was confirmed. Follow your order at the top of the menu.',
      );
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : 'Checkout failed. Please try again.');
    } finally {
      setCheckoutBusy(false);
    }
  }

  const trackingStepIndex = trackedStatus?.fulfillment
    ? (trackingSteps as readonly string[]).indexOf(trackedStatus.fulfillment)
    : -1;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.app}>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={styles.wordmark}>
              FOOD<Text style={styles.wordmarkAccent}>4</Text>U
            </Text>
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setFavoritesOnly((value) => !value)}
                style={[styles.headerButton, favoritesOnly && styles.headerButtonActive]}
              >
                <Text style={[styles.headerButtonText, favoritesOnly && styles.headerButtonTextActive]}>
                  {favoritesOnly ? '♥ Saved' : '♡ Saved'}
                </Text>
              </Pressable>
              {!IS_DEMO_BUILD ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setAuthMessage('');
                    setAccountOpen(true);
                  }}
                  style={styles.headerButton}
                >
                  <Text style={styles.headerButtonText}>
                    {accountUser ? accountUser.email.split('@')[0] : 'Sign in'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={styles.promo}>
            <Text style={styles.promoText}>
              {IS_DEMO_BUILD
                ? 'Demo preview · browsing only, no orders or accounts'
                : 'Made fresh to order · Delivery in 25–35 min'}
            </Text>
          </View>

          {trackedOrder ? (
            <View accessibilityLiveRegion="polite" style={styles.trackingCard}>
              <View style={styles.trackingHeader}>
                <Text style={styles.trackingEyebrow}>YOUR ORDER</Text>
                {trackedStatus && isOrderFinished(trackedStatus) ? (
                  <Pressable accessibilityRole="button" onPress={dismissTrackedOrder} hitSlop={8}>
                    <Text style={styles.trackingDismiss}>Dismiss</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.trackingTitle}>
                {trackedStatus ? describeOrderStatus(trackedStatus) : 'Checking your order…'}
              </Text>
              {trackingStepIndex >= 0 ? (
                <View
                  accessibilityLabel={`Step ${trackingStepIndex + 1} of ${trackingSteps.length}`}
                  style={styles.trackingProgress}
                >
                  {trackingSteps.map((step, index) => (
                    <View
                      key={step}
                      style={[
                        styles.trackingStep,
                        index <= trackingStepIndex ? styles.trackingStepReached
                          : null,
                      ]}
                    />
                  ))}
                </View>
              ) : null}
              <Text style={styles.trackingNote}>
                {trackedStatus && !isOrderFinished(trackedStatus)
                  ? 'Updates automatically while the app is open.'
                  : trackedStatus ? formatPrice(trackedStatus.total, trackedStatus.currency) : ' '}
              </Text>
            </View>
          ) : null}

          <View style={styles.hero}>
            <Text style={styles.eyebrow}>MADE FRESH. DELIVERED FAST.</Text>
            <Text style={styles.heroTitle}>Your next favorite is one tap away.</Text>
            <Text style={styles.heroBody}>
              Big comfort, bright flavors, and neighborhood favorites made to order.
            </Text>
            <Text style={styles.deliveryNote}>⌖  Delivering around you · 25–35 min</Text>
          </View>

          <View style={styles.menuHeading}>
            <View>
              <Text style={styles.eyebrowOrange}>GOOD FOOD, AROUND THE CORNER</Text>
              <Text style={styles.sectionTitle}>{favoritesOnly ? 'Saved dishes' : 'Today’s menu'}</Text>
            </View>
            <Text style={styles.resultCount}>{visibleProducts.length} dishes</Text>
          </View>

          <TextInput
            accessibilityLabel="Search dishes and ingredients"
            autoCapitalize="none"
            onChangeText={setSearch}
            placeholder="Search dishes and ingredients..."
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            style={styles.search}
            value={search}
          />

          <ScrollView
            horizontal
            contentContainerStyle={styles.categoryList}
            showsHorizontalScrollIndicator={false}
          >
            {categories.map((item) => {
              const selected = category === item.id;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={item.id}
                  onPress={() => setCategory(item.id)}
                  style={[styles.categoryChip, selected && styles.categoryChipSelected]}
                >
                  <Text style={[styles.categoryText, selected && styles.categoryTextSelected]}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {loading ? (
            <View style={styles.statusBox}>
              <ActivityIndicator color={colors.orange} />
              <Text style={styles.statusText}>Loading the menu…</Text>
            </View>
          ) : loadError ? (
            <View style={styles.statusBox}>
              <Text style={styles.errorTitle}>Menu unavailable</Text>
              <Text style={styles.statusText}>{loadError}</Text>
              <Text style={styles.statusText}>Check the API address: {API_BASE_URL}</Text>
              <Pressable onPress={() => {
                setLoading(true);
                setLoadError('');
                getProducts()
                  .then(setProducts)
                  .catch((error: unknown) => {
                    setLoadError(error instanceof Error ? error.message : 'Could not load the menu.');
                  })
                  .finally(() => setLoading(false));
              }} style={styles.retryButton}>
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : visibleProducts.length === 0 ? (
            <View style={styles.statusBox}>
              <Text style={styles.errorTitle}>No dishes found</Text>
              <Text style={styles.statusText}>Try another search or category.</Text>
            </View>
          ) : (
            <View style={styles.productGrid}>
              {visibleProducts.map((product) => (
                <View key={product.id} style={styles.productCard}>
                  <View style={styles.imageWrap}>
                    <Image
                      accessibilityLabel={product.imageAlt}
                      source={{ uri: imageUri(product.image) }}
                      style={styles.productImage}
                    />
                    <Text style={styles.productTag}>{product.tag}</Text>
                    <Pressable
                      accessibilityLabel={
                        favorites.includes(product.id) ? 'Remove from saved dishes' : 'Save dish'
                      }
                      accessibilityRole="button"
                      onPress={() => toggleFavorite(product.id)}
                      style={styles.favoriteButton}
                    >
                      <Text style={[styles.favoriteIcon, favorites.includes(product.id) && styles.favoriteActive]}>
                        {favorites.includes(product.id) ? '♥' : '♡'}
                      </Text>
                    </Pressable>
                  </View>
                  <View style={styles.productInfo}>
                    <View style={styles.productTitleRow}>
                      <Text numberOfLines={2} style={styles.productName}>{product.name}</Text>
                      <Text style={styles.price}>{formatPrice(product.price)}</Text>
                    </View>
                    <Text numberOfLines={2} style={styles.productDetail}>{product.detail}</Text>
                    <Pressable onPress={() => addToCart(product)} style={styles.addButton}>
                      <Text style={styles.addButtonText}>Add to order</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}
          {storageError ? <Text style={styles.storageError}>{storageError}</Text> : null}
          <Text style={styles.footerNote}>
            {payPalEnabled ? 'Freshly prepared · secure checkout by PayPal' : 'Freshly prepared · checkout unavailable'}
          </Text>
        </ScrollView>

        <Pressable
          accessibilityRole="button"
          disabled={cartCount === 0}
          onPress={() => setCartOpen(true)}
          style={[styles.cartBar, cartCount === 0 && styles.cartBarDisabled]}
        >
          <Text style={styles.cartBarText}>View order · {cartCount} items</Text>
          <Text style={styles.cartBarText}>{formatPrice(cartTotal)}  →</Text>
        </Pressable>

        {!IS_DEMO_BUILD ? <Modal
          animationType="slide"
          onRequestClose={() => setCartOpen(false)}
          presentationStyle="pageSheet"
          visible={cartOpen}
        >
          <SafeAreaView style={styles.modalSafeArea}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Your order</Text>
                <Text style={styles.modalSubtitle}>{cartCount} items · {payPalEnabled ? 'PayPal checkout' : 'checkout unavailable'}</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => setCartOpen(false)} style={styles.closeButton}>
                <Text style={styles.closeText}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.cartList}>
              {cartItems.length === 0 ? (
                <Text style={styles.statusText}>Your order is empty.</Text>
              ) : (
                cartItems.map(({ key, product, extras, unitPrice, quantity }) => (
                  <View key={key} style={styles.cartItem}>
                    <Image source={{ uri: imageUri(product.image) }} style={styles.cartImage} />
                    <View style={styles.cartItemInfo}>
                      <Text style={styles.cartItemName}>{product.name}</Text>
                      {extras.length > 0 ? (
                        <Text style={styles.cartItemExtras}>{extras.map((extra) => extra.name).join(' · ')}</Text>
                      ) : null}
                      <Text style={styles.cartItemPrice}>{formatPrice(unitPrice * quantity)}</Text>
                      <View style={styles.quantityControl}>
                        <Pressable
                          accessibilityLabel={`Remove one ${product.name}`}
                          onPress={() => changeQuantity(key, -1)}
                          style={styles.quantityButton}
                        >
                          <Text style={styles.quantityButtonText}>−</Text>
                        </Pressable>
                        <Text style={styles.quantityText}>{quantity}</Text>
                        <Pressable
                          accessibilityLabel={`Add one ${product.name}`}
                          onPress={() => changeQuantity(key, 1)}
                          style={styles.quantityButton}
                        >
                          <Text style={styles.quantityButtonText}>+</Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
            <View style={styles.cartSummary}>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Subtotal</Text>
                <Text style={styles.totalPrice}>{formatPrice(quote?.subtotal ?? cartTotal)}</Text>
              </View>
              {quote ? (
                <>
                  <View style={styles.feeRow}>
                    <Text style={styles.feeLabel}>Delivery</Text>
                    <Text style={styles.feeLabel}>{quote.deliveryFee === 0 ? 'Free' : formatPrice(quote.deliveryFee)}</Text>
                  </View>
                  {quote.taxRate > 0 ? (
                    <View style={styles.feeRow}>
                      <Text style={styles.feeLabel}>Tax ({quote.taxRate}%)</Text>
                      <Text style={styles.feeLabel}>{formatPrice(quote.tax)}</Text>
                    </View>
                  ) : null}
                  <View style={[styles.totalRow, styles.grandTotalRow]}>
                    <Text style={styles.totalLabel}>Total</Text>
                    <Text style={styles.totalPrice}>{formatPrice(quote.total)}</Text>
                  </View>
                </>
              ) : cartItems.length > 0 && !quoteError ? (
                <Text style={styles.checkoutNote}>Calculating delivery and tax…</Text>
              ) : null}
              {quoteError ? <Text style={styles.errorMessage}>{quoteError}</Text> : null}
              {cartItems.length > 0 && !checkoutReady ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={!payPalEnabled || checkoutBusy}
                  onPress={() => {
                    setCheckoutError('');
                    setCheckoutReady(true);
                    setCheckoutName('');
                    setCheckoutEmail(accountUser?.email ?? '');
                  }}
                  style={[styles.checkoutButton, !payPalEnabled && styles.checkoutButtonDisabled]}
                >
                  <Text style={styles.checkoutButtonText}>
                    {payPalEnabled ? 'Continue to checkout' : 'Checkout unavailable'}
                  </Text>
                </Pressable>
              ) : null}
              {checkoutReady ? (
                <View style={styles.checkoutForm}>
                  <Text style={styles.checkoutHeading}>Delivery details</Text>
                  <TextInput
                    accessibilityLabel="Your name"
                    autoCapitalize="words"
                    onChangeText={setCheckoutName}
                    placeholder="Your name"
                    placeholderTextColor={colors.muted}
                    style={styles.formInput}
                    value={checkoutName}
                  />
                  <TextInput
                    accessibilityLabel="Email address"
                    autoCapitalize="none"
                    keyboardType="email-address"
                    onChangeText={setCheckoutEmail}
                    placeholder="Email address"
                    placeholderTextColor={colors.muted}
                    style={styles.formInput}
                    value={checkoutEmail}
                  />
                  <Text style={styles.checkoutNote}>
                    Payment and delivery address are completed securely with PayPal. Prices are in {payPalCurrency}.
                  </Text>
                  {checkoutError ? <Text style={styles.errorMessage}>{checkoutError}</Text> : null}
                  <Pressable
                    accessibilityRole="button"
                    disabled={checkoutBusy}
                    onPress={() => void startCheckout()}
                    style={[styles.checkoutButton, checkoutBusy && styles.checkoutButtonDisabled]}
                  >
                    {checkoutBusy
                      ? <ActivityIndicator color="#ffffff" />
                      : <Text style={styles.checkoutButtonText}>Continue to PayPal</Text>}
                  </Pressable>
                </View>
              ) : !payPalEnabled && cartItems.length > 0 ? (
                <Text style={styles.checkoutNote}>
                  The shop has not enabled online payments yet. Your order remains saved in the cart.
                </Text>
              ) : null}
            </View>
          </SafeAreaView>
        </Modal> : null}

        <Modal
          animationType="slide"
          onRequestClose={() => setAccountOpen(false)}
          presentationStyle="pageSheet"
          visible={accountOpen}
        >
          <SafeAreaView style={styles.modalSafeArea}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>{accountUser ? 'Your account' : authMode === 'sign-in' ? 'Sign in' : authMode === 'sign-up' ? 'Create account' : 'Reset password'}</Text>
                <Text style={styles.modalSubtitle}>
                  {accountUser ? accountUser.email : 'Sync your saved dishes and order across devices.'}
                </Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => setAccountOpen(false)} style={styles.closeButton}>
                <Text style={styles.closeText}>×</Text>
              </Pressable>
            </View>
            {accountUser ? (
              <View style={styles.accountContent}>
                <Text style={styles.checkoutNote}>
                  Your saved dishes and order are synced to your Food 4 U account.
                </Text>
                <Text style={styles.checkoutHeading}>Order history</Text>
                {accountOrders.length === 0 ? (
                  <Text style={styles.checkoutNote}>No completed orders yet.</Text>
                ) : accountOrders.map((order) => (
                  <View key={order.id} style={styles.orderHistoryRow}>
                    <View>
                      <Text style={styles.cartItemName}>{new Date(order.createdAt).toLocaleDateString()}</Text>
                      <Text style={styles.checkoutNote}>{describeOrderStatus(order)}</Text>
                    </View>
                    <Text style={styles.totalPrice}>{formatPrice(order.total, order.currency)}</Text>
                  </View>
                ))}
                {authMessage ? <Text style={styles.errorMessage}>{authMessage}</Text> : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={authBusy}
                  onPress={() => void signOut()}
                  style={[styles.checkoutButton, styles.signOutButton]}
                >
                  {authBusy
                    ? <ActivityIndicator color={colors.orange} />
                    : <Text style={styles.signOutText}>Sign out</Text>}
                </Pressable>
              </View>
            ) : (
              <ScrollView contentContainerStyle={styles.accountContent} keyboardShouldPersistTaps="handled">
                <TextInput
                  accessibilityLabel="Email address"
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  onChangeText={setAuthEmail}
                  placeholder="Email address"
                  placeholderTextColor={colors.muted}
                  style={styles.formInput}
                  value={authEmail}
                />
                {authMode !== 'reset' ? (
                  <TextInput
                    accessibilityLabel="Password"
                    autoCapitalize="none"
                    autoComplete={authMode === 'sign-in' ? 'current-password' : 'new-password'}
                    onChangeText={setAuthPassword}
                    placeholder={authMode === 'sign-in' ? 'Password' : 'Password (12+ characters)'}
                    placeholderTextColor={colors.muted}
                    secureTextEntry
                    style={styles.formInput}
                    value={authPassword}
                  />
                ) : null}
                {authMessage ? <Text style={styles.errorMessage}>{authMessage}</Text> : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={
                    authBusy
                    || !authEmail.trim()
                    || (authMode === 'sign-up' && authPassword.length < 12)
                    || (authMode === 'sign-in' && authPassword.length < 1)
                  }
                  onPress={() => void submitAccountForm()}
                  style={[styles.checkoutButton, authBusy && styles.checkoutButtonDisabled]}
                >
                  {authBusy
                    ? <ActivityIndicator color="#ffffff" />
                    : <Text style={styles.checkoutButtonText}>
                      {authMode === 'sign-in' ? 'Sign in' : authMode === 'sign-up' ? 'Create account' : 'Send reset link'}
                    </Text>}
                </Pressable>
                {authMode === 'sign-in' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setAuthMessage('');
                      setAuthMode('reset');
                    }}
                    style={styles.authModeToggle}
                  >
                    <Text style={styles.authModeText}>Forgot your password?</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setAuthMessage('');
                    setAuthMode(authMode === 'sign-in' ? 'sign-up' : 'sign-in');
                  }}
                  style={styles.authModeToggle}
                >
                  <Text style={styles.authModeText}>
                    {authMode === 'sign-in' ? 'New to Food 4 U? Create an account' : 'Back to sign in'}
                  </Text>
                </Pressable>
                <Text style={styles.checkoutNote}>
                  {authMode === 'reset'
                    ? 'Password reset is available when the shop email service is configured.'
                    : 'Passwords must be at least 12 characters. Accounts are managed securely by the Food 4 U API.'}
                </Text>
              </ScrollView>
            )}
          </SafeAreaView>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

const colors = {
  paper: '#fffaf5',
  surface: '#ffffff',
  ink: '#18181b',
  muted: '#888888',
  line: '#eeeeee',
  orange: '#f97316',
  orangeLight: '#fff1e6',
  green: '#16a34a',
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  app: { flex: 1, backgroundColor: colors.paper },
  page: { paddingHorizontal: 18, paddingBottom: 28 },
  header: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  wordmark: { color: colors.ink, fontSize: 23, fontWeight: '900', letterSpacing: -1.2 },
  wordmarkAccent: { color: colors.orange },
  headerButton: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 13,
    backgroundColor: colors.surface,
  },
  headerButtonActive: { borderColor: colors.orange, backgroundColor: colors.orangeLight },
  headerButtonText: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  headerButtonTextActive: { color: colors.orange },
  promo: {
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 11,
    backgroundColor: colors.orange,
  },
  promoText: { color: '#ffffff', fontSize: 11, fontWeight: '800', letterSpacing: 0.2 },
  hero: {
    marginTop: 16,
    padding: 23,
    borderRadius: 20,
    backgroundColor: '#22231f',
  },
  eyebrow: { color: '#f9b18b', fontSize: 9, fontWeight: '800', letterSpacing: 1.5 },
  heroTitle: {
    maxWidth: 330,
    marginTop: 14,
    color: '#ffffff',
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1.3,
    lineHeight: 39,
  },
  heroBody: { marginTop: 12, color: '#e5e3dd', fontSize: 13, lineHeight: 20 },
  deliveryNote: { marginTop: 16, color: '#ffffff', fontSize: 11, fontWeight: '600' },
  menuHeading: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 28,
    marginBottom: 15,
  },
  eyebrowOrange: { color: colors.orange, fontSize: 9, fontWeight: '800', letterSpacing: 1.15 },
  sectionTitle: { marginTop: 5, color: colors.ink, fontSize: 27, fontWeight: '800', letterSpacing: -0.8 },
  resultCount: { paddingBottom: 4, color: colors.muted, fontSize: 11 },
  search: {
    height: 48,
    paddingHorizontal: 15,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 13,
  },
  categoryList: { gap: 8, paddingVertical: 14 },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  categoryChipSelected: { borderColor: colors.orange, backgroundColor: colors.orange },
  categoryText: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  categoryTextSelected: { color: '#ffffff' },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 14 },
  productCard: {
    width: '48.5%',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 17,
    backgroundColor: colors.surface,
  },
  imageWrap: { position: 'relative', aspectRatio: 1.08, backgroundColor: '#e9e5dd' },
  productImage: { width: '100%', height: '100%' },
  productTag: {
    position: 'absolute',
    top: 9,
    left: 9,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 8,
    fontWeight: '800',
  },
  favoriteButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.94)',
  },
  favoriteIcon: { color: colors.ink, fontSize: 20, lineHeight: 23 },
  favoriteActive: { color: colors.orange },
  productInfo: { padding: 10 },
  productTitleRow: { minHeight: 39, flexDirection: 'row', justifyContent: 'space-between', gap: 5 },
  productName: { flex: 1, color: colors.ink, fontSize: 12, fontWeight: '800', lineHeight: 16 },
  price: { color: colors.orange, fontSize: 11, fontWeight: '800' },
  productDetail: { minHeight: 32, marginTop: 4, color: colors.muted, fontSize: 10, lineHeight: 15 },
  addButton: {
    minHeight: 37,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 9,
    borderRadius: 10,
    backgroundColor: colors.orange,
  },
  addButtonText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },
  statusBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 170,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  statusText: { color: colors.muted, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  errorTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  retryButton: { marginTop: 4, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.orange },
  retryText: { color: '#ffffff', fontSize: 11, fontWeight: '800' },
  storageError: { marginTop: 12, color: '#a53b20', fontSize: 11 },
  footerNote: { marginTop: 24, marginBottom: 10, color: colors.muted, fontSize: 10, textAlign: 'center' },
  cartBar: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 18,
    marginBottom: 8,
    paddingHorizontal: 17,
    borderRadius: 14,
    backgroundColor: colors.ink,
  },
  cartBarDisabled: { backgroundColor: '#858585' },
  cartBarText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  modalSafeArea: { flex: 1, backgroundColor: colors.paper },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  modalTitle: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  modalSubtitle: { marginTop: 4, color: colors.muted, fontSize: 11 },
  closeButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.surface },
  closeText: { color: colors.ink, fontSize: 26, lineHeight: 30 },
  cartList: { paddingHorizontal: 20 },
  cartItem: { flexDirection: 'row', gap: 13, paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: colors.line },
  cartImage: { width: 76, height: 76, borderRadius: 12, backgroundColor: '#e9e5dd' },
  cartItemInfo: { flex: 1, justifyContent: 'center' },
  cartItemName: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  cartItemExtras: { marginTop: 2, color: colors.muted, fontSize: 11 },
  cartItemPrice: { marginTop: 4, color: colors.orange, fontSize: 12, fontWeight: '700' },
  quantityControl: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
    paddingHorizontal: 5,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
  },
  quantityButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  quantityButtonText: { color: colors.orange, fontSize: 18, fontWeight: '700' },
  quantityText: { minWidth: 12, color: colors.ink, fontSize: 11, textAlign: 'center' },
  cartSummary: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20, borderTopWidth: 1, borderTopColor: colors.line },
  orderHistoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  grandTotalRow: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.line },
  feeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  feeLabel: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  trackingCard: {
    marginTop: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.orange,
    borderRadius: 16,
    backgroundColor: colors.orangeLight,
  },
  trackingHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  trackingEyebrow: { color: colors.orange, fontSize: 9, fontWeight: '800', letterSpacing: 1.2 },
  trackingDismiss: { color: colors.orange, fontSize: 11, fontWeight: '700' },
  trackingTitle: { marginTop: 6, color: colors.ink, fontSize: 18, fontWeight: '800' },
  trackingProgress: { flexDirection: 'row', gap: 5, marginTop: 10 },
  trackingStep: { flex: 1, height: 5, borderRadius: 999, backgroundColor: '#f6d7c2' },
  trackingStepReached: { backgroundColor: colors.orange },
  trackingNote: { marginTop: 8, color: colors.muted, fontSize: 11 },
  totalLabel: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  totalPrice: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  checkoutNote: { marginTop: 10, color: colors.muted, fontSize: 11, lineHeight: 16 },
  checkoutForm: { marginTop: 15, gap: 9 },
  checkoutHeading: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  formInput: {
    minHeight: 46,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 13,
  },
  checkoutButton: {
    minHeight: 47,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    borderRadius: 13,
    backgroundColor: colors.orange,
  },
  checkoutButtonDisabled: { opacity: 0.58 },
  checkoutButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  errorMessage: { marginTop: 9, color: '#b42318', fontSize: 12, lineHeight: 17 },
  accountContent: { gap: 10, paddingHorizontal: 20, paddingVertical: 20 },
  authModeToggle: { alignItems: 'center', paddingVertical: 10 },
  authModeText: { color: colors.orange, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  signOutButton: { borderWidth: 1, borderColor: colors.orange, backgroundColor: colors.surface },
  signOutText: { color: colors.orange, fontSize: 12, fontWeight: '800' },
});
