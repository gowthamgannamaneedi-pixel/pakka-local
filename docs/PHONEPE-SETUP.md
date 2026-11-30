# PhonePe payments (Standard Checkout v2)

Pakka Local takes online payments through PhonePe Payment Gateway. The customer pays on PhonePe's own page; Pakka Local
marks an order paid only after PhonePe's Order Status API says `COMPLETED` for the exact order amount. This is checked when
the customer comes back, when PhonePe's webhook arrives, and by a background check every 30 seconds.

## Settings (Hostinger > website > Node.js > Environment variables)

| Name | Value |
|---|---|
| `PAYMENT_PROVIDER` | `phonepe` |
| `PHONEPE_ENV` | `sandbox` for test mode (no real money), `production` when going live |
| `PHONEPE_CLIENT_ID` | Client Id from PhonePe Business Dashboard > Developer Settings > API Keys |
| `PHONEPE_CLIENT_VERSION` | Client Version from the same page (usually `1`) |
| `PHONEPE_CLIENT_SECRET` | Client Secret from the same page |
| `PHONEPE_WEBHOOK_USER` | optional: any username you choose (also typed in PhonePe's Webhook tab) |
| `PHONEPE_WEBHOOK_PASSWORD` | optional: any password you choose (also typed in PhonePe's Webhook tab) |

Test keys and live keys are different: switch all three keys and `PHONEPE_ENV` together. Never put keys in the code,
in chat, or in screenshots. Without the keys, ordering stays closed.

While `PHONEPE_ENV=sandbox` on the staging site, only tester numbers in `SANDBOX_PAYMENT_PHONES` can place orders (so
restaurants never cook for test orders from the public).

## Webhook (recommended)

PhonePe Business Dashboard > Developer Settings > Webhooks > Create Webhook (Test Mode on for test keys):
- URL: `https://pakkalocal.online/api/webhooks/phonepe`
- Username / password: the same as `PHONEPE_WEBHOOK_USER` / `PHONEPE_WEBHOOK_PASSWORD`
- Events: `checkout.order.completed`, `checkout.order.failed`

## Testing in sandbox

PhonePe's test card (from PhonePe's UAT docs): credit card `4208 5851 9011 6667`, expiry `06/2027`, CVV `508`;
bank OTP `123456`. UPI flows use PhonePe's simulator app (`com.phonepe.simulator`).

## Refunds

Refunds still use the manual UPI refund flow in the admin portal (PhonePe's refund API is not connected yet).
