package com.attendify.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(
    name = "AttendifyLocation",
    permissions = {
        @Permission(
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            },
            alias = "location"
        )
    }
)
public class AttendifyLocationPlugin extends Plugin {

    private static boolean detectMockFlag(Location loc) {
        if (loc == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return loc.isMock();
        }
        return loc.isFromMockProvider();
    }

    private JSObject serializeLocation(Location loc) {
        JSObject obj = new JSObject();
        obj.put("latitude", loc.getLatitude());
        obj.put("longitude", loc.getLongitude());
        obj.put("accuracyMeters", loc.hasAccuracy() ? loc.getAccuracy() : 9999);
        obj.put("provider", loc.getProvider() != null ? loc.getProvider() : "unknown");
        obj.put("isMockLocation", detectMockFlag(loc));
        obj.put("timestampMs", loc.getTime());
        long ageMs = Math.max(0L, (SystemClock.elapsedRealtimeNanos() - loc.getElapsedRealtimeNanos()) / 1_000_000L);
        obj.put("ageMs", ageMs);
        return obj;
    }

    @PluginMethod
    public void getFreshLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("location", call, "locationPermsCallback");
            return;
        }
        fetchSingleFreshFix(call);
    }

    @PermissionCallback
    private void locationPermsCallback(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            fetchSingleFreshFix(call);
        } else {
            call.reject("Location permission denied.", "PERMISSION_DENIED");
        }
    }

    @SuppressWarnings("MissingPermission")
    private void fetchSingleFreshFix(PluginCall call) {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            call.reject("Location service unavailable.", "LOCATION_UNAVAILABLE");
            return;
        }
        boolean gpsEnabled = false;
        boolean netEnabled = false;
        try {
            gpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            netEnabled = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception ignored) {}

        if (!gpsEnabled && !netEnabled) {
            call.reject("GPS / Location Services are turned off.", "LOCATION_DISABLED");
            return;
        }

        final boolean networkAvailable = netEnabled;
        final String provider = gpsEnabled ? LocationManager.GPS_PROVIDER : LocationManager.NETWORK_PROVIDER;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            CancellationSignal signal = new CancellationSignal();
            Handler handler = new Handler(Looper.getMainLooper());
            AtomicBoolean done = new AtomicBoolean(false);
            Runnable timeoutTask = () -> {
                if (done.compareAndSet(false, true)) {
                    signal.cancel();
                    call.reject("Timed out acquiring fresh GPS fix.", "TIMEOUT");
                }
            };
            handler.postDelayed(timeoutTask, 12_000L);

            lm.getCurrentLocation(provider, signal, ContextCompat.getMainExecutor(getContext()), loc -> {
                handler.removeCallbacks(timeoutTask);
                if (!done.compareAndSet(false, true)) return;
                if (loc == null && networkAvailable && !LocationManager.NETWORK_PROVIDER.equals(provider)) {
                    lm.getCurrentLocation(LocationManager.NETWORK_PROVIDER, null, ContextCompat.getMainExecutor(getContext()), fallback -> {
                        if (fallback == null) {
                            call.reject("Unable to acquire location fix.", "POSITION_UNAVAILABLE");
                        } else {
                            call.resolve(serializeLocation(fallback));
                        }
                    });
                    return;
                }
                if (loc == null) {
                    call.reject("Unable to acquire location fix.", "POSITION_UNAVAILABLE");
                } else {
                    call.resolve(serializeLocation(loc));
                }
            });
            return;
        }

        Handler mainHandler = new Handler(Looper.getMainLooper());
        AtomicBoolean settled = new AtomicBoolean(false);
        LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location loc) {
                lm.removeUpdates(this);
                if (settled.compareAndSet(false, true)) {
                    call.resolve(serializeLocation(loc));
                }
            }
            @Override public void onStatusChanged(String p, int s, Bundle e) {}
            @Override public void onProviderEnabled(String p) {}
            @Override public void onProviderDisabled(String p) {}
        };
        mainHandler.postDelayed(() -> {
            lm.removeUpdates(listener);
            if (settled.compareAndSet(false, true)) {
                call.reject("Timed out acquiring fresh GPS fix.", "TIMEOUT");
            }
        }, 12_000L);
        lm.requestSingleUpdate(provider, listener, Looper.getMainLooper());
    }
}
