# Pakka Local on Google Play: launch guide (customer app)

Status on 9 Dec 2026: the app, store graphics, texts and website pages are ready. What is left needs **your** Google account,
payment and testers (marked **YOU**).

## What was built

| Piece | Where |
|---|---|
| Android app (Trusted Web Activity: opens `https://pakkalocal.online/user/` full screen in Chrome; no browser bar) | `mobile/customer-android/` |
| Package name (permanent once published) | `com.pakkalocal.app` |
| Target | Android 16 (API 36), the Play minimum for new apps since 31 Aug 2026; works on Android 7+ |
| Play upload file | `mobile/customer-android/app/build/outputs/bundle/release/app-release.aab` (build steps below) |
| Test install file (same app) | `mobile/customer-android/app/build/outputs/apk/release/app-release.apk` |
| Upload key (signing) | `C:\Users\gowth\pakka-local-play-keys\` (outside the repo, **not** in Git or the ZIP) |
| Digital Asset Links (proves the app belongs to the site) | `https://pakkalocal.online/.well-known/assetlinks.json` |
| Privacy policy | `https://pakkalocal.online/privacy` |
| Account deletion page (Play requirement) | `https://pakkalocal.online/delete-account` |
| In-app deletion (Play requirement) | Customer app → Account → **Delete my account** (type DELETE) |
| Store graphics | `mobile/customer-android/store-listing/` (icon 512, feature graphic 1024×500, 5 phone screenshots 1080×2400) |

The app asks for two permissions, used only through the website: **notifications** (order updates) and **location**
(only when the customer taps "use my location" for a delivery address; never in the background).

## Back up the signing key (YOU, today)

Copy the folder `C:\Users\gowth\pakka-local-play-keys` to a safe place (a USB drive and/or your password manager).
It holds `upload-key.jks` and `keystore.properties` (with its password). Never e-mail it or put it in a chat.
If it is ever lost, Google can reset the upload key (Play Console → Test and release → App integrity → request upload key reset).

## Steps in Play Console (YOU)

1. **Developer account**: https://play.google.com/console → sign up as a personal (or organisation) developer, pay the
   one-time US$25 fee, and complete **identity verification** (Manage account → Account details). Use the business
   e-mail you want customers to see.
2. **Create app**: name `Pakka Local: Food Delivery`, default language English (India), App, Free. Accept the declarations.
3. **App content** (left menu → Policy and programmes → App content), fill in with the answers below:
   privacy policy URL, app access (reviewer sign-in), ads (No), content rating, target audience, data safety,
   government app (No), financial features (No), health (No), news (No).
4. **Store listing**: paste the texts below; upload the icon, feature graphic and 4–8 phone screenshots.
5. **Closed test** (required for new personal accounts): Test and release → Testing → Closed testing → create a release,
   upload `app-release.aab`, add **at least 12 testers** (their Gmail addresses, e.g. a Google Group), send them the opt-in link.
   They must stay opted in for **14 days in a row**. Then Dashboard → **Apply for production** (review usually ≤ 7 days).
6. **After the first upload**: Test and release → App integrity → App signing → copy the **SHA-256 of the "App signing key
   certificate"**. In Hostinger add the variable `PLAY_APP_SHA256` with that value and redeploy (or send me the value; it is
   public, not a secret). Without it, the app installed from Play shows a small browser address bar.
7. **Package registration** (Android developer verification): Play Console → Android developer verification; the package
   is normally registered automatically after identity verification. Check that `com.pakkalocal.app` shows as registered.

## Reviewer sign-in (App access)

Google's reviewers cannot receive our SMS codes. In Hostinger add two variables (you type them; never in chat):
`PLAY_REVIEW_PHONE` (a 10-digit number you do not use for anything else, e.g. a spare SIM) and `PLAY_REVIEW_CODE` (any
6 digits). That one number then signs in to the **customer app only** with that code; no SMS is sent. Riders and staff
can never use it. In Play Console → App access choose "All or some functionality is restricted" and enter:
"Tap Account → Log in. Mobile number: <the number>. Code: <the 6 digits>. Browsing menus works without signing in.
Payment is real (UPI/card through Razorpay); please do not complete a payment." Remove the variables after approval if
you like (and add them again for each later review).

## Store listing texts

**App name** (30 max): `Pakka Local: Food Delivery`

**Short description** (80 max):
`Food from kitchens near your PG, hostel or college. No platform fee.`

