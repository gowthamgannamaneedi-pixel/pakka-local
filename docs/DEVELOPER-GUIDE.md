# Developer guide

Setup and operations in more detail than the [README](../README.md).

## Run locally (5 minutes)
    cd backend
    cp ../.env.example .env            # set JWT_SECRET to 32+ random characters
    npm install
    npm run migrate
    ADMIN_PHONE=+91XXXXXXXXXX ADMIN_NAME="Owner" ADMIN_PASSWORD='a-long-passphrase' npm run create-admin
    DEMO_PASSWORD='any-10+-chars' npm run seed-demo      # optional: sample restaurants, menu, hostels, 2 riders
    npm start                          # open http://localhost:8080  (the backend also serves the 4 portals in dev)

**Customer login before WhatsApp is connected (pilot testing only):** set `OTP_PROVIDER=testcode`, `TEST_OTP_CODE=<6 digits>`, `TEST_OTP_PHONES=<your testers' numbers, comma separated>` (and `ALLOW_TEST_OTP=1` on Render). Only those numbers can sign in, with that code; nothing is sent and the code is never returned by any API. Remove these variables and switch to `OTP_PROVIDER=whatsapp` before real customers use it.

## Tests
    npm run lint                       # ESLint over the backend and all four portals (eslint.config.js); CI runs it too
    npm run check                      # lint + the whole backend suite
    cd backend && npm test             # 389 API tests: roles, IDOR, lockout, OTP, race condition, money split, refunds, cashouts, proofs, push, broadcasts, security (forged tokens, SQL injection, uploads, rate limits, CORS, MFA)
    npm run test:browser               # real Chromium run of all four portals (needs: pip install playwright && playwright install chromium)
    bash test/run-browser-push.sh      # service-worker push behaviour (foreground vs closed app) in real Chromium

## Deploy
**Simplest (one URL for everything, recommended for testing):** Render only.
1. Push to GitHub. Render > New > Blueprint > select repo (uses `render.yaml`; needs a paid instance for the persistent disk; keep 1 instance).
2. Open the Render Shell, run `npm run create-admin` (with the env vars above) and optionally `npm run seed-demo` (set `ALLOW_DEMO_SEED=1`).
3. Visit `https://<your-service>.onrender.com/user/`, `/restaurant/`, `/rider/`, `/admin/`.

**Split hosting (Vercel frontend + Render API):** Import the repo in Vercel with *Root Directory* = `frontend`. Edit `frontend/public/config.js` → `API_BASE: "https://<your-render-url>"`, and set `ALLOWED_ORIGINS=https://<your-vercel-url>` on Render.

## Turning on notifications
1. `cd backend && npm run vapid` prints a key pair. Put `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:you@domain`) in Render's environment (never in frontend files).
2. Restaurants, riders and customers tap **Enable notifications** (permission is only asked on a tap). Up to 8 devices per account.
3. iPhone: notifications only work from the installed app (Safari > Share > Add to Home Screen, iOS 16.4+). The app explains this on screen.
4. Split hosting only: set `PUBLIC_API_URL` so notification clicks can be reported to the API.

## Admin two-factor sign-in
Admin > More > Settings > *Two-factor sign-in* > Set up. Add the key to an authenticator app, enter a code to confirm. After that, admin login asks for a fresh 6-digit code (a used code cannot be replayed; wrong codes count toward lockout). Secrets are encrypted at rest. It is optional, so turn it on for your own admin account. Keep a note of the setup key: there is no recovery email, and if you lose the app an admin with database access must reset it.

## Accounts
Nobody can self-register as staff. **Admin creates restaurant and rider accounts** (Admin → More → Restaurants / Rider verification) and shares the login. Riders add vehicle details and documents after logging in; admin verifies. Customers sign up through WhatsApp OTP.

## Money model (all computed server-side, snapshot per order)
Customer pays = restaurant price + markup + delivery + surge + tax. At verified delivery the ledger records: restaurant payout (price − commission), rider earning, and platform revenue (markup + commission + delivery margin + surge). Tax is tracked as a liability, never profit. Example ₹140 + ₹20 markup + ₹40 delivery: platform ₹34 + delivery margin; restaurant ₹126.

## Security implemented
bcrypt passwords; role re-checked from the DB on every request; portal-matched login; tenant scoping from session (IDOR-safe); login lockout; rate limits; hashed single-use OTPs; magic-byte upload validation; private files served only to owner/admin; strict CSP, HSTS, no inline scripts; CORS allow-list; parameterised SQL; no stack traces to clients; audit log of admin actions; DB-level uniqueness for one-rider-per-order, one-open-cashout, one-earning-per-order, unique order IDs.

## Known limits
- SQLite means exactly one backend instance.
- Backups are written to the same disk; copy them somewhere else regularly.
- A phone can delay or stop notifications for a closed web app; the Android apps are more reliable for restaurants and riders.
- Fixed delivery code mode is less safe, because anyone who knows the code can complete a delivery. A code per order is the default.
