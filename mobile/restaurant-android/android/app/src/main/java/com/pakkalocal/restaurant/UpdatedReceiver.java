package com.pakkalocal.restaurant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/** Right after an app update Android has stopped the order ringer. Start it again at once, so orders ring without opening the app. */
public class UpdatedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())) return;
        SharedPreferences sp = c.getSharedPreferences("kitchen_bg", Context.MODE_PRIVATE);
        String token = sp.getString("token", ""), api = sp.getString("api", "");
        if (token == null || token.isEmpty() || api == null || api.isEmpty()) return;      // signed out
        try { KitchenService.sync(c, token, api); } catch (Exception ignored) {}      // not allowed on this phone: it starts when the app is opened
    }
}
