# BibleNestra Plus: store set-up (Google Play and App Store)

BibleNestra Plus, the ad-free subscription, is sold **only** through Google Play Billing (Android) and Apple In-App
Purchase (iPhone). Paystack is not used for Plus any more. Paystack still handles every other payment (coins, memberships,
dating, Fund Me and so on). Existing Paystack Plus subscribers keep their access until it expires, and they can still
cancel from the app.

Every plan has a **3-day free trial**. The app shows the store's own localised price after the trial.

This document lists what to create in the consoles, which countries get which prices, the secrets the server needs (names
only), the notification URLs, and how to test. Set secrets with `npx.cmd wrangler secret put NAME`. Never paste a key into
chat or into a file in the repository.

---

## 1. Products

| Plan | Product ID (Play and App Store) | Billing period | Free trial |
|---|---|---|---|
| Weekly | `bn_plus_weekly` | 1 week | 3 days |
| Monthly | `bn_plus_monthly` | 1 month | 3 days |
| Yearly | `bn_plus_yearly` | 1 year | 3 days |

The product IDs are read by the server from the admin setting `plus_store_products`. If you ever change an ID, change it in
Admin, Wallets & payments, Settings, and in both consoles. Do not change the app.

The trial length is the admin setting `plus_trial_days` (3 by default).

### Google Play Console (Monetize → Products → Subscriptions)

1. Create three subscriptions with the IDs above. Name them "BibleNestra Plus Weekly", "BibleNestra Plus Monthly" and
   "BibleNestra Plus Yearly".
2. In each subscription, add **one base plan** and give it the base plan ID `weekly`, `monthly` or `yearly` to match the
   product. Set it to auto-renewing, with the billing period P1W, P1M or P1Y.
3. Add an **offer** to each base plan: a free trial of **3 days**, for new customers only. Give it the offer ID
   `trial-3d`. The offer must be Active.
4. Set grace period to 3 days (recommended) and account hold to on.
5. Activate all three subscriptions. Products that are not active are not sold, and the app cannot load their prices.

### App Store Connect (Apps → BibleNestra → Subscriptions)

1. Create a subscription group called **BibleNestra Plus**.
2. In the group, create three auto-renewable subscriptions with the IDs above: weekly (1 week), monthly (1 month) and
   yearly (1 year).
3. On each subscription, add an **introductory offer**: Free, 3 days, for new subscribers in all territories.
4. Set availability in all territories that the price table below covers.
5. Each subscription needs a localisation (display name and description) and a review screenshot before it can be
   submitted with the app build.
6. In the Apple Developer portal, enable the **In-App Purchase** capability on the App ID `com.biblenestra.app`.

---

## 2. Regional prices

The reference prices are in USD. Set the local price for each country in the console. The stores convert them.

| Tier | Weekly | Monthly | Yearly | Countries (proposed; the client confirms the edge cases) |
|---|---|---|---|---|
| **A** | $1.00 | $3.40 | $15.00 | **Africa** (every African country and territory), **Middle East** (Bahrain, Iraq, Israel, Jordan, Kuwait, Lebanon, Oman, Palestine, Qatar, Saudi Arabia, Syria, United Arab Emirates, Yemen), **India, Pakistan** and the countries around them (Afghanistan, Bangladesh, Bhutan, Maldives, Nepal, Sri Lanka) |
| **B** | $4.43 | $11.27 | $87.86 | **United States, Canada, United Kingdom, Australia, New Zealand**, **Europe** (every European country the stores sell in, including Norway, Switzerland and Iceland), **Asia** (East, Southeast and Central Asia, for example Japan, South Korea, Taiwan, Hong Kong, Singapore, Malaysia, Thailand, Vietnam, Philippines, Indonesia, Kazakhstan), **North and South America** (Mexico, Central America, the Caribbean, Brazil, Argentina, Colombia, Peru, Chile and the rest), Turkey, Cyprus, and the Pacific islands |

Notes for the client:

- Iran, North Korea, Syria, Cuba and the other countries the stores do not sell to are not offered at all. Check the store's
  own sanctions list before you publish.
- **App Store price points.** Apple sells subscriptions at fixed price points, and the exact amounts $3.40, $4.43, $11.27,
  $87.86 may not exist there. For each territory, pick the nearest Apple price point, record the choice in this table, and
  tell the client which amounts changed. Google Play accepts any amount.
- Local prices are set per country in each console (Play: Monetize → Subscriptions → Base plan → Prices; App Store Connect:
  Subscription → Pricing). Changing a price applies to new subscribers, and existing subscribers are told by the store.

---

## 3. Service account and API access (Google Play)

Used by the server to check a purchase, to acknowledge it, and to re-check subscriptions.

1. In Google Cloud, use (or create) the project linked to the Play Console. Enable the **Google Play Android Developer API**.
2. Create a **service account** (IAM → Service accounts). Create a **JSON key** for it and download the file once.
3. In Play Console → Users and permissions → Invite new users, invite the service account's email address. Give it the
   permissions **View app information and download bulk reports**, **View financial data, orders, and cancellation survey
   responses**, and **Manage orders and subscriptions**. Apply them to the BibleNestra app.
4. The package name is `com.biblenestra.app`.

---

## 4. App Store Server API key and notifications (Apple)

