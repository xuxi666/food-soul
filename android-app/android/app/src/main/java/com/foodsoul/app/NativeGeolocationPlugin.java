package com.foodsoul.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * 原生定位：只使用 Android 系统 LocationManager（GPS / 网络），不依赖 Google Play 服务。
 *
 * JS 侧沿用 Capacitor Geolocation 的调用形状：
 * requestPermissions() -> { location, coarseLocation }
 * getCurrentPosition({ enableHighAccuracy, timeout, maximumAge }) -> { timestamp, coords }
 */
@CapacitorPlugin(
    name = "NativeGeolocation",
    permissions = @Permission(
        strings = {
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.ACCESS_FINE_LOCATION
        },
        alias = "location"
    )
)
public class NativeGeolocationPlugin extends Plugin {
    private static final String TAG = "NativeGeolocation";
    private static final String ERR_PERMISSION = "OS-PLUG-GLOC-0003";
    private static final String ERR_DISABLED = "OS-PLUG-GLOC-0007";
    private static final String ERR_TIMEOUT = "OS-PLUG-GLOC-0010";
    private static final String ERR_UNAVAILABLE = "OS-PLUG-GLOC-0002";
    private static final long STALE_AFTER_MS = 5 * 60_000L;

    private PluginCall pendingCall;
    private LocationManager locationManager;
    private LocationListener locationListener;
    private Handler handler;
    private Runnable timeoutRunnable;

    @Override
    @PluginMethod
    @PermissionCallback
    public void checkPermissions(PluginCall call) {
        call.resolve(permissionResult());
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        // 已有粗略定位时直接使用，避免 Android 12+ 反复弹出“精确位置”升级提示。
        if (isGranted(Manifest.permission.ACCESS_FINE_LOCATION)
            || isGranted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            checkPermissions(call);
            return;
        }
        requestPermissionForAlias("location", call, "checkPermissions");
    }

    @PluginMethod
    public void getCurrentPosition(PluginCall call) {
        if (!hasAnyLocationPermission()) {
            call.reject("定位权限未授予", ERR_PERMISSION);
            return;
        }

        Boolean highAccuracyValue = call.getBoolean("enableHighAccuracy");
        final boolean highAccuracy = Boolean.TRUE.equals(highAccuracyValue);
        // Capacitor 的 PluginCall.getLong() 只接受 Java Long，而 JS 桥传进来的
        // 数字通常是 Integer/Double，getLong() 会静默返回 null，导致 timeout 和
        // maximumAge 永远走默认值（12 秒 / 不读缓存）。这里统一按 Number 读取。
        final long timeout = Math.max(
            1000L,
            Math.min(numberOption(call, "timeout", 12_000L), 60_000L)
        );
        final long maximumAge = Math.max(0L, numberOption(call, "maximumAge", 0L));

        Runnable start = () -> requestLocation(call, highAccuracy, timeout, maximumAge);
        if (getActivity() != null) {
            getActivity().runOnUiThread(start);
        } else {
            new Handler(Looper.getMainLooper()).post(start);
        }
    }

    @Override
    public void handleOnDestroy() {
        fail("定位已取消", ERR_UNAVAILABLE);
        super.handleOnDestroy();
    }

