# Food 4 U

A responsive food delivery demo called Food 4 U, built with HTML, CSS, and vanilla JavaScript. Its Node.js backend serves a locally photographed menu and supports self-hosted email/password accounts, Google and GitHub sign-in, PayPal checkout, and a real order flow with persistent customer data.

## What's new

This release adds the customer account and checkout flow: shoppers can sign up, sign in, recover passwords by email, and keep cart and saved-item data synced to their account. The API also supports optional OAuth sign-in, PayPal sandbox checkout, and secure session handling for authenticated users.

The storefront still includes browsing, category filtering, search, sorting, favorites, and the local demo experience, but the backend now supports account-aware persistence instead of relying on browser-only state alone.

## Run locally

Requirements: Node.js 20.19+.

Install the project dependencies:

```sh
npm install
```

## Mobile app (Android and iOS)

The Expo app lives in `mobile/` and reuses the storefront API. It currently
supports menu browsing, search, category filters, saved dishes, account sign-in,
account order history, a locally persisted order, and PayPal checkout when
enabled by the API.

Install and start the mobile app:

```sh
cd mobile
npm install
Copy-Item .env.example .env
npm start
```

Set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_ASSET_URL` in `mobile/.env` to
addresses reachable from the device. The example uses Android Emulator host
addresses. For a physical phone, replace `10.0.2.2` with this computer's LAN
IPv4 address, bind the API to `0.0.0.0` (`$env:HOST='0.0.0.0'; npm run api`),
and allow its port through Windows Firewall on a private network. For iOS
Simulator, use `http://127.0.0.1:3001` and `http://127.0.0.1:5173`. Keep the
API and Vite servers running while developing. Use HTTPS endpoints for a
deployed build.

Use Expo Go to preview on a device. Native release builds use EAS Build.

To preview the mobile app in a desktop browser, set `EXPO_PUBLIC_API_URL` and
`EXPO_PUBLIC_ASSET_URL` in `mobile/.env` to the public HTTPS preview service,
then run `npx expo start --web` from `mobile/` with `APP_VARIANT=demo` and
`EXPO_PUBLIC_DEMO_MODE=true`. The preview API allows browser requests from
Expo's default localhost web origins and remains limited to demo features.

### Free Android demo build

The `uptodown-demo` EAS profile creates an installable Android APK for
menu-browsing demos only. It hides account features and disables checkout.
It requires a public HTTPS preview API URL; the free Render preview is not
suitable for customer accounts, payments, or durable orders. Configure
`EXPO_PUBLIC_API_URL` in the Expo project's **preview** environment, then from
`mobile/` run:

```sh
npx eas-cli@latest login
npx eas-cli@latest build --profile uptodown-demo --platform android
```

The resulting APK can be tested on a device before uploading it through the
Uptodown Developers Console. Confirm Uptodown's current package, signing, and
listing requirements in the console. Do not present this demo as a live
ordering service.

### Prepare a store release

Production builds intentionally fail until the required release settings are
configured. Create a public HTTPS API deployment and privacy policy first, then
set these variables in the Expo project's **production** environment (never
commit store credentials):

- `EXPO_PUBLIC_API_URL`: deployed API base URL.
- `PRIVACY_POLICY_URL`: public privacy policy URL.
- `ANDROID_PACKAGE`: final Android application ID using a domain you control.
- `IOS_BUNDLE_IDENTIFIER`: final iOS bundle ID using a domain you control.

The app also needs active Expo, Google Play Console, and Apple Developer
accounts. From `mobile/`, sign in to Expo, configure the project with EAS, then
build both platforms:

```sh
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest build --profile production --platform all
```

Review the signed builds on real Android and iOS devices, and verify production
API access, account recovery email delivery, PayPal sandbox/live settings, and
order capture before submitting. Configure each store's listing, screenshots,
support contact, privacy disclosures, age rating, and tax/business details in
its console. Apple builds require App Store Connect access; EAS can build them
remotely from Windows. Only submit after the store listing and privacy/data
disclosures are complete:

```sh
npx eas-cli@latest submit --platform android --profile production
npx eas-cli@latest submit --platform ios --profile production
```

The Android submit profile currently targets the Play Console internal testing
track. Store submission credentials are configured through the respective
consoles/EAS, not checked into this repository.

For local account or OAuth configuration, copy `.env.example` to `.env` and add credentials there. Never commit `.env`; it can contain private provider and payment secrets.

