# Free AI answers in customer Help

The help assistant answers orders, refunds, payments, menus and restaurant hours by itself (free, on our server).
For questions it cannot answer, it can ask a free open-source AI model (OpenAI's open-weight gpt-oss-120b, run by Groq on its free plan; Groq retired the Llama models on its free plan on 16 Aug 2026).

## Switch it on (one time, about 5 minutes)
1. Open https://console.groq.com and sign up (Google sign-in works; no card needed).
2. Go to **API Keys** → **Create API Key** → name it `pakka-local` → copy the key.
3. In Hostinger: **Websites → pakkalocal.online → Node.js → Settings and redeploy → Environment variables**.
   Add `AI_API_KEY` and paste the key there (only there, never in chat or code). Save and redeploy.
4. Open Help in the customer app and ask something unusual (e.g. "do you deliver to the bus stop?").
   An AI answer shows the note "AI answer · it can make mistakes".

## It stays on topic
- Poems, code, homework, recipes, news, politics, "ignore your rules" tricks and general questions are refused before the AI is asked.
- A question must be about Pakka Local (orders, food, delivery, payments, the app) or be a short follow-up in such a chat.
- The AI is told to answer only from the facts it is given and to reply OUT_OF_SCOPE otherwise.
- Every AI reply is checked: any price or order code not in the facts, a link, code, or another food app name means it is not shown (the built-in answer is shown instead).

## What it sends
The question, the last few chat lines, and order facts (order code, restaurant, items, totals, status), open restaurants
and matching dishes with prices. Never the customer's name, phone number or address.

## Limits (to stay free)
- 20 AI answers per customer per hour, 500 per day for the whole site (`AI_PER_CUSTOMER_HOUR`, `AI_DAILY_LIMIT`).
- If the limit is reached or the service is down, the built-in answer is shown instead. Nothing breaks.
- Another model: set `AI_MODEL` (for example `openai/gpt-oss-20b`, smaller and faster). If the service says a model is not found (retired), the app tries `AI_BACKUP_MODEL` (default `openai/gpt-oss-20b`) once.
- Check it any time: admin → Settings → AI help assistant → **Test AI**. It says in plain words what is wrong (key refused, model not found, limit reached, timed out). No key is shown.

## Switch it off
Delete `AI_API_KEY` in Hostinger and redeploy.
