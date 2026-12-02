# Razorpay setup (test mode first)

Pakka Local takes online payments through Razorpay's Standard Web Checkout. No key is stored in the code: everything comes
from the hosting environment variables (Hostinger hPanel → the Node.js app → Environment variables).

## 1. Environment variables

| Name | Value | Notes |
| --- | --- | --- |
| `PAYMENT_PROVIDER` | `razorpay` | Replaces `phonepe`. The PhonePe variables can stay; they are ignored. |
| `RAZORPAY_KEY_ID` | `rzp_test_...` | From Razorpay Dashboard → Account & Settings → API Keys. Public, sent to the browser. |
| `RAZORPAY_KEY_SECRET` | (secret) | Paste it only in hPanel. It never reaches the browser and is never shown in admin. |
| `RAZORPAY_WEBHOOK_SECRET` | (secret you choose) | Optional but recommended; must match the webhook below. |

Save and redeploy after changing them.

## 2. Webhook (recommended)

Razorpay Dashboard → Webhooks → Add new webhook:

- URL: `https://pakkalocal.online/api/webhooks/razorpay`
- Secret: the same value as `RAZORPAY_WEBHOOK_SECRET`
- Events: `payment.captured`, `order.paid`

Without the webhook, payments are still confirmed when the customer returns and by the background check every 30 seconds.

## 3. How a payment is accepted

1. The server creates a Razorpay order for the exact bill amount.
2. Razorpay's checkout window opens on the payment page.
3. The browser sends back the order id, payment id and signature.
4. The server checks the signature (HMAC-SHA256 with the key secret) **and** asks Razorpay that the order is paid in full.
   Only then does the order go to the restaurant. Unpaid orders expire after the payment time limit.

## 4. Testing (test keys, no real money)

- In test mode only the tester numbers in `SANDBOX_PAYMENT_PHONES` can pay online.
- Card `4111 1111 1111 1111`, any future expiry, any CVV; or UPI `success@razorpay` (`failure@razorpay` to test a failure).
- Admin → Settings → **Check payment connection** shows whether Razorpay accepted the keys.

## 5. Going live

Complete Razorpay KYC, generate live keys (`rzp_live_...`), replace both key variables, set up the webhook in live mode,
and redeploy. Do this only after approval.
