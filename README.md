# Food 4 U

A responsive food delivery demo. The storefront is built with HTML, CSS, and
vanilla JavaScript (served by Vite), backed by a dependency-light Node.js API
that serves a locally photographed menu and handles accounts, orders, and
PayPal checkout. An Expo app in `mobile/` brings the same menu to Android and
iOS.

![Party jollof rice with fried chicken from the Food 4 U menu](public/assets/food/jollof-rice.jpg)

## Features

- **Menu browsing:** category filters, search, sorting, and saved dishes (favorites).
- **Dish add-ons:** customers can customize a dish in its details (extra cheese, a large portion, "no onions"). Each add-on has its own price, and the server prices it with the dish.
- **Compare dishes:** tap **Compare** on up to three dish photos, then open the comparison to see price, rating, ingredients and add-ons side by side, with the best price and top rating marked. Dishes can be added to the order straight from the comparison.
- **Promo codes:** percent-off, amount-off, or free-delivery codes with optional minimum order, use limit, and expiry. You create them in the kitchen dashboard, and customers enter them at checkout.
- **Order again:** signed-in customers can put any past order back in their cart in one click from their order history.
- **Accounts:** self-hosted email/password sign-up and sign-in, with optional Google sign-in and password reset by email.
- **Synced data:** signed-in customers keep their cart and favorites on the server. Guest carts stay in the browser.
- **Pay on delivery:** customers order on the website with their phone, address and delivery notes, and pay the rider in cash or by transfer.
- **Order emails:** you get an email for every new order; customers get a confirmation with a tracking link, and another when the rider leaves.
- **Checkout:** PayPal (sandbox or live). The server prices each order from the menu, adds delivery and tax, and captures payment only after approval.
- **Kitchen dashboard:** an admin page at `/admin` for moving orders through their statuses and changing menu prices and availability. New orders appear live.
- **Live order tracking:** an illustrated tracking screen (chef at the stove, rider on a scooter, food at the door) with an estimated arrival time. It updates by itself as the kitchen moves the order along.
- **Mobile app:** an Expo (React Native) app for Android and iOS that uses the same API.

## Contents