The storefront's menu assistant uses an OpenAI-compatible chat completions server. Set `LLM_API_KEY` in `.env`; `LLM_API_BASE_URL` defaults to `http://127.0.0.1:31415/v1` and `LLM_MODEL` defaults to `auto` so the gateway can choose an available configured route. Set `LLM_MODEL` to a specific model such as `qwen3.8-27b` to pin it. Both `npm run api` and `npm start` load `.env`. Restart the backend after changing these settings. The browser sends chat messages to the backend, which keeps the bearer key private and adds the current menu to the assistant context. For a Render deployment, set `LLM_API_KEY` and `LLM_API_BASE_URL` in the service environment; the configured chat server must be reachable from Render, since `127.0.0.1` there refers to the Render instance. Rotate any key that has been shared in a conversation before adding it to `.env` or a deployment setting.

Start the backend and storefront in separate terminals from the project directory:

```sh
npm run api
```

```sh
npm run dev
```

The development server listens on all network interfaces. To use the app on a
phone or another device on the same Wi-Fi, find this computer's IPv4 address
with `ipconfig` and open `http://<computer-ip>:5173` on that device. Keep both
servers running, and allow Node.js through Windows Firewall on private networks
if prompted. Guest Wi-Fi or router client isolation may prevent devices from
reaching each other.

This makes the storefront available on the local network; it does not make
OAuth callbacks work on other devices. The app builds OAuth callback URLs from
`APP_ORIGIN`, and `localhost` or `127.0.0.1` always refers to the device using
the browser. For OAuth on multiple devices, use one public HTTPS origin (for
example, a stable custom-domain tunnel or an account-enabled deployment), set
`APP_ORIGIN` to that exact origin, and register the matching callback URL with
each provider. A temporary tunnel URL must be updated in `.env` and the OAuth
provider settings if it changes.

The Render Blueprint below is a public preview, not an account-enabled
deployment: it disables customer accounts and PayPal checkout. It cannot be
used for OAuth sign-in without changing the deployment configuration.

## Deploy a public preview

The Render Blueprint in `render.yaml` builds and serves the storefront and API from one web service. Connect the repository to Render and create a Blueprint instance. The preview disables customer accounts and PayPal checkout; do not add live payment credentials to this preview.

Render's free web service may spin down after inactivity, so it is suitable for a public preview but not an always-on store. Free instances can also have ephemeral storage. Accounts and checkout are disabled to avoid relying on that storage. Upgrade to an always-on plan and choose durable storage before enabling customer accounts or payments.

### Customer email accounts

The built-in account feature does not need Supabase or another identity provider. Customers can create an account and sign in using an email address and a password of at least 12 characters. The backend stores a salted scrypt password hash (never the raw password) and issues a random, `HttpOnly`, `SameSite=Strict` session cookie. Sessions last up to seven days and a new sign-in replaces the account's previous session.

Account credentials and reset tokens are stored in `data/auth.json`, which is git-ignored. Per-user cart and favorites are kept in `data/accounts.sqlite`, using SQLite for reliable account-scoped data. This local setup is intended for development and testing; before opening registration to customers, move to a durable, access-controlled database and configure backups. On production, set `APP_ORIGIN` to the exact public HTTPS origin of the storefront (for example, `https://shop.example.com`). Production mode requires this setting and marks session cookies `Secure`. Local development can leave it unset.

Email/password signup addresses are not verified. Password reset is supported when SMTP delivery is configured. Set `SMTP_HOST`, `SMTP_PORT`, and `SMTP_FROM`, then either set both `SMTP_USER` and `SMTP_PASSWORD` or leave both blank for a trusted relay. Use `SMTP_SECURE=true` for implicit TLS (normally port 465); port 587 uses STARTTLS. Reset links are single-use, expire after 15 minutes, and invalidate existing sessions when used. Reset requests are rate-limited with other account mutations and return the same response whether or not an account exists. Password reset is unavailable in the public preview and when SMTP is not configured. For multi-instance production hosting, use shared rate limiting and persistent account storage.

Example SMTP configuration:

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-smtp-user
SMTP_PASSWORD=your-smtp-password
SMTP_FROM=Food 4 U <support@example.com>
```

Keep SMTP credentials private and configure them as deployment secrets in production. Delivery failures are logged by the API, and undelivered reset tokens are revoked.

### Google and GitHub sign-in

Email/password sign-in remains available. To enable Google, create a Google OAuth **Web application** client and configure its authorized redirect URI as `${APP_ORIGIN}/api/auth/google/callback`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

To enable GitHub, create an OAuth App in GitHub **Settings → Developer settings → OAuth Apps**. Set its homepage URL to your storefront and its callback URL to `${APP_ORIGIN}/api/auth/github/callback`, then set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. GitHub sign-in requests the `user:email` scope and uses a verified email returned by GitHub; keep the client secret on the server.

Set `APP_ORIGIN` to the exact storefront origin used by customers and register callback URLs with the same scheme, host, and port. Local development defaults to `http://127.0.0.1:5173`; configure the matching callback URL in each provider. Google uses authorization code flow with PKCE, state, and nonce checks. GitHub uses authorization code flow with state validation. Provider settings are optional, and their buttons appear only when configured. Keep all provider secrets in ignored `.env` locally and deployment secrets in production. OAuth transaction state is held in the API process, so run one API instance unless that state is moved to shared storage.

