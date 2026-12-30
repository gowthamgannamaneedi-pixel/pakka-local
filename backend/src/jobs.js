import fs from 'node:fs';
import path from 'node:path';
import { backupDb } from './db/index.js';
import { purgeLocations } from './services/tracking.js';
import { pruneRoutes } from './services/liveRoute.js';
import { purgeRouteCache } from './services/routing.js';
import { getSetting, expireStalePayments, endSuspensions, autoCancelStale, noRiderWatch, noCoverageWatch, reopenDue, onNotify } from './services/core.js';
import { dispatchPush, processCampaigns } from './services/push.js';
import { sendDaily, sendRiderTips } from './services/daily.js';
import { sendAdminSummary } from './services/growthReports.js';
import { sendPayReminders } from './services/payReminder.js';
import { stuckWatch } from './services/stuckOrders.js';
import { lateWatch, sendChatWeekly } from './services/chatbot.js';
import { reconcileDue } from './services/phonepe.js';
import { reconcileDue as razorpayDue } from './services/razorpay.js';
// Runs on the server regardless of any browser session.
export const reopenDueRestaurants = (db, now = new Date()) => reopenDue(db, now.toISOString());

const BACKUP_RE = /^pakka-local-.*\.sqlite$/;
const backupsIn = (dir) => { try { return fs.readdirSync(dir).filter((f) => BACKUP_RE.test(f)).sort(); } catch { return []; } };
// A backup only when the newest one is older than everyHours; keeps the newest `keep` backups (older ones are deleted).
export async function backupIfDue(db, dir, { everyHours = 24, keep = 14, now = Date.now() } = {}) {
  const files = backupsIn(dir), last = files.length ? fs.statSync(path.join(dir, files.at(-1))).mtimeMs : 0;
  let made = null;
  if (now - last >= everyHours * 3600_000) made = await backupDb(db, dir);
  const all = backupsIn(dir), removed = all.slice(0, Math.max(0, all.length - keep));
  for (const f of removed) fs.rmSync(path.join(dir, f), { force: true });
  return { made, removed: removed.length };
}

// One pass of every scheduled task. Used by the cron entry point (scripts/run-jobs.js) on hosts that stop idle apps
// (Hostinger web apps), where in-process timers cannot be relied on. Each task is independent: one failure never stops the rest.
export async function runJobsOnce(db, backupDir, { backupEveryHours = 24, backupKeep = 14 } = {}) {
  const out = {}, run = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = 'error'; console.error(`${name}:`, e.message); } };
  await run('reopened', () => reopenDueRestaurants(db));
  await run('suspensions_ended', () => endSuspensions(db));
  await run('payments_expired', () => expireStalePayments(db));
  await run('auto_cancelled', () => autoCancelStale(db));
  await run('phonepe_checked', () => reconcileDue(db));
  await run('razorpay_checked', () => razorpayDue(db));
  await run('campaigns', () => processCampaigns(db));
  await run('daily', () => sendDaily(db));
  await run('rider tips', () => sendRiderTips(db));
  await run('admin summary', () => sendAdminSummary(db));
  await run('payment reminders', () => sendPayReminders(db));
  await run('stuck orders', () => stuckWatch(db));
  await run('late notices', () => lateWatch(db));
  await run('chatbot weekly', () => sendChatWeekly(db));
  await run('push', () => dispatchPush(db));
  await run('locations_purged', () => purgeLocations(db));
  await run('routes_purged', () => purgeRouteCache(db));
  await run('backup', async () => { const r = await backupIfDue(db, backupDir, { everyHours: backupEveryHours, keep: backupKeep }); return { made: !!r.made, removed: r.removed }; });
  return out;
}