**Full description** (4000 max):
```
Pakka Local brings hot food from nearby kitchens to your PG, hostel, college or home in Hyderabad.

WHY PAKKA LOCAL
• No platform fee, no packaging charge, no convenience fee. Your bill is the menu price plus delivery by distance, shown before you pay.
• Local kitchens: biryani, curries, starters, fast food, desserts and more.
• Pick your hostel, PG or college from our list, or use your phone's location for the exact drop-off spot.
• Live tracking: follow your delivery partner on the map until the food reaches you.
• Secure online payment with UPI, cards, net banking and wallets.
• Order updates as notifications, and help right inside the app.

HOW IT WORKS
1. Choose a restaurant and add dishes to your cart.
2. Pick your delivery place; the cart shows the delivery charge and the total.
3. Pay online and track your order live.

HELP
Questions about an order, payment or refund? Open Account → Help & support in the app, call +91 89771 02457 or e-mail care@pakkalocal.online.

Delivery is available in our service area only; the app tells you before you pay if an address is outside it.
```

**Category**: Food & Drink · **Tags**: food delivery, restaurants · **Contact e-mail**: care@pakkalocal.online ·
**Phone**: +91 89771 02457 · **Website**: https://pakkalocal.online · **Privacy policy**: https://pakkalocal.online/privacy

## Data safety answers (match the privacy policy)

- Does the app collect or share user data? **Yes, collects.** Is all data encrypted in transit? **Yes** (HTTPS only).
  Can users request deletion? **Yes** (in the app, and at https://pakkalocal.online/delete-account).
- **Shared with third parties: No.** (Restaurants and delivery partners get order details because the customer placed the
  order; payment, SMS, notification, maps, hosting and the help-assistant AI process data on our behalf. Google treats both as
  not "sharing".)
- Collected data types, all **for App functionality** (and Account management where marked), none for ads or analytics:

| Category | Type | Required? | Purposes |
|---|---|---|---|
| Personal info | Name | Required | App functionality, Account management |
| Personal info | Phone number | Required | App functionality, Account management |
| Personal info | Email address | Optional | App functionality |
| Personal info | Address | Required (to order) | App functionality |
| Personal info | Other info (UPI ID for refunds) | Optional | App functionality |
| Location | Precise location | Optional | App functionality |
| Financial info | Purchase history | Required | App functionality |
| Messages | Other in-app messages (support chat) | Optional | App functionality, Customer support |
| Photos and videos | Photos (complaint photo) | Optional | Customer support |
| App activity | Other user-generated content (ratings) | Optional | App functionality |
| Device or other IDs | Device or other IDs (notification token) | Optional | App functionality |

Card numbers and UPI PINs are entered on the payment provider's page and never reach Pakka Local; do not declare
"Payment info" as collected by the app.

## Other App content answers

- **Ads**: No ads.
- **Content rating** questionnaire: category "All other app types"; answer No to violence, sexual content, language,
  controlled substances, gambling; Yes to "users can interact / share info" only if asked about user content (support chat
  is with our team only: answer that users cannot communicate with each other). Expected rating: Everyone / 3+.
- **Target audience**: 18 and over (the app takes payments; avoids the Families programme).
- **Financial features**: none (we sell food; payments go through Razorpay). **Government app**: No. **Health**: No.

## Building a new version

Raise `versionCode` (and `versionName`) in `mobile/customer-android/app/build.gradle`, then in PowerShell:

```
cd mobile\customer-android
$env:JAVA_HOME = "C:\Users\gowth\android-sdk\jdk-17"
.\gradlew.bat bundleRelease
```

Website changes (menus, prices, screens) need **no** new app version: the app always shows the live site.

## Checks done

- Version 1.1.0 (28 Dec 2026): notifications show the full-colour logo on the left, "Pakka Local" as the sender, and text only
  (no photos). Needs Android 11 or newer; older phones keep the one-colour icon. In 1.0.0 Chrome showed the notifications
  itself, because the app did not open the bare address `https://pakkalocal.online/`; now it does (that address leads to the
  customer page anyway; admin, rider and restaurant links stay in the browser). Notifications of the website in Chrome keep the
  one-colour logo: Android does not allow colour there. Checked on the Android 15 emulator with Chrome 124: look, tap, close, links.
  Upload this version (versionCode 2) to Play, not 1.0.0.

- Installed the signed release on an Android 15 emulator with Chrome: it opens full screen (no address bar, so the
  site-to-app link is verified), the home, menus and offers work, and it never offers to "install" itself. Store screenshots
  (1080×2400) were taken from that run.
- Fixed during that test: the app crashed at start until the library's "manage data" screen was declared and code shrinking
  was turned off (the library finds some classes by name). The app is about 4 MB.

- `app-release.aab` and `app-release.apk` build, signed with the upload key (SHA-256
  `40:F0:A2:31:45:7E:C8:16:E0:03:FB:B3:A7:B5:1C:D3:5D:08:09:3D:09:E9:2E:28:3C:36:95:D4:E2:58:B7:C9`, also in assetlinks.json).
- targetSdk 36, minSdk 24, permissions: internet, notifications, location (no background location).
- Backend tests: account deletion (blocked while an order or refund is open; personal details wiped; order bills kept;
  signed out; same number can sign up again), admin deletion for e-mail requests, delete-account page, privacy policy,
  assetlinks.json, reviewer sign-in (off by default, customer only, no SMS).