    private void requestLocation(
        PluginCall call,
        boolean highAccuracy,
        long timeout,
        long maximumAge
    ) {
        if (!hasAnyLocationPermission()) {
            call.reject("定位权限未授予", ERR_PERMISSION);
            return;
        }

        LocationManager manager =
            (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (manager == null) {
            call.reject("当前设备没有可用的定位服务", ERR_UNAVAILABLE);
            return;
        }
        if (!isLocationEnabled(manager)) {
            call.reject("系统定位服务未开启", ERR_DISABLED);
            return;
        }

        boolean gpsEnabled = isGranted(Manifest.permission.ACCESS_FINE_LOCATION)
            && isProviderEnabled(manager, LocationManager.GPS_PROVIDER);
        boolean networkEnabled = isProviderEnabled(manager, LocationManager.NETWORK_PROVIDER);
        // Android 12+ 的平台 fused provider 能用 Wi-Fi/基站给出比纯 GPS 更快的首点；
        // 设备没有该 provider 时 isProviderEnabled 返回 false，不影响原有逻辑。
        boolean fusedEnabled = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && isProviderEnabled(manager, LocationManager.FUSED_PROVIDER);

        List<String> providers = new ArrayList<>();
        if (fusedEnabled) providers.add(LocationManager.FUSED_PROVIDER);
        if (highAccuracy) {
            if (gpsEnabled) providers.add(LocationManager.GPS_PROVIDER);
            if (networkEnabled) providers.add(LocationManager.NETWORK_PROVIDER);
        } else {
            if (networkEnabled) providers.add(LocationManager.NETWORK_PROVIDER);
            if (gpsEnabled) providers.add(LocationManager.GPS_PROVIDER);
        }

        if (providers.isEmpty()) {
            call.reject("系统定位服务未开启", ERR_DISABLED);
            return;
        }

        Location cached = bestCachedLocation(manager, providers, maximumAge);
        if (cached != null) {
            call.resolve(locationResult(cached));
            return;
        }

        // 同一时间只保留一个定位请求，新请求会取消旧请求，避免 WebView 重载后悬挂。
        if (pendingCall != null) {
            fail("已被新的定位请求替换", ERR_UNAVAILABLE);
        }

        pendingCall = call;
        locationManager = manager;
        handler = new Handler(Looper.getMainLooper());
        locationListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                // 某些 provider 会先回吐一个很旧的缓存点；如果调用方要的是新定位，
                // 不能把它当成实时结果，否则会提前结束等待。缓存兜底由
                // bestCachedLocation() 在明确的 maximumAge 下处理。
                long age = locationAgeMs(location);
                if (age > Math.max(maximumAge, 60_000L)) return;
                succeed(location);
            }

            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {
                // Android 系统定位状态变化，不需要额外处理。
            }

            @Override
            public void onProviderEnabled(String provider) {
                // 等待已有请求返回或超时。
            }

            @Override
            public void onProviderDisabled(String provider) {
                // 另一个 provider 仍可能返回；全部不可用时会由超时收敛。
            }
        };

        int requested = 0;
        boolean securityDenied = false;
        for (String provider : providers) {
            try {
                manager.requestLocationUpdates(
                    provider,
                    0L,
                    0f,
                    locationListener,
                    Looper.getMainLooper()
                );
                requested++;
            } catch (SecurityException error) {
                securityDenied = true;
                Log.w(TAG, "requestLocationUpdates denied for " + provider, error);
            } catch (Exception error) {
                // 单个 provider 不可用时继续尝试其他 provider。
                Log.w(TAG, "requestLocationUpdates failed for " + provider, error);
            }
        }

        if (requested == 0) {
            Log.w(TAG, "no location provider accepted the request; gps=" + gpsEnabled
                + " network=" + networkEnabled + " securityDenied=" + securityDenied);
            String message = securityDenied ? "定位权限未授予" : "暂时无法获取位置";
            String code = securityDenied ? ERR_PERMISSION : ERR_UNAVAILABLE;
            fail(message, code);
            return;
        }