1. App Store Connect → Users and Access → Integrations → **App Store Server API**: create a key with the Access role
   *App Manager*. Record the **Key ID** and the **Issuer ID**. Download the `.p8` file once. Apple does not show it again.
2. App Store Connect → Apps → BibleNestra → App Information → **App Store Server Notifications**: set the **Version 2**
   URL (see section 6) for both Production and Sandbox.

---

## 5. Secrets (names only)

| Secret | What it is |
|---|---|
| `GOOGLE_PLAY_PACKAGE_NAME` | `com.biblenestra.app` |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | The whole JSON key file of the service account (section 3) |
| `PLUS_RTDN_TOKEN` | A long random string you make up (for example 40 letters and digits). Put the same string in the Pub/Sub push URL |
| `APPLE_BUNDLE_ID` | `com.biblenestra.app` |
| `APPLE_ISSUER_ID` | The Issuer ID from section 4 |
| `APPLE_KEY_ID` | The Key ID from section 4 |
| `APPLE_PRIVATE_KEY` | The contents of the `.p8` file from section 4, including the BEGIN and END lines |

Set each one from the `backend` folder:

```
npx.cmd wrangler secret put GOOGLE_PLAY_PACKAGE_NAME
npx.cmd wrangler secret put GOOGLE_PLAY_SERVICE_ACCOUNT_JSON
npx.cmd wrangler secret put PLUS_RTDN_TOKEN
npx.cmd wrangler secret put APPLE_BUNDLE_ID
npx.cmd wrangler secret put APPLE_ISSUER_ID
npx.cmd wrangler secret put APPLE_KEY_ID
npx.cmd wrangler secret put APPLE_PRIVATE_KEY
```

What works without each secret:

- Android purchases are checked only when `GOOGLE_PLAY_PACKAGE_NAME` and `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` are set. Until
  then, the server answers `STORE_NOT_CONFIGURED` and grants nothing.
- iPhone purchases are checked from the signed transaction alone once `APPLE_BUNDLE_ID` is set. The App Store Server API
  (`APPLE_ISSUER_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`) is used to refresh the status during the 15-minute re-check.
- Google notifications are accepted only when `PLUS_RTDN_TOKEN` is set.

Admin settings (no secret, changed in Admin, Wallets & payments, Settings): `plus_store_products` (the three product IDs)
and `plus_trial_days`.

---

## 6. Notification URLs

Replace `API_ORIGIN` with the Worker's address (for example `https://api.biblenestra.com`).

- **Google Play real-time developer notifications.** In Play Console → Monetize → Monetization setup, set the topic name to
  `projects/PROJECT_ID/topics/bn-plus-rtdn`. In Google Cloud Pub/Sub, create that topic and a **push** subscription to:

  `API_ORIGIN/webhooks/plus/google?token=PLUS_RTDN_TOKEN_VALUE`

  Use the same token as the secret. In Play Console, press **Send test notification** to check it.

- **App Store Server Notifications, Version 2** (section 4):

  `API_ORIGIN/webhooks/plus/apple`

  Apple sends the production and sandbox events to this one URL. Use **Request a test notification** to check it.

- **Re-check.** Even without the notifications, the server re-reads every live store subscription every 15 minutes. A renewal,
  cancellation or refund therefore reaches the account within about 15 minutes, and within about 12 hours at most.

---

## 7. Test it

### Android (Google Play)

1. Upload an internal-testing build (the EAS build, `eas build -p android --profile preview`, signed with the same key as the
   Play listing). The three subscriptions must be Active.
2. Play Console → Setup → **License testing**: add the Gmail accounts of the testers. Licence testers buy with test cards and
   pay nothing.
3. Install the build from the internal-testing link with a licence tester's account. Open Plus, choose a plan, and buy it.
   The sheet shows "Free trial". Then check the server:
   `GET /plus?platform=android` shows the plan as active, and the purchase row is in `plus_store_subscriptions`.
4. Test subscriptions renew on an accelerated schedule (minutes, not weeks). Cancel from the Play subscription page and check
   the server shows `cancelled` with access kept until the period ends.

### iPhone (App Store)

1. Upload a TestFlight build (`eas build -p ios` then submit) with the In-App Purchase capability on.
2. App Store Connect → Users and Access → **Sandbox** → Testers: add a sandbox Apple ID. On the iPhone, sign out of the App
   Store account. The app asks for the sandbox sign-in when a purchase starts.
3. Buy a plan. The sheet shows the free trial. Sandbox renewals are accelerated, and the sandbox trial ends after a short time.
4. Use the notification test button (section 6) and check the Sandbox event reaches `/webhooks/plus/apple`.

### Server checks

- `cd backend && npm test` runs the Plus store tests (they never call Google or Apple).
- An admin can change `plus_store_products` in Settings, and `GET /plus?platform=android` shows the new ID straight away.

---

## 8. Known limits

- Every plan card shows the "3-day free trial" label, as the client asked. Google and Apple decide whether a given member
  is eligible. A member who has had a trial before is charged from the first day by the store, and the store's sheet shows
  the price that applies.
- Apple's price points may not match the USD targets exactly (section 2).
- The Play notification token is in the push URL. Keep the Pub/Sub push subscription private.
- The Apple root certificates are pinned by fingerprint in `backend/src/lib/apple.js`. Check them against
  https://www.apple.com/certificateauthority/ before launch.
