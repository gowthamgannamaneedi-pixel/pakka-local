package com.pakkalocal.restaurant;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebSettings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

// Pakka Local Restaurant: opens the restaurant portal (see capacitor.config.json). While the restaurant is signed in,
// KitchenService rings for new orders in the background and on the lock screen until they are accepted or opened.
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KitchenNativePlugin.class);
        super.onCreate(savedInstanceState);
        WebSettings ws = getBridge().getWebView().getSettings();
        ws.setMediaPlaybackRequiresUserGesture(false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);      // kitchen screen stays on while in front
        // Android 13+: notifications must be allowed for the order alert
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7);
        handleOrder(getIntent());
    }

    // Opened from the ringing order alert: show over the lock screen and wake the screen. "Accept" accepts on the server.
    @Override
    protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); handleOrder(intent); }
    private void handleOrder(Intent i) {
        if (i == null || !(i.hasExtra("order") || i.hasExtra("accept"))) return;
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        long acc = i.getLongExtra("accept", 0);
        if (acc > 0) KitchenService.acceptFromAlert(this, acc);
        getBridge().getWebView().postDelayed(() -> getBridge().getWebView().evaluateJavascript("location.hash='#/orders';", null), 600);
        i.removeExtra("order"); i.removeExtra("accept");
    }

    @Override public void onStart() { super.onStart(); KitchenService.setForeground(this, true); }
    @Override public void onStop() { KitchenService.setForeground(this, false); super.onStop(); }
}