export function startJobs(db, backupDir, { backupKeep = 14 } = {}) {
  // instant delivery: a new notification goes to the phones right after the work that made it (a payment, an order step), not at the
  // next pass of the loops below; several at once share one send. The loops stay as the backstop (retries, phones that did not answer).
  let kicked = false, stopped = false;
  onNotify(() => { if (kicked || stopped) return; kicked = true;
    setImmediate(() => { kicked = false; dispatchPush(db).catch((e) => console.error('instant push:', e.message)); }); });
  const timers = [
    setInterval(() => { try { reopenDueRestaurants(db); } catch (e) { console.error('reopen job:', e.message); } }, 15_000),
    setInterval(() => { try { endSuspensions(db); } catch (e) { console.error('suspension job:', e.message); } }, 60_000),
    setInterval(() => { try { expireStalePayments(db); } catch (e) { console.error('payment expiry:', e.message); } }, 60_000),
    setInterval(() => { try { autoCancelStale(db); } catch (e) { console.error('auto cancel:', e.message); } }, 60_000),
    setInterval(() => { try { noRiderWatch(db); noCoverageWatch(db); } catch (e) { console.error('no rider watch:', e.message); } }, 10_000),      // every 10 s so the alert is near-instant      // nobody online while orders wait (every 10 min) or restaurants are open (every 30 min): alert admins
    (() => { let busy = false; return setInterval(async () => { if (busy) return; busy = true; try { await reconcileDue(db); await razorpayDue(db); } catch (e) { console.error('gateway check:', e.message); } finally { busy = false; } }, 30_000); })(),
    // a fresh payment is confirmed within seconds even when the customer's page never came back from their UPI app
    (() => { let busy = false; return setInterval(async () => { if (busy) return; busy = true; try { await razorpayDue(db, { recentMs: 4 * 60_000 }); } catch (e) { console.error('gateway check:', e.message); } finally { busy = false; } }, 2000); })(),
    // a customer who takes longer to pay: every 5 s until the time to pay is over (before: every 30 s, so the order alert came late)
    (() => { let busy = false; return setInterval(async () => { if (busy) return; busy = true; try { await razorpayDue(db, { olderMs: 4 * 60_000, recentMs: (Number(getSetting(db, 'payment_timeout_min')) + 2) * 60_000 }); } catch (e) { console.error('gateway check:', e.message); } finally { busy = false; } }, 5000); })(),
    // urgent alerts every second. Passes may overlap on purpose (each delivery is claimed by one pass), so a slow phone never delays the next alert.
    setInterval(() => { dispatchPush(db, { urgentOnly: true }).catch((e) => console.error('urgent push:', e.message)); }, 1000),
    (() => { let busy = false; return setInterval(async () => { if (busy) return; busy = true; try { processCampaigns(db); await dispatchPush(db); } catch (e) { console.error('push job:', e.message); } finally { busy = false; } }, 2000); })(),
    setInterval(() => { try { purgeLocations(db); pruneRoutes(new Set(db.prepare("SELECT id FROM orders WHERE status='PICKED_UP'").pluck().all())); } catch (e) { console.error('location cleanup:', e.message); } }, 60_000),      // backstop; the database trigger does the immediate cleanup
    setInterval(() => { try { sendDaily(db); sendRiderTips(db); } catch (e) { console.error('daily notify:', e.message); } }, 5 * 60_000),      // one friendly message a day per customer
    setInterval(() => { try { sendAdminSummary(db); } catch (e) { console.error('admin summary:', e.message); } }, 60_000),      // once a night
    setInterval(() => { try { sendPayReminders(db); } catch (e) { console.error('payment reminders:', e.message); } }, 60_000),      // off until an admin turns it on
    setInterval(() => { try { stuckWatch(db); } catch (e) { console.error('stuck orders:', e.message); } }, 30_000),      // orders that stopped moving
    setInterval(() => { try { lateWatch(db); } catch (e) { console.error('late notices:', e.message); } }, 60_000),      // tell the customer first when an order runs late
    setInterval(() => { try { sendChatWeekly(db); } catch (e) { console.error('chatbot weekly:', e.message); } }, 300_000),      // Monday chatbot summary to admins
    setInterval(() => { try { purgeRouteCache(db); } catch (e) { console.error('route cache cleanup:', e.message); } }, 6 * 3600_000),      // expired road distances
    setInterval(() => backupIfDue(db, backupDir, { everyHours: 6, keep: backupKeep }).catch(e => console.error('backup:', e.message)), 6 * 3600_000)
  ];
  return () => { stopped = true; onNotify(null); timers.forEach(clearInterval); };
}
