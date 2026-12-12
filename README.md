<div align="center">

<img src="frontend/public/assets/logo.png" alt="Pakka Local" width="150">

# Pakka Local

**Food delivery from local kitchens to PGs, hostels and colleges in Hyderabad.**

[![CI](https://github.com/gowthamgannamaneedi-pixel/pakka-local/actions/workflows/ci.yml/badge.svg)](https://github.com/gowthamgannamaneedi-pixel/pakka-local/actions/workflows/ci.yml)
![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?logo=sqlite&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)

[**Open the app → pakkalocal.online**](https://pakkalocal.online)

</div>

![Customer home, restaurant menu, rider delivery screen and admin live map](docs/images/portals.webp)

## What it is

Pakka Local is a complete food delivery platform: four apps on one server, covering an order from the first tap to the
rider's payout. It is built for students, so addresses are PGs, hostels and college gates, not just street names.

| App | For | Highlights |
|---|---|---|
| **Customer** | Students | Browse without an account, live rider tracking, saved PG and hostel addresses, offers, help and support |
| **Restaurant** | Kitchens | Ringing new-order alerts, accept or reject, menu and prices, opening hours, earnings and payouts |
| **Rider** | Delivery partners | Job offers, navigation, pickup and delivery codes, daily earnings; English, Telugu and Hindi |
| **Admin** | The team | Orders, live map, rider approval, delivery charges, refunds, payouts, reports and an audit log |

## Engineering highlights

- **Works on weak internet.** The service worker keeps one complete release on the phone, so the app reopens in about
  2 seconds on a 400 kbps line and still shows restaurants and menus with no connection. Orders and payments are never
  resent automatically.
- **Money is computed on the server only.** Prices, delivery charges, commission and rider pay are recalculated at checkout
  and saved with each order, so a changed price never alters an old one.
- **No double assignment.** Accepting a delivery is atomic, and database constraints allow one rider per order and one
  payout per delivery.
- **Privacy by default.** Customers see the rider's name only after pickup, riders' documents are private files, and
  every admin action is written to the audit log.
- **Distance-based delivery charges** using road distance from a routing engine, with a fallback when it is unavailable.
- **Almost no dependencies in the browser.** Plain JavaScript, no framework and no build step; maps load only when needed.

## Architecture

```mermaid
flowchart LR
  C[Customer PWA] --> API
  R[Restaurant PWA + Android] --> API
  D[Rider PWA + Android] --> API
  A[Admin PWA] --> API
  API[Express API<br/>roles, pricing, orders, ledger] --> DB[(SQLite)]
  API --> P[Razorpay / PhonePe]
  API --> N[Web Push + FCM]
  API --> O[SMS / WhatsApp login codes]
  API --> M[OSRM routing]
```

```
backend/        Express API, business rules, migrations, jobs, tests
frontend/       the four apps and their shared code (static files, no build)
mobile/         Android apps for customers, restaurants and riders
docs/           setup guides for payments, push, login codes, routing and hosting
```

Payment, push, login-code and routing providers are optional and switched on through environment variables.

## Run it locally

You need Node.js 22.

```bash
cd backend
cp ../.env.example .env        # set JWT_SECRET to 32+ random characters
npm install
npm run migrate
DEMO_PASSWORD='choose-a-password' npm run seed-demo    # sample restaurants, menus and riders
npm start                      # http://localhost:8080
```

Open `/user`, `/restaurant`, `/rider` or `/admin`. Creating the first admin account and everything else is in the
[developer guide](docs/DEVELOPER-GUIDE.md).

## Tests

```bash
npm ci && npm --prefix backend ci
npm run check                  # ESLint and the full backend test suite
```

389 tests cover roles and access control, login and lockouts, pricing, refunds, payouts, race conditions, notifications
and offline behaviour. They run on every push.

## Documentation

[Developer guide](docs/DEVELOPER-GUIDE.md) · [Razorpay](docs/RAZORPAY-SETUP.md) · [PhonePe](docs/PHONEPE-SETUP.md) ·
[Push notifications](docs/PUSH-SETUP.md) · [Distance pricing](docs/DISTANCE-PRICING.md) ·
[Delivery places](docs/DELIVERY-PLACES-AND-CHARGES.md) · [Hosting](docs/HOSTINGER-DEPLOYMENT.md)

Found a security problem? Please report it privately: see [SECURITY.md](SECURITY.md).

## Copyright

© 2026 Pakka Local. All rights reserved. The code is public to read; please ask before using it.
Food photo credits are in [CREDITS.txt](frontend/public/assets/food/CREDITS.txt).
