package com.pakkalocal.app;

import com.google.androidbrowserhelper.locationdelegation.LocationDelegationExtraCommandHandler;

// Lets Chrome use this app's notification and location permissions for pakkalocal.online
// (order updates as notifications; "use my location" for a delivery address).
public class DelegationService extends com.google.androidbrowserhelper.trusted.DelegationService {
    @Override
    public void onCreate() {
        super.onCreate();
        registerExtraCommandHandler(new LocationDelegationExtraCommandHandler());
    }
}