        timeoutRunnable = () -> fail("定位超时", ERR_TIMEOUT);
        handler.postDelayed(timeoutRunnable, timeout);
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        result.put(
            "location",
            isGranted(Manifest.permission.ACCESS_FINE_LOCATION) ? "granted" : "denied"
        );
        result.put(
            "coarseLocation",
            isGranted(Manifest.permission.ACCESS_COARSE_LOCATION) ? "granted" : "denied"
        );
        return result;
    }

    private boolean hasAnyLocationPermission() {
        return isGranted(Manifest.permission.ACCESS_FINE_LOCATION)
            || isGranted(Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private boolean isGranted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission)
            == PackageManager.PERMISSION_GRANTED;
    }

    private long numberOption(PluginCall call, String name, long fallback) {
        try {
            Object value = call.getData() == null ? null : call.getData().opt(name);
            if (value instanceof Number) return ((Number) value).longValue();
            if (value instanceof String) return Long.parseLong((String) value);
        } catch (Exception error) {
            // 非法参数时保留默认值，不把定位调用直接打断。
        }
        return fallback;
    }

    private boolean isProviderEnabled(LocationManager manager, String provider) {
        try {
            return manager.isProviderEnabled(provider);
        } catch (Exception error) {
            return false;
        }
    }

    private boolean isLocationEnabled(LocationManager manager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return manager.isLocationEnabled();
        }
        try {
            return Settings.Secure.getInt(
                getContext().getContentResolver(),
                Settings.Secure.LOCATION_MODE
            ) != Settings.Secure.LOCATION_MODE_OFF;
        } catch (Settings.SettingNotFoundException error) {
            return true;
        }
    }

    private Location bestCachedLocation(
        LocationManager manager,
        List<String> providers,
        long maximumAge
    ) {
        if (maximumAge <= 0) return null;

        Location best = null;
        for (String provider : providers) {
            try {
                Location candidate = manager.getLastKnownLocation(provider);
                if (candidate == null) continue;
                long age = locationAgeMs(candidate);
                if (age == Long.MAX_VALUE || age < 0 || age > maximumAge) continue;
                if (best == null || isBetterLocation(candidate, best)) {
                    best = candidate;
                }
            } catch (Exception error) {
                // 某个 provider 没有缓存位置时继续检查其他 provider。
            }
        }
        return best;
    }

    /**
     * 部分机型（尤其 Samsung / Android 13+）的 getLastKnownLocation() 只填
     * elapsedRealtimeNanos，getTime() 可能是 0。不能因此丢掉可用的缓存位置；
     * 先看墙钟，失效时用开机时长换算年龄。
     */
    private long locationAgeMs(Location location) {
        if (location == null) return Long.MAX_VALUE;
        long time = location.getTime();
        if (time > 0) {
            return Math.max(0L, System.currentTimeMillis() - time);
        }
        long elapsed = location.getElapsedRealtimeNanos();
        if (elapsed > 0) {
            return Math.max(0L, (SystemClock.elapsedRealtimeNanos() - elapsed) / 1_000_000L);
        }
        return Long.MAX_VALUE;
    }

    private boolean isBetterLocation(Location candidate, Location current) {
        if (candidate.getTime() != current.getTime()) {
            return candidate.getTime() > current.getTime();
        }
        if (candidate.hasAccuracy() && current.hasAccuracy()) {
            return candidate.getAccuracy() < current.getAccuracy();
        }
        return candidate.hasAccuracy() && !current.hasAccuracy();
    }

    private JSObject locationResult(Location location) {
        JSObject coords = new JSObject();
        coords.put("latitude", location.getLatitude());
        coords.put("longitude", location.getLongitude());
        if (location.hasAccuracy()) coords.put("accuracy", (double) location.getAccuracy());
        if (location.hasAltitude()) coords.put("altitude", location.getAltitude());
        if (location.hasSpeed()) coords.put("speed", (double) location.getSpeed());
        if (location.hasBearing()) coords.put("heading", (double) location.getBearing());

        long ageMs = locationAgeMs(location);
        long timestamp = location.getTime();
        if (timestamp <= 0 && ageMs != Long.MAX_VALUE) {
            timestamp = System.currentTimeMillis() - ageMs;
        }
        if (timestamp <= 0) timestamp = System.currentTimeMillis();

        JSObject result = new JSObject();
        result.put("timestamp", timestamp);
        result.put("ageMs", ageMs == Long.MAX_VALUE ? -1L : ageMs);
        // 缓存位置可能来自很久以前；JS 层会显式提示，不会把它冒充成刚定位到的坐标。
        result.put("stale", ageMs == Long.MAX_VALUE || ageMs > STALE_AFTER_MS);
        result.put("coords", coords);
        return result;
    }

    private void succeed(Location location) {
        PluginCall call = pendingCall;
        if (call == null) return;
        JSObject result = locationResult(location);
        cleanup();
        call.resolve(result);
    }

    private void fail(String message, String code) {
        PluginCall call = pendingCall;
        if (call == null) return;
        cleanup();
        call.reject(message, code);
    }

    private void cleanup() {
        if (locationManager != null && locationListener != null) {
            try {
                locationManager.removeUpdates(locationListener);
            } catch (Exception error) {
                // 忽略清理异常，不能影响当前调用结果。
            }
        }
        if (handler != null && timeoutRunnable != null) {
            handler.removeCallbacks(timeoutRunnable);
        }
        pendingCall = null;
        locationManager = null;
        locationListener = null;
        handler = null;
        timeoutRunnable = null;
    }
}