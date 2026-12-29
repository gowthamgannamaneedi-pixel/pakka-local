package com.pakkalocal.restaurant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Runs while the restaurant is signed in, as an Android foreground service with a small "Ready for orders" notification.
 * Keeps one waiting check open with the server (/api/restaurant/alerts): the server answers the moment a new order is
 * paid, so the phone rings within about a second, also in other apps, with the screen off or the phone locked.
 * Rings at alarm volume with vibration until every new order is accepted (here or on the alert) or opened in the app.
 * Only real server answers are shown. Stops on sign-out.
 */
public class KitchenService extends Service {
    private static final String CH_STATUS = "kitchen_status", CH_RING = "kitchen_order_ring";
    private static final int ID_STATUS = 1, ID_ORDER = 2;
    private static volatile KitchenService inst;
    private static volatile boolean foreground = false;
    static volatile boolean pageRing = false;

    private volatile String token = "", api = "";
    private ScheduledExecutorService ex;
    private ExecutorService io;
    private String pollKey = null;
    private volatile int lastW = 0; private volatile long lastId = -1; private volatile String lastText = null;      // what is waiting now
    private final Set<Long> handled = new HashSet<>();
    private MediaPlayer ringer;
    private FloatingBubble bubble;      // round icon on the side of the screen while another app is in front
    private PowerManager.WakeLock wake;
    private final Handler main = new Handler(Looper.getMainLooper());

    static boolean isRunning() { return inst != null; }

