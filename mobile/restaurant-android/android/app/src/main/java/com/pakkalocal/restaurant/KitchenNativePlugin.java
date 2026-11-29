package com.pakkalocal.restaurant;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Bridge between the restaurant web page and the background order ringer (KitchenService). */
@CapacitorPlugin(name = "KitchenNative")
public class KitchenNativePlugin extends Plugin {

    /** The page passes the signed-in session (empty token = signed out). Only our own https server is accepted. */
    @PluginMethod
    public void sync(PluginCall call) {
        String token = call.getString("token", ""), api = call.getString("api", "");
        if (!api.isEmpty() && !api.startsWith("https://") && !api.startsWith("http://localhost")) api = "";
        KitchenService.sync(getContext(), token, api);
        call.resolve(status());
    }

    @PluginMethod
    public void getStatus(PluginCall call) { call.resolve(status()); }

    /** Ring at alarm volume while new orders wait on screen; {ok:false} = service not running (the page rings itself). */
    @PluginMethod
    public void ring(PluginCall call) { JSObject o = new JSObject(); o.put("ok", KitchenService.ringFromPage(Boolean.TRUE.equals(call.getBoolean("on", false)))); call.resolve(o); }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String what = call.getString("what", "app"), pkg = getContext().getPackageName();
        Intent i;
        switch (what) {
            case "notifications": i = Build.VERSION.SDK_INT >= 26 ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg) : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)); break;
            case "fullscreen": i = Build.VERSION.SDK_INT >= 34 ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + pkg)) : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)); break;
            case "overlay": i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + pkg)); break;
            case "battery": i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg)); break;
            default: i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); } catch (Exception e) { try { getContext().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {} }
        call.resolve();
    }

    // ---------- in-app update (APK from pakkalocal.online only; Android asks to confirm) ----------
    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject o = new JSObject();
        try { android.content.pm.PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            o.put("versionCode", Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode); o.put("versionName", pi.versionName); } catch (Exception e) { o.put("versionCode", 0); }
        o.put("canInstall", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(o);
    }
    @PluginMethod
    public void installUpdate(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://pakkalocal.online/") || !url.endsWith(".apk")) { call.reject("Not an allowed update address", "BAD_URL"); return; }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { getContext().startActivity(i); } catch (Exception ignored) {}
            call.reject("Allow installs from Pakka Local Restaurant, then tap Update again", "NEED_PERMISSION"); return;
        }
        new Thread(() -> {
            File dir = new File(getContext().getCacheDir(), "update"); dir.mkdirs(); File out = new File(dir, "PakkaRestaurant-update.apk");
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection(); c.setConnectTimeout(15000); c.setReadTimeout(30000);
                if (c.getResponseCode() != 200) throw new Exception("Download failed (" + c.getResponseCode() + ")");
                long total = c.getContentLengthLong(), done = 0; int last = -1;
                try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(out)) {
                    byte[] buf = new byte[64 * 1024]; int n;
                    while ((n = in.read(buf)) > 0) { fo.write(buf, 0, n); done += n; int pct = total > 0 ? (int) (done * 100 / total) : -1;
                        if (pct != last) { last = pct; JSObject ev = new JSObject(); ev.put("pct", pct); notifyListeners("updateProgress", ev); } }
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
                getContext().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve();
            } catch (Exception e) { call.reject(e.getMessage() == null ? "Download failed" : e.getMessage(), "DOWNLOAD_FAILED"); }
            finally { if (c != null) c.disconnect(); }
        }).start();
    }

    private JSObject status() {
        JSObject o = new JSObject();
        o.put("native", true); o.put("running", KitchenService.isRunning());
        o.put("overlay", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(getContext()));
        o.put("notifications", androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        PowerManager pm = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        o.put("battery", Build.VERSION.SDK_INT < 23 || (pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName())));
        android.app.NotificationManager nm = (android.app.NotificationManager) getContext().getSystemService(android.content.Context.NOTIFICATION_SERVICE);
        o.put("fullScreen", Build.VERSION.SDK_INT < 34 || (nm != null && nm.canUseFullScreenIntent()));
        o.put("maker", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase()); o.put("sdk", Build.VERSION.SDK_INT);
        return o;
    }
}
