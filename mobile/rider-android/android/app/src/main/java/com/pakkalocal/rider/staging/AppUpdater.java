package com.pakkalocal.rider.staging;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.atomic.AtomicBoolean;

/** In-app update: downloads the new APK from pakkalocal.online, checks it, and only then opens Android's own "Update" screen.
 *  Each download has its own file and only one runs at a time: before, two downloads wrote to the same file and Android refused it.
 *  The same file is in the Restaurant and the Rider app (only the package differs). */
final class AppUpdater {
    static final class Refused extends Exception { final String code; Refused(String code, String msg) { super(msg); this.code = code; } }
    interface Progress { void at(int pct); }
    private static final AtomicBoolean BUSY = new AtomicBoolean(false);

    static boolean canInstall(Context c) { return Build.VERSION.SDK_INT < 26 || c.getPackageManager().canRequestPackageInstalls(); }
    static long code(PackageInfo p) { return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode; }

    /** Runs on a background thread. Every refusal has a code and a sentence the page can show as it is. */
    static void run(Context c, String url, Progress progress) throws Exception {
        if (!url.startsWith("https://pakkalocal.online/") || !url.endsWith(".apk")) throw new Refused("BAD_URL", "Not an allowed update address");
        if (!canInstall(c)) {
            try { c.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
            throw new Refused("NEED_PERMISSION", "Allow installs from this app, then tap Download update again");
        }
        if (!BUSY.compareAndSet(false, true)) throw new Refused("BUSY", "The update is already downloading. Wait a moment.");
        HttpURLConnection h = null;
        try {
            File dir = new File(c.getCacheDir(), "update"); dir.mkdirs();
            File[] old = dir.listFiles(); if (old != null) for (File f : old) f.delete();
            File apk = new File(dir, "update-" + System.currentTimeMillis() + ".apk");
            h = (HttpURLConnection) new URL(url).openConnection(); h.setConnectTimeout(15000); h.setReadTimeout(30000); h.setUseCaches(false);
            h.setRequestProperty("Accept-Encoding", "identity");
            if (h.getResponseCode() != 200) throw new Refused("DOWNLOAD_FAILED", "Download failed (" + h.getResponseCode() + "). Try again.");
            long total = Build.VERSION.SDK_INT >= 24 ? h.getContentLengthLong() : h.getContentLength(), done = 0; int last = -1;
            // Android needs room for the download, its own copy and the new app
            if (dir.getUsableSpace() < Math.max(total, 8_000_000L) * 4 + 30_000_000L) throw new Refused("NO_SPACE", "The phone is full. Free about 100 MB, then try again.");
            try (InputStream in = h.getInputStream(); FileOutputStream fo = new FileOutputStream(apk)) {
                byte[] buf = new byte[64 * 1024]; int n;
                while ((n = in.read(buf)) > 0) { fo.write(buf, 0, n); done += n; int pct = total > 0 ? (int) (done * 100 / total) : -1; if (pct != last) { last = pct; progress.at(pct); } }
                fo.getFD().sync();
            }
            if (total > 0 && done != total) throw new Refused("DOWNLOAD_FAILED", "The download stopped before the end. Check the internet and try again.");
            check(c, apk);
            Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", apk);
            c.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Refused e) { throw e; }
        catch (java.io.IOException e) { throw new Refused("DOWNLOAD_FAILED", "Download failed. Check the internet and try again."); }
        finally { if (h != null) h.disconnect(); BUSY.set(false); }
    }

    /** The same questions Android asks later, asked here first, so the person gets a clear reason and not just "App not installed". */
    private static void check(Context c, File apk) throws Exception {
        PackageManager pm = c.getPackageManager(); int f = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo now = pm.getPackageInfo(c.getPackageName(), f), next = pm.getPackageArchiveInfo(apk.getPath(), f);
        if (next == null || !c.getPackageName().equals(next.packageName)) throw new Refused("BAD_FILE", "The downloaded file is damaged. Tap Download update again.");
        if (code(next) <= code(now)) throw new Refused("SAME_VERSION", "This phone already has this version. Close the app and open it again.");
        HashSet<Signature> a = signers(now), b = signers(next);      // some phones cannot read it from a file: then Android decides
        if (!a.isEmpty() && !b.isEmpty() && !a.equals(b)) throw new Refused("OTHER_KEY", "This phone has a different copy of the app. Remove the app, then install it again from pakkalocal.online.");
    }
    private static HashSet<Signature> signers(PackageInfo p) {
        Signature[] s = Build.VERSION.SDK_INT >= 28 ? (p.signingInfo == null ? null : p.signingInfo.getApkContentsSigners()) : p.signatures;
        return s == null ? new HashSet<>() : new HashSet<>(Arrays.asList(s));
    }
    private AppUpdater() {}
}