    /** Called by the restaurant page (KitchenNativePlugin) with the session; empty token = signed out (stop). */
    static void sync(Context c, String token, String api) {
        android.content.SharedPreferences sp = c.getSharedPreferences("kitchen_bg", MODE_PRIVATE);
        if (!token.isEmpty() && !api.isEmpty()) {
            sp.edit().putString("token", token).putString("api", api).apply();
            ContextCompat.startForegroundService(c, new Intent(c, KitchenService.class).putExtra("token", token).putExtra("api", api));
        } else { sp.edit().clear().apply(); if (inst != null) c.stopService(new Intent(c, KitchenService.class)); }
    }
    static void setForeground(Context c, boolean fg) {
        foreground = fg;
        KitchenService s = inst;      // left the app while an order waits: show the Accept alert at once (do not wait for the next check)
        if (s != null) s.main.post(s::updateBubble);
        if (!fg && s != null && s.lastW > 0) s.main.post(() -> { s.orderNotification(s.lastW, s.lastText, s.lastId); s.startRing(); });
        if (fg) { NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE); if (nm != null) nm.cancel(ID_ORDER); }
    }
    static boolean ringFromPage(boolean on) { pageRing = on; KitchenService s = inst; if (s == null) return false; s.main.post(on ? s::startRing : s::stopRing); return true; }
    static void acceptFromAlert(Context c, long id) { c.startService(new Intent(c, KitchenService.class).setAction("pl.order.accept").putExtra("id", id)); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate(); inst = this; channels(); bubble = new FloatingBubble(this);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) { wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PakkaKitchen:orders"); wake.setReferenceCounted(false); }
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        if (i != null && "pl.order.accept".equals(i.getAction()) && inst != null && !token.isEmpty()) {
            final long id = i.getLongExtra("id", 0); handled.add(id); lastW = Math.max(0, lastW - 1); stopRing(); cancelOrder();
            if (io != null) io.execute(() -> { try { http("POST", "/api/restaurant/orders/" + id + "/accept", "{}", 10000); } catch (Exception ignored) {} });
            return START_STICKY;
        }
        if (i != null && i.hasExtra("token")) { token = str(i.getStringExtra("token")); api = str(i.getStringExtra("api")); }
        else { android.content.SharedPreferences sp = getSharedPreferences("kitchen_bg", MODE_PRIVATE); token = str(sp.getString("token", "")); api = str(sp.getString("api", "")); }
        Notification n = statusNotification();
        try { // Android 15+ stops a "data sync" service after 6 hours in the background (and the app crashed); "special use" has no limit
            if (Build.VERSION.SDK_INT >= 34) startForeground(ID_STATUS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else if (Build.VERSION.SDK_INT >= 29) startForeground(ID_STATUS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); else startForeground(ID_STATUS, n); }
        catch (Exception e) { stopSelf(); return START_NOT_STICKY; }
        if (token.isEmpty() || api.isEmpty()) { stopSelf(); return START_NOT_STICKY; }
        if (wake != null && !wake.isHeld()) wake.acquire();
        if (io == null) io = Executors.newSingleThreadExecutor();
        if (ex == null) { ex = Executors.newSingleThreadScheduledExecutor(); ex.scheduleWithFixedDelay(this::poll, 0, 1, TimeUnit.SECONDS); }
        updateBubble();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        inst = null; if (bubble != null) bubble.hide(); if (ex != null) ex.shutdownNow(); if (io != null) io.shutdownNow();
        if (wake != null && wake.isHeld()) wake.release(); stopRing(); cancelOrder(); super.onDestroy();
    }

    // ---------- new orders ----------
    private void poll() {
        try {
            String[] r = http("GET", "/api/restaurant/alerts?wait=20" + (pollKey == null ? "" : "&key=" + java.net.URLEncoder.encode(pollKey, "UTF-8")), null, 35000);
            int code = Integer.parseInt(r[0]);
            if (code == 401 || code == 403) { getSharedPreferences("kitchen_bg", MODE_PRIVATE).edit().clear().apply(); main.post(this::stopSelf); return; }      // signed out
            if (code != 200) { pollKey = null; Thread.sleep(2000); return; }
            JSONObject j = new JSONObject(r[1]); pollKey = j.optString("key", null);
            JSONArray p = j.optJSONArray("pending");
            Set<Long> now = new HashSet<>(); long firstId = -1; String text = null; int waiting = 0;
            for (int k = 0; p != null && k < p.length(); k++) {
                JSONObject o = p.getJSONObject(k); long id = o.optLong("id"); now.add(id);
                if (handled.contains(id)) continue; waiting++;
                if (firstId < 0) { firstId = id; text = "#" + o.optString("short") + " · " + o.optString("items") + (o.optLong("payout_paise", 0) > 0 ? " · you get ₹" + (o.optLong("payout_paise") / 100) : ""); }
            }
            handled.retainAll(now);
            final int w = waiting; final long id = firstId; final String t = text; final boolean front = inFront(); lastW = w; lastId = id; lastText = t;
            main.post(() -> { if (bubble != null) bubble.setAlert(w > 0);
                if (w > 0 && !front) { orderNotification(w, t, id); startRing(); }
                else if (w > 0) { if (pageRing) startRing(); }      // app on screen: the page stops the ring on Accept
                else { stopRing(); cancelOrder(); }
            });
        } catch (Exception ignored) { try { Thread.sleep(2000); } catch (InterruptedException ie) { /* stopping */ } }
    }
    private void updateBubble() { if (inst == null || bubble == null) return; if (foreground) bubble.hide(); else bubble.show(); }
    private boolean inFront() { if (!foreground) return false; PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE); return pm == null || pm.isInteractive(); }

    // ---------- ringer: loops at alarm volume with vibration until stopped ----------
    private void startRing() {
        if (ringer != null) return;
        try {
            ringer = new MediaPlayer();
            ringer.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            ringer.setDataSource(this, Uri.parse("android.resource://" + getPackageName() + "/" + R.raw.offer_ring));
            ringer.setLooping(true); ringer.prepare(); ringer.start();
        } catch (Exception e) { ringer = null; }
        Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
        if (v != null) { long[] pat = {0, 700, 500, 700, 500}; if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pat, 0)); else v.vibrate(pat, 0); }
    }
    private void stopRing() {
        if (ringer != null) { try { ringer.stop(); } catch (Exception ignored) {} ringer.release(); ringer = null; }
        Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE); if (v != null) v.cancel();
    }

    // ---------- notifications ----------
    private void channels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel st = new NotificationChannel(CH_STATUS, "Ready for orders", NotificationManager.IMPORTANCE_LOW);
        st.setDescription("Shown while the app listens for new orders");
        NotificationChannel rg = new NotificationChannel(CH_RING, "New orders (ringing)", NotificationManager.IMPORTANCE_HIGH);
        rg.setDescription("Rings until you accept or open a new order"); rg.setSound(null, null); rg.enableVibration(false); rg.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(st); nm.createNotificationChannel(rg);
    }
    // A plain picture, not the launcher icon: that one is an XML (adaptive) icon since Android 8 and cannot be read as a picture
    private static android.graphics.Bitmap logoBmp;
    private static android.graphics.Bitmap logo(Context c) { if (logoBmp == null) logoBmp = android.graphics.BitmapFactory.decodeResource(c.getResources(), R.drawable.pl_logo); return logoBmp; }

    /** Every notification looks like a message from "Pakka Local" (owner, 23 Dec): from Android 11 the full-colour logo then stands
     *  on the left, where other notifications have the one-colour icon. It needs a lasting "Pakka Local" shortcut. Sound, full-screen
     *  alert, buttons and channel stay as the caller set them. On older phones, or if the phone refuses any of this, the
     *  notification keeps its ordinary look with the colour logo on the right. Each has its own group, so Android does not put
     *  several of them together under the one-colour icon. */
    private static boolean shortcutReady;
    private static NotificationCompat.Builder asMessage(Context c, NotificationCompat.Builder b, String title, String body, String group) {
        b.setGroup("pl-" + group);
        if (Build.VERSION.SDK_INT < 30) return b;
        try {
            // Only one logo (owner, 23 Dec): Android draws the small icon again on the corner of the sender's picture and cuts that corner
            // out, so the small icon is empty here and the picture (the logo on a white card) leaves the corner free.
            IconCompat pic = IconCompat.createWithBitmap(android.graphics.BitmapFactory.decodeResource(c.getResources(), R.drawable.pl_logo_card));
            Person from = new Person.Builder().setName("Pakka Local").setKey("pakka_local").setIcon(pic).setImportant(true).build();
            if (!shortcutReady) {
                Intent open = new Intent(c, MainActivity.class).setAction(Intent.ACTION_MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                shortcutReady = ShortcutManagerCompat.pushDynamicShortcut(c, new ShortcutInfoCompat.Builder(c, "pakka_local").setShortLabel("Pakka Local").setLongLived(true).setPerson(from).setIcon(pic).setIntent(open).build());
                if (!shortcutReady) return b;
            }
            android.text.SpannableStringBuilder text = new android.text.SpannableStringBuilder(title);
            text.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD), 0, title.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            if (body != null && !body.isEmpty()) text.append(title.matches(".*[.!?:]\\s*") ? " " : ": ").append(body);      // one line, so the folded message shows more than its title
            NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(new Person.Builder().setName("You").build()).addMessage(text, System.currentTimeMillis(), from);
            b.setStyle(style).setSmallIcon(R.drawable.ic_stat_none).setShortcutId("pakka_local").setLargeIcon((android.graphics.Bitmap) null);      // the logo is already the sender's picture
        } catch (Throwable t) { /* ordinary look */ }
        return b;
    }

    private PendingIntent openApp(int req, String extra, long id) {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (extra != null) i.putExtra(extra, id);
        return PendingIntent.getActivity(this, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification statusNotification() {
        return asMessage(this, new NotificationCompat.Builder(this, CH_STATUS).setSmallIcon(R.drawable.ic_stat_logo).setLargeIcon(logo(this)).setContentTitle("Ready for orders")
            .setContentText("New orders ring here, even with the phone locked. Tap to open.").setOngoing(true).setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE).setContentIntent(openApp(0, null, 0)).setColor(0xFFD0450B).setPriority(NotificationCompat.PRIORITY_LOW),
            "Ready for orders", "New orders ring here, even with the phone locked. Tap to open.", "status").build();
    }
    private void orderNotification(int n, String text, long id) {
        PendingIntent full = openApp(41, "order", id), acc = openApp(42, "accept", id);
        Notification x = asMessage(this, new NotificationCompat.Builder(this, CH_RING).setSmallIcon(R.drawable.ic_stat_logo).setLargeIcon(logo(this))
            .setContentTitle(n > 1 ? n + " new orders waiting" : "New order").setContentText(text == null ? "Tap to see it" : text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text == null ? "Tap to see it" : text))
            .setPriority(NotificationCompat.PRIORITY_MAX).setCategory(NotificationCompat.CATEGORY_CALL).setOngoing(true).setAutoCancel(false).setOnlyAlertOnce(true)
            .setColor(0xFFD0450B).setContentIntent(full).setFullScreenIntent(full, true).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "Open", full).addAction(0, "Accept", acc),
            n > 1 ? n + " new orders waiting" : "New order", text == null ? "Tap to see it" : text, "order").build();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE); if (nm != null) nm.notify(ID_ORDER, x);
    }
    private void cancelOrder() { NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE); if (nm != null) nm.cancel(ID_ORDER); }

    // ---------- HTTPS (same server and session as the restaurant page) ----------
    private String[] http(String method, String path, String body, int readMs) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(api + path).openConnection();
        c.setRequestMethod(method); c.setConnectTimeout(10000); c.setReadTimeout(readMs);
        c.setRequestProperty("Authorization", "Bearer " + token); c.setRequestProperty("Accept", "application/json");
        if (body != null) { c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json"); try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); } }
        int code = c.getResponseCode(); InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in != null) { byte[] buf = new byte[8192]; int k; while ((k = in.read(buf)) > 0) out.write(buf, 0, k); in.close(); }
        c.disconnect(); return new String[]{String.valueOf(code), out.toString("UTF-8")};
    }
    private static String str(String s) { return s == null ? "" : s; }
}
