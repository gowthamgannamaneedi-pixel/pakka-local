package com.pakkalocal.app;

import android.app.Notification;
import android.app.Person;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.util.Log;

import androidx.annotation.RequiresApi;

import com.google.androidbrowserhelper.locationdelegation.LocationDelegationExtraCommandHandler;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

// Lets Chrome use this app's notification and location permissions for pakkalocal.online
// (order updates as notifications; "use my location" for a delivery address).
public class DelegationService extends com.google.androidbrowserhelper.trusted.DelegationService {
    private static final String SHORTCUT = "pakka_local";

    @Override
    public void onCreate() {
        super.onCreate();
        registerExtraCommandHandler(new LocationDelegationExtraCommandHandler());
    }

    /** Chrome hands over each website notification here, ready made with the one-colour icon. From Android 11 it is shown as a
     *  message from "Pakka Local" instead, with the full-colour logo on the left (same look as the Rider and Restaurant apps)
     *  and text only: photos are left out (owner, 28 Dec).
     *  Taps, buttons, sound and channel stay as Chrome set them. On older phones, or if anything here fails, Chrome's own look stays. */
    @Override
    public boolean onNotifyNotificationWithChannel(String platformTag, int platformId, Notification n, String channelName) {
        Notification show = n;
        if (Build.VERSION.SDK_INT >= 30) {
            try { show = asMessage(n, platformTag + "#" + platformId); }
            catch (Throwable t) { Log.w("PakkaLocal", "Notification keeps its ordinary look", t); }
        }
        return super.onNotifyNotificationWithChannel(platformTag, platformId, show, channelName);
    }

    @RequiresApi(30)
    private Notification asMessage(Notification original, String key) {
        Notification n = original.clone();      // the original stays untouched, for the ordinary look
        CharSequence title = n.extras.getCharSequence(Notification.EXTRA_TITLE), body = n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (body == null || body.length() == 0) body = n.extras.getCharSequence(Notification.EXTRA_TEXT);
        if (title == null || title.length() == 0) return original;

        // The picture (logo on a white card) leaves its corner free: Android draws the small icon there, so that one is empty.
        Icon pic = Icon.createWithBitmap(BitmapFactory.decodeResource(getResources(), R.drawable.pl_logo_card));
        Person from = new Person.Builder().setName("Pakka Local").setKey(SHORTCUT).setIcon(pic).setImportant(true).build();
        // Android shows the sender's picture on the left only when the app has a lasting shortcut for that sender
        Intent open = new Intent(this, LauncherActivity.class).setAction(Intent.ACTION_MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getSystemService(ShortcutManager.class).pushDynamicShortcut(new ShortcutInfo.Builder(this, SHORTCUT).setShortLabel("Pakka Local")
            .setLongLived(true).setPerson(from).setIcon(pic).setIntent(open).build());

        SpannableStringBuilder text = new SpannableStringBuilder(title);
        text.setSpan(new StyleSpan(Typeface.BOLD), 0, title.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (body != null && body.length() > 0) text.append(title.toString().matches("(?s).*[.!?:]\\s*") ? " " : ": ").append(body);
        long when = n.when > 0 ? n.when : System.currentTimeMillis();
        Notification.MessagingStyle style = new Notification.MessagingStyle(new Person.Builder().setName("You").build())
            .addMessage(new Notification.MessagingStyle.Message(text, when, from));

        for (String k : new String[]{Notification.EXTRA_BIG_TEXT, Notification.EXTRA_TITLE_BIG, Notification.EXTRA_PICTURE, "android.pictureIcon",
            Notification.EXTRA_LARGE_ICON_BIG, Notification.EXTRA_SUMMARY_TEXT, Notification.EXTRA_TEMPLATE,
            "android.appInfo"}) n.extras.remove(k);      // appInfo = built by Chrome: Android would then look for our icons inside Chrome and show nothing at all
        return Notification.Builder.recoverBuilder(this, n).setStyle(style).setSmallIcon(Icon.createWithResource(this, R.drawable.ic_stat_none)).setLargeIcon((Icon) null)
            .setShortcutId(SHORTCUT).setGroup("pl-" + key)      // own group: otherwise Android puts several together under the one-colour icon
            .build();
    }
}