### Configure PayPal sandbox payments

1. Create a PayPal developer account and a **sandbox REST app**. Copy its client ID and secret.
2. Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell, or `cp .env.example .env` in a POSIX shell).
3. Add the sandbox app credentials to `.env`:

   ```dotenv
   PAYPAL_CLIENT_ID=your-sandbox-client-id
   PAYPAL_CLIENT_SECRET=your-sandbox-secret
   PAYPAL_ENV=sandbox
   PAYPAL_CURRENCY=USD
   ```

4. Restart `npm run api`. Use a PayPal sandbox personal test account to complete checkout.

The PayPal JavaScript SDK collects payment details; the server creates the order from catalog prices and captures it only after approval. Secret credentials stay on the server. The current checkout charges the product subtotal in USD; it does not calculate shipping fees or tax. For production, set `PAYPAL_ENV=live` and use the **live** credentials from a PayPal Business account only after verifying that PayPal supports receiving merchant payments and payouts for the business's country and currency. The owner is in Nigeria; confirm eligibility and USD settlement/payout options directly with PayPal before switching to live mode. Do not use live credentials during development.

For production, configure a PayPal webhook at the public HTTPS URL `https://your-domain/api/paypal/webhook` and set its ID as `PAYPAL_WEBHOOK_ID`. The server verifies webhook signatures and records completed, reversed, and refunded captures. Local Vite development proxies `/api` to the backend; the API listens on `http://127.0.0.1:3001`.

Available API endpoints:

- `GET /api/health` — backend health check.
- `POST /api/auth/signup` — creates an account with a salted password hash.
- `POST /api/auth/login` — checks credentials and sets a server-managed session cookie.
- `GET /api/auth/google/start` and `GET /api/auth/google/callback` — Google OpenID Connect sign-in.
- `GET /api/auth/github/start` and `GET /api/auth/github/callback` — GitHub OAuth sign-in.
- `POST /api/auth/password-reset/request` — sends a single-use reset link when the email belongs to an account.
- `POST /api/auth/password-reset/complete` — changes the password using a valid reset token and revokes existing sessions.
- `GET /api/auth/me` — returns the profile for the current session.
- `POST /api/auth/logout` — invalidates the current session and clears its cookie.
- `GET /api/products` — catalog, optionally filtered with `category` or `search` query parameters.
- `POST /api/chat/completions` — sends a menu assistant conversation to the configured OpenAI-compatible chat server.
- `GET /api/paypal/config` — public checkout configuration (never returns the secret).
- `POST /api/paypal/orders` — validates cart items and creates a PayPal order using server-side prices.
- `POST /api/paypal/orders/:id/capture` — captures an approved PayPal order and confirms the captured amount.
- `POST /api/paypal/webhook` — verifies PayPal webhook signatures and syncs payment events.

Orders are stored in `data/orders.json`, which is git-ignored and contains customer contact/shipping details and payment references. This file-based store is suitable for local testing only; before accepting live payments, replace it with a durable, access-controlled database and configure backups and retention. Keep `.env` and live credentials private.

Vite serves the app locally and refreshes the browser when files change. To create a production build:

```sh
npm run build
```

The build output is written to `dist/`.

## Images

Menu photography is stored locally in `public/assets/food/`. The sample menu uses 14 dishes with distinct photos; replace the demo menu, descriptions, and images with the restaurant's actual offerings before accepting customer orders. The older `public/assets/products/` clothing photos are not used by the food menu.
The Food 4 U brand image at `public/food-4-u-favicon.jpg` is used as the browser favicon.

![Cheeseburger from the Food 4 U menu](public/assets/food/burger-classic.jpg)

![Pizza from the Food 4 U menu](public/assets/food/pizza-margherita.jpg)

![Ramen from the Food 4 U menu](public/assets/food/noodles-ramen.jpg)

## Tests

```sh
npm test
```

## Notes

- Signed-in customers keep their cart and saved products in their account data (`data/accounts.sqlite`); guest carts remain browser-local.
- Account passwords are never stored in browser storage; authentication uses an `HttpOnly` session cookie.
- Sandbox payments are simulated by PayPal; live payments transfer real funds.