- [Quick start](#quick-start)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Customer accounts](#customer-accounts)
- [PayPal payments](#paypal-payments)
- [Pay on delivery and order emails](#pay-on-delivery-and-order-emails)
- [Delivery fees and tax](#delivery-fees-and-tax)
- [Dish add-ons](#dish-add-ons)
- [Promo codes](#promo-codes)
- [Kitchen dashboard](#kitchen-dashboard)
- [Live order tracking](#live-order-tracking)
- [Testing on other devices](#testing-on-other-devices)
- [Storage](#storage)
- [Deploy on Vercel](#deploy-on-vercel)
- [Deploy a public preview](#deploy-a-public-preview)
- [Mobile app](#mobile-app-android-and-ios)
- [API reference](#api-reference)
- [Tests and CI](#tests-and-ci)
- [Data and security notes](#data-and-security-notes)

## Quick start

Requirements: **Node.js 20.19+**.

```sh
npm install
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

Every setting in `.env` is optional for local development. Without any
credentials the storefront runs, and Google sign-in, password reset, and PayPal
checkout stay hidden or disabled.

Start the API and the storefront in two terminals:

```sh
npm run api    # API on http://127.0.0.1:3001
```

```sh
npm run dev    # Storefront on http://localhost:5173 (proxies /api to the API)
```

| Script            | What it does                                                  |
| ----------------- | ------------------------------------------------------------- |
| `npm run dev`     | Vite dev server with live reload, listening on all interfaces |
| `npm run api`     | Starts the API and loads `.env` if it exists                  |
| `npm start`       | Same as `api`; used in production                             |
| `npm run build`   | Production build of the storefront into `dist/`               |
| `npm run preview` | Serves the built `dist/` locally                              |
| `npm test`        | Runs the Node.js test suite                                   |

## Project structure

```
.
├── index.html          Storefront page (UI, styles, client logic)
├── admin.html          Kitchen dashboard page (served at /admin)
├── src/auth.js         Browser-side account, sign-in, and order-tracking code
├── src/admin.js        Kitchen dashboard logic
├── src/tracking.js     Order tracking screen and its illustrations
├── server.js           API server: auth, account data, orders, PayPal, static files
├── server/catalog.js   Menu catalog served by /api/products
├── server/store.js     Postgres storage (Neon on Vercel, embedded PGlite locally)
├── api/index.js        Vercel entry point that runs server.js as a function
├── scripts/            One-off tools, such as importing older data files
├── server.test.js      API tests (node --test)
├── public/             Static assets: menu photos, favicon
├── data/               Local database and older data files (git-ignored)
├── mobile/             Expo app for Android and iOS
├── render.yaml         Render Blueprint for the public preview
├── vercel.json         Vercel build, function and routing settings
└── vite.config.js      Dev server config and /api proxy
```

## Configuration

Settings come from `.env` locally and from deployment secrets in production.
Never commit `.env`.

| Variable                                    | Purpose                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `PORT`, `HOST`                              | API listen address. Defaults to `3001` on `127.0.0.1`.                                                  |
| `NODE_ENV`                                  | `production` requires `APP_ORIGIN` and marks session cookies `Secure`.                                  |
| `APP_MODE`                                  | `preview` turns off accounts and checkout (used by the Render Blueprint).                               |
| `APP_ORIGIN`                                | Exact public origin of the storefront, e.g. `https://shop.example.com`. Used for OAuth and reset links. |
| `AUTH_COOKIE_SECURE`                        | `true` forces `Secure` cookies outside production.                                                      |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`  | Turn on Google sign-in.                                                                                 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`     | Mail server for password reset emails.                                                                  |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`   | Mail credentials and sender address.                                                                    |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`  | Turn on PayPal checkout.                                                                                |
| `PAYPAL_ENV`                                | `sandbox` (default) or `live`.                                                                          |
| `CURRENCY`                                  | The shop's currency (default `NGN`, naira). Menu prices in `server/catalog.js`, fees, and promo amounts are all in it. PayPal is turned off when it is `NGN`, because PayPal does not accept naira. `PAYPAL_CURRENCY` is accepted as an older name. |
| `PAYPAL_WEBHOOK_ID`                         | Turns on verified PayPal webhook handling.                                                              |
| `ADMIN_EMAILS`                              | Comma-separated account emails that can open the kitchen dashboard.                                     |
| `DELIVERY_FEE`                              | Flat delivery fee per order, e.g. `1500` (₦1,500). Default `0`.                                         |
| `FREE_DELIVERY_THRESHOLD`                   | Orders with a subtotal at or above this get free delivery. `0` (default) turns it off.                  |
| `TAX_RATE`                                  | Tax percentage added to item prices, e.g. `7.5`. Default `0`.                                           |
| `PAY_ON_DELIVERY`                           | `false` turns off pay-on-delivery ordering on the website. On by default (off in preview mode).         |
| `ORDER_NOTIFICATION_EMAIL`                  | Comma-separated emails that receive new orders. Defaults to `ADMIN_EMAILS`. Needs SMTP.                 |
| `WHATSAPP_NUMBER`                           | Your shop's WhatsApp number in international format, such as `+2348012345678`. Shows a "Send order on WhatsApp" button after checkout. |
| `DELIVERY_ETA_MINUTES`                      | Minutes from order to estimated arrival, shown to customers and the kitchen. Default `35`.              |

Restart the API after you change `.env`.

## Customer accounts

### Email and password

Accounts are self-hosted. No Supabase or other identity provider is needed.

- Passwords must be at least 12 characters and are stored only as salted scrypt hashes.
- Sessions use a random `HttpOnly`, `SameSite=Strict` cookie and last up to seven days. Signing in replaces the account's previous session.
- Email addresses are not verified at sign-up.
- Accounts, password hashes, sessions, reset tokens, carts and favorites are stored in the database (see [Storage](#storage)).

This storage is meant for development and testing. Before you open
registration to real customers, move it to a durable, access-controlled
database with backups.

### Password reset (SMTP)

Password reset works only when SMTP is configured. Without SMTP, and in the
public preview, it is unavailable.

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false        # true for implicit TLS (normally port 465); 587 uses STARTTLS
SMTP_USER=your-smtp-user # leave both user and password blank for a trusted relay
SMTP_PASSWORD=your-smtp-password
SMTP_FROM=Food 4 U <support@example.com>
```

- Reset links can be used once and expire after 15 minutes.
- Using a link signs out the account's existing sessions.
- A reset request gets the same response whether or not the account exists, and requests are rate-limited.
- When delivery fails, the API logs the error and revokes the unsent token.

### Google sign-in (optional)

1. Create a Google OAuth **Web application** client.
2. Add the authorized redirect URI `${APP_ORIGIN}/api/auth/google/callback`. For local development, `APP_ORIGIN` defaults to `http://127.0.0.1:5173`.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

The Google button appears only when both values are set. Sign-in uses the
authorization code flow with PKCE, state, and nonce checks. OAuth transaction
state is kept in memory in the API process, so run a single API instance unless
you move that state to shared storage.

## PayPal payments

1. Create a PayPal developer account and a **sandbox REST app**.
2. Add its credentials to `.env`:

   ```dotenv
   PAYPAL_CLIENT_ID=your-sandbox-client-id
   PAYPAL_CLIENT_SECRET=your-sandbox-secret
   PAYPAL_ENV=sandbox
   CURRENCY=USD
   ```

   PayPal does not accept naira, so it only switches on when `CURRENCY` is one it supports (such as `USD`). With `CURRENCY=USD`, change the prices in `server/catalog.js` and your fees to dollar amounts too. A naira shop takes pay on delivery; for card payments in naira, a Nigerian provider such as Paystack or Flutterwave would be needed.

3. Restart `npm run api`, then pay with a PayPal sandbox personal test account.

How checkout works:

- The PayPal JavaScript SDK collects payment details in the browser. The client secret never leaves the server.
- The server builds each order from catalog prices, not prices sent by the client, and captures it only after the customer approves.
- Checkout charges the item subtotal plus any [delivery fee and tax](#delivery-fees-and-tax) you configure.
- Orders are stored in the database. They hold customer contact and delivery details, so treat the database as sensitive.

**Going live:** set `PAYPAL_ENV=live` and use live credentials from a PayPal
Business account. Before you switch, confirm with PayPal that the business's
country (Nigeria) can receive merchant payments, USD settlement, and payouts.
Register a webhook at `https://your-domain/api/paypal/webhook` and set
`PAYPAL_WEBHOOK_ID`. The server verifies webhook signatures and records
completed, reversed, and refunded captures. Never use live credentials during
development.

## Pay on delivery and order emails

The website checkout places real orders. Customers enter their name, phone, email, delivery address and optional notes for the rider, then pay the rider in cash or by bank transfer when the food arrives. The tracking screen opens as soon as the order is placed.

- The order goes straight into the kitchen dashboard (with a chime) and is marked **Pay on delivery**. When you mark it delivered, it counts as paid.
- One connection can place at most 5 orders in 15 minutes, to slow down spam.
- The checkout remembers the customer's details on their device for next time.
- Set `PAY_ON_DELIVERY=false` to switch it off; the checkout then goes back to a demo that takes no orders.

**Emails** go out through the same SMTP settings as password reset, so nothing new is needed if those already work:

| Email | Sent to | When |
| --- | --- | --- |
| New order: customer, phone, address, notes, items, totals, and a dashboard link | `ORDER_NOTIFICATION_EMAIL`, or `ADMIN_EMAILS` if that's unset | Every new order (pay on delivery or PayPal) |
| Order confirmation with arrival time and a live tracking link | The customer | When the order is placed |
| "Your rider is on the way" | The customer | When you click *Send out for delivery* |
| "Your order was cancelled" | The customer | When you cancel an order |

Emails are sent in the background, so a slow mail server never delays the customer; failures are logged by the API. Without SMTP, orders still work, just without emails. The tracking link in the confirmation email opens the tracking screen on any device.

## Delivery fees and tax

The server adds delivery and tax to every order, so the browser or app can't change them.

```dotenv
DELIVERY_FEE=1500            # flat fee per order (₦1,500)
FREE_DELIVERY_THRESHOLD=20000  # free delivery when the subtotal is at least ₦20,000; 0 turns it off
TAX_RATE=7.5                 # percent of item prices; use your local sales tax or VAT rate
```

- Tax is calculated per item and rounded to the cent for each unit, so PayPal's item breakdown always adds up to the tax total.
- No tax is charged on the delivery fee.
- The PayPal order lists the items, delivery (as `shipping`), and tax separately.
- The storefront's cart and checkout, and the mobile cart, get their totals from `POST /api/checkout/quote`.
- All three settings default to `0`, so nothing is added until you set them. Restart the API after changing them.

## Dish add-ons

Each dish category has its own add-ons, defined in `categoryExtras` in `server/catalog.js` (for example, rice dishes offer extra fried chicken, extra dodo, moi moi, coleslaw, and "less pepper"). Free changes have a price of `0`.

- Customers tick add-ons in a dish's details. The price and the **Add to order** button update as they choose. The quick **Add to order** button on a menu card adds the dish without add-ons.
- The same dish with different add-ons becomes a separate cart line, and the add-ons are shown in the cart, the tracking screen, emails, the kitchen dashboard, and the PayPal item list.
- The server prices each add-on from the catalog and refuses add-ons the dish doesn't offer. Tax is charged on the dish plus its add-ons.
- To change add-ons, edit `categoryExtras` and restart the API. Add-on ids only need to be unique within a dish. Carts that hold a removed add-on drop it the next time they load.
- The mobile app keeps add-ons chosen on the website in a synced cart, but doesn't offer them yet.

## Promo codes

Create codes in the kitchen dashboard under **Promo codes**:

| Setting | Meaning |
| --- | --- |
| Code | 3 to 20 letters, numbers, `-` or `_`. Not case-sensitive for customers. |
| Discount | **Percent off** (1–100), **Amount off** (in your checkout currency), or **Free delivery**. |
| Minimum order | The food subtotal needed before the code works. Optional. |
| Use limit | How many orders can use the code in total. Optional; leave it empty for no limit. |
| Last day | The code stops working after the end of this day. Optional. |

- Customers type the code at checkout and click **Apply**. The checkout shows the discount, or explains why the code doesn't apply (unknown, paused, expired, used up, or under the minimum).
- Discounts come off the food subtotal. Tax is still charged on menu prices, and free delivery over `FREE_DELIVERY_THRESHOLD` is checked against the subtotal *after* the discount.
- A use is counted when a pay-on-delivery order is placed, or when a PayPal payment is captured. Cancelling an order doesn't give the use back.
- Pause a code with its switch to stop new orders from using it, or delete it. Past orders keep the code and discount they had.
- There is no per-customer limit, so anyone who knows a code can use it until it runs out. Use a use limit for one-off codes.

## Kitchen dashboard

The dashboard at **`/admin`** (`/admin.html` while running `npm run dev`) is for the restaurant team:

- **Orders:** paid orders appear as cards with the customer's name, email, delivery address, items, and totals. One button moves each order to its next step: *Start preparing* → *Send out for delivery* → *Mark delivered*. Orders can also be cancelled, which asks for confirmation first. New orders appear live with a notification. Filters show active orders, all paid orders, orders awaiting payment, or everything.
- **Promo codes:** create, pause, and delete discount codes, and see how often each was used. See [Promo codes](#promo-codes).
- **Menu:** change any dish's price, or take it off the menu. Hidden dishes disappear from the storefront and the app, and orders that include them are refused. Changes apply to new orders straight away. They're saved in the database; the default menu in `server/catalog.js` is left unchanged.

To give someone access:

1. Have them create an account on the storefront (or create it yourself).
2. Add the account's email to `ADMIN_EMAILS` (comma-separated for several people) and restart the API.
3. They sign in on the storefront. The account dialog then shows a link to the dashboard.

> **Create the admin account before adding its email to `ADMIN_EMAILS`.** Email addresses aren't verified at sign-up, so if an email is listed before anyone has registered it, whoever registers it first becomes an admin.

Delivered and cancelled orders are final and can't be changed. Cancelling an order doesn't refund it. Issue the refund in PayPal; the webhook then records it.

## Live order tracking

When the kitchen updates an order, customers see the change right away:

- **Website:** signed-in customers see each order's progress in their account dialog. While an order is in progress, the page keeps a live connection to `GET /api/account/orders/events` (Server-Sent Events). Each status change updates the order history and shows a notification, even when the dialog is closed.
- **Mobile app:** after a successful payment, a tracking card appears at the top of the menu. It checks `GET /api/orders/:id` every 15 seconds until the order is delivered or cancelled, and works for guests as well as signed-in customers. React Native has no built-in `EventSource`, so the app checks periodically instead of keeping a live connection.

Guests follow their order with a random tracking token that the server returns when the order is created. The server stores only a hash of it. Requests without a valid token or the owner's session get a `404`, so order IDs can't be probed.

On the website, the tracking screen shows an illustration for each step (receipt, chef at the stove, rider on a scooter, bag at the door), the estimated arrival time, a timeline with the time of each step, and the order details. A floating **Track your order** button stays on the page until the order is delivered, and customers get a pop-up when the status changes. Signed-in customers can reopen any order from their account with **Track live**.

Live connections are held in the API process. When the server uses a shared database (`DATABASE_URL`, as on Vercel), each instance with open connections also checks the database every 3 seconds for orders changed elsewhere, so updates reach customers whichever instance they're connected to. On Vercel a connection lasts up to 4 minutes, then the browser reconnects by itself.

## Testing on other devices

The dev server listens on all network interfaces. To open the storefront on a
phone on the same Wi-Fi, find this computer's IPv4 address with `ipconfig` and
browse to `http://<computer-ip>:5173`. Allow Node.js through Windows Firewall on
private networks if prompted. Guest Wi-Fi networks and routers with client
isolation can block this.

Google sign-in will not work this way. Callback URLs are built from
`APP_ORIGIN`, and `localhost` always points at the device running the browser.
To use Google sign-in from several devices, serve the app from one public HTTPS
origin, such as a stable tunnel (the Vite config allows `*.trycloudflare.com`)
or an account-enabled deployment. Set `APP_ORIGIN` to that origin and register
the matching callback with Google. If a temporary tunnel URL changes, update it
in both places.

## Storage

The server keeps everything in Postgres: accounts, sessions and password resets, orders, saved carts and favorites, menu changes, promo codes, and Google sign-in state. The code is in `server/store.js`.

- **With `DATABASE_URL` set** (Vercel, or any host), it connects to that database, for example a free Neon database. Tables are created on first use.
- **Without it** (local development and tests), it runs PGlite, a full Postgres inside Node, and keeps the files in `data/database/`. Nothing needs installing.

Older versions stored data in `data/auth.json`, `data/orders.json` and `data/accounts.sqlite`. To copy those into the database, run:

```bash
node --env-file-if-exists=.env scripts/import-local-data.js
```

It fills the `DATABASE_URL` database if one is set, otherwise `data/database/`. It skips records that are already there and never changes the old files.

## Deploy on Vercel

`vercel.json` builds the storefront with Vite and serves it from Vercel's CDN. `api/index.js` runs `server.js` as one Vercel Function for every `/api` request, so sign-in, ordering, the kitchen dashboard and live tracking all work.

1. Import the GitHub repository as a Vercel project. Vercel reads `vercel.json`, so no build settings need changing.
2. Add a Postgres database from the Vercel Marketplace (Neon has a free plan) and connect it to the project. This sets `DATABASE_URL`. The function refuses to start on Vercel without it.
3. Add the settings from [Configuration](#configuration) under **Settings → Environment Variables**. Set `APP_ORIGIN` to the site's public address (such as `https://food4u.shop`) and `NODE_ENV=production`. Don't copy `AUTH_COOKIE_SECURE`; the default is right for HTTPS.
4. For Google sign-in, add `https://<your domain>/api/auth/google/callback` as an authorized redirect URI in Google Cloud Console.
5. To bring over existing data, run the import script above with the Neon `DATABASE_URL`.

Each push to `main` deploys again. Rate limits for sign-in and orders are counted per function instance, so they're looser on Vercel than on a single server.

## Deploy a public preview

`render.yaml` is a Render Blueprint that builds the storefront and serves it
and the API from one free web service. To deploy, connect the repository to
Render and create a Blueprint instance.

The Blueprint also adds the custom domains `food4u.shop` and `www.food4u.shop`
(`www` redirects to the main domain). To make them work, add the DNS records
that Render shows under **Settings → Custom Domains** at the domain registrar:
usually an `A` record for `food4u.shop` pointing to Render's IP address and a
`CNAME` record for `www` pointing to the service's `onrender.com` address.
Render then issues a free HTTPS certificate. DNS changes can take a few minutes
to a few hours to spread.

The preview sets `APP_MODE=preview`, which **turns off customer accounts and
PayPal checkout**. Free Render instances sleep when idle and can lose stored
files, so they can't hold accounts or orders safely. Never add live payment
credentials to the preview. Before you enable accounts or payments in a real
deployment, move to an always-on plan with durable storage and set
`APP_ORIGIN`. For multi-instance hosting, also move rate limiting and OAuth
state to shared storage.

## Mobile app (Android and iOS)

The Expo app in `mobile/` uses the storefront API. It supports menu browsing,
search, category filters, saved dishes, sign-in, order history, a locally saved
order, and PayPal checkout when the API has it turned on.

```sh
cd mobile
npm install
cp .env.example .env     # PowerShell: Copy-Item .env.example .env
npm start                # then open in Expo Go, or press a / i for emulators
```

Point `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_ASSET_URL` in `mobile/.env` at
addresses the device can reach. Keep both `npm run api` and `npm run dev`
running.

| Target           | API URL                    | Asset URL                  |
| ---------------- | -------------------------- | -------------------------- |
| Android emulator | `http://10.0.2.2:3001`     | `http://10.0.2.2:5173`     |
| iOS simulator    | `http://127.0.0.1:3001`    | `http://127.0.0.1:5173`    |
| Physical phone   | `http://<lan-ip>:3001`     | `http://<lan-ip>:5173`     |

For a physical phone, also bind the API to all interfaces
(`HOST=0.0.0.0 npm run api`, or `$env:HOST='0.0.0.0'; npm run api` in
PowerShell) and allow its port through Windows Firewall on a private network.
Deployed builds must use HTTPS endpoints.

**Browser preview:** point both URLs at the public HTTPS preview service, then
run `npx expo start --web` from `mobile/` with `APP_VARIANT=demo` and
`EXPO_PUBLIC_DEMO_MODE=true`. The preview API accepts requests from Expo's
default localhost web origins and offers demo features only.

### Free Android demo APK

The `uptodown-demo` EAS profile builds an installable Android APK for menu
browsing only. It hides account features and disables checkout. Set
`EXPO_PUBLIC_API_URL` to a public HTTPS preview API in the Expo project's
**preview** environment, then run this from `mobile/`:

```sh
npx eas-cli@latest login
npx eas-cli@latest build --profile uptodown-demo --platform android
```

Test the APK on a device before you upload it through the Uptodown Developers
Console. Check Uptodown's current package, signing, and listing requirements
there. Don't present this demo as a live ordering service.

### Store release

Production builds fail on purpose until the release settings are configured.
First deploy a public HTTPS API and publish a privacy policy. Then set these
variables in the Expo project's **production** environment. Never commit store
credentials.

- `EXPO_PUBLIC_API_URL`: base URL of the deployed API
- `PRIVACY_POLICY_URL`: public privacy policy URL
- `ANDROID_PACKAGE`: final Android application ID, on a domain you control
- `IOS_BUNDLE_IDENTIFIER`: final iOS bundle ID, on a domain you control

You also need active Expo, Google Play Console, and Apple Developer accounts.
EAS can build the iOS app remotely from Windows.

```sh
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest build --profile production --platform all
```

Before you submit, test the signed builds on real devices and check production
API access, reset email delivery, PayPal settings, and order capture. Then
complete each store's listing, screenshots, support contact, privacy
disclosures, age rating, and tax and business details.

```sh
npx eas-cli@latest submit --platform android --profile production   # Play internal testing track
npx eas-cli@latest submit --platform ios --profile production
```

## API reference

During development, the API listens on `http://127.0.0.1:3001`, and Vite
proxies `/api` to it.

| Method & path                              | Description                                                           |
| ------------------------------------------ | --------------------------------------------------------------------- |
| `GET /api/health`                          | Health check                                                          |
| `GET /api/config`                          | Which features are on (accounts, password reset, social providers)    |
| `GET /api/products`                        | Menu catalog. Optional `category` and `search` query params           |
| `POST /api/auth/signup`                    | Create an account                                                     |
| `POST /api/auth/login`                     | Sign in and set the session cookie                                    |
| `POST /api/auth/logout`                    | End the current session and clear the cookie                          |
| `GET /api/auth/me`                         | Profile for the current session                                       |
| `GET /api/auth/google/start`               | Start Google sign-in                                                  |
| `GET /api/auth/google/callback`            | Google OpenID Connect callback                                        |
| `POST /api/auth/password-reset/request`    | Email a single-use reset link if the account exists                   |
| `POST /api/auth/password-reset/complete`   | Set a new password with a valid token and sign out existing sessions  |
| `GET /api/account/data`                    | Signed-in user's saved cart and favorites                             |
| `PUT /api/account/data`                    | Update the signed-in user's cart and favorites                        |
| `GET /api/account/orders`                  | Signed-in user's order history, including fulfillment status          |
| `GET /api/account/orders/events`           | Live stream (SSE) of the signed-in user's order updates               |
| `GET /api/orders/:id`                      | One order's status, for its owner or with `?token=` (tracking token)  |
| `GET /api/orders/:id/events`               | Live stream (SSE) of one order's status                               |
| `POST /api/orders`                         | Place a pay-on-delivery order (name, email, phone, address, notes, optional `promoCode`) |
| `POST /api/checkout/quote`                 | Price a cart: subtotal, discount, delivery, tax, and total. With `promoCode`, returns `promo` or `promoError` |
| `GET /api/admin/orders`                    | Admin: orders. `view=active` (default), `paid`, `unpaid`, or `all`    |
| `PATCH /api/admin/orders/:id`              | Admin: set `fulfillment` (`preparing`, `out_for_delivery`, …)         |
| `GET /api/admin/events`                    | Admin: live stream (SSE) of new and updated orders                    |
| `GET /api/admin/menu`                      | Admin: the full menu, including hidden dishes                         |
| `PATCH /api/admin/menu/:id`                | Admin: set a dish's `price` and/or `available`                        |
| `GET /api/admin/promos`                    | Admin: all promo codes with their use counts                          |
| `POST /api/admin/promos`                   | Admin: create a code (`code`, `kind`, `amount`, `minSubtotal`, `maxUses`, `expiresAt`) |
| `PATCH /api/admin/promos/:code`            | Admin: pause or resume a code with `active`                           |
| `DELETE /api/admin/promos/:code`           | Admin: delete a code                                                  |
| `GET /api/paypal/config`                   | Public checkout config (never includes the secret)                    |
| `POST /api/paypal/orders`                  | Validate the cart and create a PayPal order at server-side prices     |
| `POST /api/paypal/orders/:id/capture`      | Capture an approved order and confirm the captured amount             |
| `POST /api/paypal/webhook`                 | Verify PayPal webhook signatures and sync payment events              |

In preview mode, `/api/auth/*`, `/api/account/*`, and `/api/admin/*` are turned off.

`POST /api/paypal/orders` also returns `orderId` and a one-time `trackingToken` that the client keeps to follow the order.

Cart and order items are `{ id, size, quantity, extras? }`, where `extras` is a list of add-on ids from the dish's `extras` in `/api/products`. `size` is kept for compatibility and is always `M`. Orders and quotes also accept an optional `promoCode`.

## Tests and CI

```sh
npm test
```

GitHub Actions (`.github/workflows/ci.yml`) runs `npm ci`, `npm test`, and
`npm run build` on Node 22 for every push and pull request.

## Images

Menu photos are in `public/assets/food/`. The menu has 23 Nigerian dishes in 8 categories (rice dishes, soups & swallow, grills & suya, pepper soup, beans & breakfast, small chops & sides, drinks, and chef’s specials), each with its own photo. The banner (`banner-rice-and-stew.jpg`) is a wider crop of the White Rice, Stew & Dodo photo.

The photos come from [Wikimedia Commons](https://commons.wikimedia.org/) and were cropped to 4:3 for the menu cards. Most are licensed CC BY-SA or CC BY, which allow commercial use **as long as the photographer and license are credited**. The site shows each credit under the photo in the dish's details (`imageCredit` in `server/catalog.js`). If you replace a photo, update or remove its `imageCredit`. Your own photos need no credit. Photos of the restaurant's real dishes are the better choice before taking real orders, since these show other people's cooking.

| Dish | Photo by | License |
| --- | --- | --- |
| Party Jollof Rice & Chicken | [daSupremo](https://commons.wikimedia.org/wiki/File:Jollof_rice_with_boiled_egg_and_fried_chicken.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Nigerian Fried Rice | [Halima Waziri](https://commons.wikimedia.org/wiki/File:A_food_flask_of_Fried_rice.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Ofada Rice & Ayamase | [Bukky658](https://commons.wikimedia.org/wiki/File:Cooked_Ofada_rice_garnished_with_fried_plantain.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| White Rice, Stew & Dodo | [Solasly](https://commons.wikimedia.org/wiki/File:A_plate_of_food_for_good_health.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Pounded Yam & Egusi | [Onyenachi64](https://commons.wikimedia.org/wiki/File:Egusi_soup_with_pounded_yam_and_assorted_meats.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Amala & Abula | [Owoeye007](https://commons.wikimedia.org/wiki/File:Amala_and_Abula.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Eba & Efo Riro | [Umar A Muhammad](https://commons.wikimedia.org/wiki/File:Eba_and_efo_riro.jpg) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.en) |
| Semo & Okra Soup | [Omolarabasirat](https://commons.wikimedia.org/wiki/File:Semovita_and_okro_soup.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Beef Suya | [WhisperToMe](https://commons.wikimedia.org/wiki/File:SuyavarietiesTX.JPG) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.en) |
| Peppered Goat Meat (Asun) | [Omolarabasirat](https://commons.wikimedia.org/wiki/File:Peppered_goat_meat.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Goat Meat Pepper Soup | [Nancy Nwachukwu](https://commons.wikimedia.org/wiki/File:Goat_meat_pepper_soup_served_with_bread.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Catfish Pepper Soup | [Halima Waziri](https://commons.wikimedia.org/wiki/File:Catfish_pepper_soup_with_vegetables.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Ewa Agoyin & Plantain | [secretlondon123](https://commons.wikimedia.org/wiki/File:Aganyin_Beans_with_Plantain_and_Meat.jpg) | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) |
| Akara & Pap | [FOODIEAFRICAN](https://commons.wikimedia.org/wiki/File:Akara_na_Akamu_(Fried_Bean_cakes_and_Pap).jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Moi Moi | [Nancy Nwachukwu](https://commons.wikimedia.org/wiki/File:Fried_plantain_and_moi_moi.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Puff-Puff | [Halima Waziri](https://commons.wikimedia.org/wiki/File:Milky_Puff-puff.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Nigerian Meat Pie | [Xiinab](https://commons.wikimedia.org/wiki/File:A_meat_pie.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Chin Chin | [Kaldari](https://commons.wikimedia.org/wiki/File:Bowl_of_chin-chin.jpg) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.en) |
| Dodo (Fried Plantain) | [Traorejci](https://commons.wikimedia.org/wiki/File:ALLOCO.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Zobo | [claralieu](https://commons.wikimedia.org/wiki/File:A_glass_of_hibiscus_tea_02.jpg) | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) |
| Chapman | [Atimukoh](https://commons.wikimedia.org/wiki/File:Fanta_Chapman.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Isi Ewu | [Aderiqueza](https://commons.wikimedia.org/wiki/File:Isi_ewu.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Abacha (African Salad) | [Ceslause](https://commons.wikimedia.org/wiki/File:A_plate_of_homemade_%C3%A0b%C3%A0ch%C3%A0.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |

The clothing photos in `public/assets/products/` are left over from an earlier version and are not used. `public/food-4-u-favicon.jpg` is the browser favicon.

## Data and security notes

- `.env` and everything in `data/` are git-ignored. They hold secrets and customer data.
- Passwords are never stored in the browser. Authentication uses an `HttpOnly` session cookie.
- The local database in `data/database/` is for development only. Production should use a hosted database with backups and a retention policy, such as Neon on Vercel.
- PayPal sandbox payments are simulated. Live mode moves real money.
