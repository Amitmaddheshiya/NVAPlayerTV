package com.nvaplayer.signage;

import android.provider.Settings;
import android.content.Context;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.StatFs;
import android.app.Activity;
import android.content.ClipData;
import android.content.pm.ActivityInfo;
import android.media.AudioManager;
import android.view.WindowManager;

import androidx.core.content.FileProvider;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.lang.ref.WeakReference;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import org.json.JSONObject;
import org.json.JSONArray;

public class DeviceIdModule extends ReactContextBaseJavaModule implements ActivityEventListener {
    private static final String PREFS_NAME = "kiosk_prefs";
    private static final String KEY_AUTO_REOPEN_ENABLED = "auto_reopen_enabled";
    private static final String KEY_AUTO_REOPEN_MANUAL_OFF = "auto_reopen_manual_off";
    private static final String KEY_LICENSE_ACTIVATED = "license_activated";
    private static final String KEY_VIDEO_CACHE_MAX_BYTES = "video_cache_max_bytes";
    private static final String KEY_APP_MODE = "app_mode";
    private static final int MAIN_REOPEN_REQ_CODE = 7201;
    private static final int SERVICE_REOPEN_REQ_CODE = 7202;
    private static final int PICK_MEDIA_REQ_CODE = 8101;
    private static WeakReference<ReactApplicationContext> sharedReactContextRef = new WeakReference<>(null);

    private final ReactApplicationContext reactContext;
    private Promise pendingMediaPickerPromise;
    private int pendingUploadSection = 1;
    private final Map<Integer, List<SelectedUploadFile>> stagedMediaBySection = new HashMap<>();
    private final Object localUploadLock = new Object();

    DeviceIdModule(ReactApplicationContext context) {
        super(context);
        this.reactContext = context;
        sharedReactContextRef = new WeakReference<>(context);
        EmbeddedCmsRuntime.attachReactContext(context);
        context.addActivityEventListener(this);
    }

    @Override
    public String getName() {
        return "DeviceIdModule";
    }

    @ReactMethod
    public void addListener(String eventName) {
        // Required by NativeEventEmitter on Android.
    }

    @ReactMethod
    public void removeListeners(double count) {
        // Required by NativeEventEmitter on Android.
    }

    public static void emitRemoteKeyEvent(String eventType, int action) {
        try {
            ReactApplicationContext context = sharedReactContextRef.get();
            if (context == null || !context.hasActiveReactInstance()) return;
            WritableMap payload = Arguments.createMap();
            payload.putString("eventType", String.valueOf(eventType == null ? "" : eventType));
            payload.putInt("eventKeyAction", action);
            context
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit("tvRemoteKey", payload);
        } catch (Exception ignored) {
        }
    }

    @ReactMethod
    public void startEmbeddedCmsServer() {
        EmbeddedCmsRuntime.ensureStarted(reactContext.getApplicationContext());
    }

    /**
     * Opens the Android network settings so an offline-locked TV can be
     * connected to Wi-Fi/Ethernet. Tries Wi-Fi settings first, then the
     * generic wireless panel, then the main Settings app as a fallback.
     */
    @ReactMethod
    public void openNetworkSettings() {
        Activity activity = getCurrentActivity();
        Context ctx = activity != null ? activity : reactContext;
        String[] actions = {
                Settings.ACTION_WIFI_SETTINGS,
                "android.settings.WIFI_IP_SETTINGS",
                Settings.ACTION_SETTINGS
        };
        for (String action : actions) {
            try {
                Intent intent = new Intent(action);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                return;
            } catch (Exception ignored) {
                // Try the next fallback action.
            }
        }
    }

    @ReactMethod
    public void resetPlayerControlSession() {
        EmbeddedCmsRuntime.resetPlayerControlSession();
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap getCmsAccessInfo() {
        return EmbeddedCmsRuntime.getCmsAccessInfoMap(reactContext.getApplicationContext());
    }

    @ReactMethod
    public void setDeviceName(String value) {
        EmbeddedCmsRuntime.setDeviceName(reactContext.getApplicationContext(), value);
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String getDeviceName() {
        return EmbeddedCmsRuntime.getDeviceName(reactContext.getApplicationContext());
    }

    @ReactMethod
    public void setDeviceRuntimeInfo(String json) {
        EmbeddedCmsRuntime.setRuntimeInfo(reactContext.getApplicationContext(), json);
    }

    @ReactMethod
    public void mergeDeviceRuntimeInfo(String json) {
        try {
            EmbeddedCmsRuntime.mergeRuntimeInfo(reactContext.getApplicationContext(), new org.json.JSONObject(json));
        } catch (Exception ignored) {
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String getDeviceId() {
        Context context = reactContext.getApplicationContext();
        return Settings.Secure.getString(
                context.getContentResolver(),
                Settings.Secure.ANDROID_ID
        );
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String getAppVersion() {
        try {
            PackageManager pm = reactContext.getPackageManager();
            PackageInfo info = pm.getPackageInfo(reactContext.getPackageName(), 0);
            return String.valueOf(info.versionName);
        } catch (Exception ignored) {
            return "";
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap getStorageStats() {
        WritableMap out = Arguments.createMap();
        out.putDouble("freeBytes", 0);
        out.putDouble("totalBytes", 0);

        try {
            File dataDir = reactContext.getFilesDir();
            if (dataDir == null) return out;
            StatFs statFs = new StatFs(dataDir.getAbsolutePath());
            long blockSize = statFs.getBlockSizeLong();
            long totalBlocks = statFs.getBlockCountLong();
            long availableBlocks = statFs.getAvailableBlocksLong();
            out.putDouble("freeBytes", (double) (availableBlocks * blockSize));
            out.putDouble("totalBytes", (double) (totalBlocks * blockSize));
        } catch (Exception ignored) {
        }

        return out;
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public boolean canDrawOverlays() {
        try {
            Context context = reactContext.getApplicationContext();
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                return true;
            }
            return Settings.canDrawOverlays(context);
        } catch (Exception ignored) {
            return false;
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public boolean hasManageExternalStoragePermission() {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                return true;
            }
            return Environment.isExternalStorageManager();
        } catch (Exception ignored) {
            return false;
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public boolean isIgnoringBatteryOptimizations() {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                return true;
            }
            Context context = reactContext.getApplicationContext();
            PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            return powerManager == null || powerManager.isIgnoringBatteryOptimizations(context.getPackageName());
        } catch (Exception ignored) {
            return true;
        }
    }

    @ReactMethod
    public void openIgnoreBatteryOptimizationSettings() {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
            Context context = reactContext.getApplicationContext();
            Intent intent = new Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + context.getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception ignored) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                reactContext.getApplicationContext().startActivity(fallback);
            } catch (Exception ignoredAgain) {
                openAppDetailsSettings();
            }
        }
    }

    @ReactMethod
    public void openManageAllFilesSettings() {
        try {
            Context context = reactContext.getApplicationContext();
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                intent = new Intent(
                        Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:" + context.getPackageName())
                );
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception firstError) {
            try {
                Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                reactContext.getApplicationContext().startActivity(fallback);
            } catch (Exception ignored) {
            }
        }
    }

    @ReactMethod
    public void openManageAllFilesGlobalSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            reactContext.getApplicationContext().startActivity(intent);
        } catch (Exception ignored) {
            openAppDetailsSettings();
        }
    }

    @ReactMethod
    public void openAppDetailsSettings() {
        try {
            Context context = reactContext.getApplicationContext();
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception ignored) {
        }
    }

    @ReactMethod
    public void openOverlaySettings() {
        try {
            Context context = reactContext.getApplicationContext();
            Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + context.getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception ignored) {
            openAppDetailsSettings();
        }
    }

    @ReactMethod
    public void setAutoReopenEnabled(boolean enabled) {
        Context context = reactContext.getApplicationContext();
        android.content.SharedPreferences.Editor editor = context
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_AUTO_REOPEN_ENABLED, enabled)
                .putBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, !enabled);
        editor.commit();

        if (!enabled) {
            cancelReopenAlarm(context, MAIN_REOPEN_REQ_CODE);
            cancelReopenAlarm(context, SERVICE_REOPEN_REQ_CODE);
            try {
                Activity activity = getCurrentActivity();
                if (activity instanceof MainActivity) {
                    activity.runOnUiThread(() -> {
                        try {
                            ((MainActivity) activity).cancelScheduledReopenFromJs();
                        } catch (Exception ignored) {
                        }
                    });
                }
            } catch (Exception ignored) {
            }
        }
    }

    /**
     * Mirrors long-press BACK on MainActivity: disable auto-reopen, cancel
     * reopen alarms and close the app. Used by the embedded CMS "Reopen OFF"
     * button so a remote-less user can fully exit the player.
     */
    public static void disableAutoReopenAndCloseApp() {
        ReactApplicationContext context = sharedReactContextRef.get();
        if (context == null) return;
        Context appContext = context.getApplicationContext();
        appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_AUTO_REOPEN_ENABLED, false)
                .putBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, true)
                .commit();
        cancelReopenAlarm(appContext, MAIN_REOPEN_REQ_CODE);
        cancelReopenAlarm(appContext, SERVICE_REOPEN_REQ_CODE);
        try {
            Activity activity = context.getCurrentActivity();
            if (activity != null) {
                activity.runOnUiThread(() -> {
                    try {
                        if (activity instanceof MainActivity) {
                            ((MainActivity) activity).cancelScheduledReopenFromJs();
                        }
                    } catch (Exception ignored) {
                    }
                    activity.finishAndRemoveTask();
                });
            }
        } catch (Exception ignored) {
        }
    }

    @ReactMethod
    public void openWifiSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            reactContext.getApplicationContext().startActivity(intent);
        } catch (Exception ignored) {
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                reactContext.getApplicationContext().startActivity(fallback);
            } catch (Exception ignoredAgain) {
            }
        }
    }

    @ReactMethod
    public void setAppMode(String mode) {
        String safeMode = String.valueOf(mode == null ? "" : mode).trim();
        if (!"tvMode".equals(safeMode) && !"cloudMode".equals(safeMode) && !"adminOnlyMode".equals(safeMode)) return;
        reactContext.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_APP_MODE, safeMode)
                .commit();
    }

    @ReactMethod
    public void clearAppMode(Promise promise) {
        try {
            boolean cleared = reactContext.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(KEY_APP_MODE)
                    .commit();
            if (cleared) {
                promise.resolve(true);
            } else {
                promise.reject("E_APP_MODE_CLEAR", "Could not clear the saved app mode.");
            }
        } catch (Exception ignored) {
            promise.reject("E_APP_MODE_CLEAR", "Could not clear the saved app mode.");
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String getAppMode() {
        return reactContext.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_APP_MODE, "");
    }

    @ReactMethod
    public void setVideoCacheMaxBytes(double bytes) {
        long value = (long) bytes;
        if (value < 64L * 1024 * 1024) value = 64L * 1024 * 1024;
        Context context = reactContext.getApplicationContext();
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putLong(KEY_VIDEO_CACHE_MAX_BYTES, value)
                .apply();
    }

    @ReactMethod
    public void clearVideoCache() {
        try {
            Context context = reactContext.getApplicationContext();
            NativeVideoPlayerView.clearVideoCache(context);
        } catch (Exception ignored) {
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String getQrCodeForCms() {
        try {
            Context context = reactContext.getApplicationContext();
            String ip = EmbeddedCmsRuntime.getIpAddress(context);
            if (ip == null || ip.isEmpty()) return "";
            String url = "http://" + ip + ":8080";
            return QrCodeHelper.buildQrDataUri(url);
        } catch (Exception ignored) {
            return "";
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String getTvIpAddress() {
        try {
            Context context = reactContext.getApplicationContext();
            String ip = EmbeddedCmsRuntime.getIpAddress(context);
            return ip != null ? ip : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    /**
     * Lets in-app UI (e.g. USB/Storage settings) fully exit the player for
     * remote-less users: disables kiosk auto-reopen, cancels reopen alarms
     * and finishes the task — identical to the embedded CMS "Reopen OFF"
     * button and long-press BACK.
     */
    @ReactMethod
    public void exitApp() {
        disableAutoReopenAndCloseApp();
    }

    @ReactMethod
    public void restartApp() {
        try {
            reactContext.runOnUiQueueThread(() -> {
                try {
                    Activity activity = getCurrentActivity();
                    Context appContext = reactContext.getApplicationContext();
                    Intent launchIntent = appContext.getPackageManager()
                            .getLaunchIntentForPackage(appContext.getPackageName());
                    if (launchIntent == null) return;

                    launchIntent.addFlags(
                            Intent.FLAG_ACTIVITY_NEW_TASK
                                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                                    | Intent.FLAG_ACTIVITY_CLEAR_TASK
                    );
                    appContext.startActivity(launchIntent);

                    if (activity != null) {
                        activity.finishAffinity();
                    }
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }

    @ReactMethod
    public void installApkUpdate(String apkUrl) {
        try {
            Context appContext = reactContext.getApplicationContext();
            String safeUrl = apkUrl == null ? "" : apkUrl.trim();
            if (safeUrl.isEmpty()) return;
            String fileName = "NVAPlayer-Signage-update.apk";
            File apkFile = new File(appContext.getCacheDir(), fileName);
            sendApkUpdateEvent("downloading", "Downloading APK update...", 0, 0, 0, "");

            new Thread(() -> {
                HttpURLConnection connection = null;
                InputStream inputStream = null;
                FileOutputStream outputStream = null;
                try {
                    URL url = new URL(safeUrl);
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setConnectTimeout(20000);
                    connection.setReadTimeout(120000);
                    connection.setUseCaches(false);
                    connection.connect();
                    int status = connection.getResponseCode();
                    if (status < 200 || status >= 300) {
                        sendApkUpdateEvent("error", "APK download failed", 0, 0, 0, "http-" + status);
                        return;
                    }
                    int contentLength = connection.getContentLength();

                    inputStream = new BufferedInputStream(connection.getInputStream());
                    outputStream = new FileOutputStream(apkFile, false);
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    long written = 0L;
                    while ((read = inputStream.read(buffer)) != -1) {
                        outputStream.write(buffer, 0, read);
                        written += read;
                        int percent = contentLength > 0
                                ? Math.max(0, Math.min(100, (int) Math.round((written * 100d) / contentLength)))
                                : 0;
                        sendApkUpdateEvent(
                                "downloading",
                                "Downloading APK update...",
                                percent,
                                written,
                                contentLength,
                                ""
                        );
                    }
                    outputStream.flush();
                    sendApkUpdateEvent("downloaded", "APK downloaded. Launching installer...", 100, written, contentLength, "");
                    final long finalWritten = written;
                    final int finalContentLength = contentLength;

                    reactContext.runOnUiQueueThread(() -> {
                        try {
                            Intent installIntent = new Intent(Intent.ACTION_VIEW);
                            android.net.Uri apkUri = FileProvider.getUriForFile(
                                    appContext,
                                    appContext.getPackageName() + ".fileprovider",
                                    apkFile
                            );
                            installIntent.setDataAndType(
                                    apkUri,
                                    "application/vnd.android.package-archive"
                            );
                            installIntent.addFlags(
                                    Intent.FLAG_ACTIVITY_NEW_TASK
                                            | Intent.FLAG_GRANT_READ_URI_PERMISSION
                            );
                            appContext.startActivity(installIntent);
                            sendApkUpdateEvent(
                                    "awaiting-confirmation",
                                    "Installer opened. Confirm update on TV if prompted.",
                                    100,
                                    finalWritten,
                                    finalContentLength,
                                    ""
                            );
                        } catch (Exception ignored) {
                            sendApkUpdateEvent("error", "Unable to open installer", 100, finalWritten, finalContentLength, "launch-failed");
                        }
                    });
                } catch (Exception ignored) {
                    sendApkUpdateEvent("error", "APK update failed", 0, 0, 0, String.valueOf(ignored.getMessage()));
                } finally {
                    try {
                        if (inputStream != null) inputStream.close();
                    } catch (Exception ignored) {
                    }
                    try {
                        if (outputStream != null) outputStream.close();
                    } catch (Exception ignored) {
                    }
                    try {
                        if (connection != null) connection.disconnect();
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        } catch (Exception ignored) {
        }
    }

    private void sendApkUpdateEvent(
            String status,
            String message,
            int percent,
            long receivedBytes,
            long totalBytes,
            String detail
    ) {
        try {
            WritableMap payload = Arguments.createMap();
            payload.putString("status", String.valueOf(status));
            payload.putString("message", String.valueOf(message));
            payload.putInt("percent", Math.max(0, Math.min(100, percent)));
            payload.putDouble("receivedBytes", (double) Math.max(0L, receivedBytes));
            payload.putDouble("totalBytes", (double) Math.max(0L, totalBytes));
            payload.putString("detail", detail == null ? "" : detail);
            reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit("apkUpdateProgress", payload);
            try {
                JSONObject patch = new JSONObject();
                JSONObject apk = new JSONObject();
                apk.put("status", String.valueOf(status));
                apk.put("message", String.valueOf(message));
                apk.put("percent", Math.max(0, Math.min(100, percent)));
                apk.put("detail", detail == null ? "" : detail);
                patch.put("apkUpdate", apk);
                EmbeddedCmsRuntime.mergeRuntimeInfo(reactContext.getApplicationContext(), patch);
            } catch (Exception ignoredToo) {
            }
        } catch (Exception ignored) {
        }
    }

    @ReactMethod
    public void clearEmbeddedCmsState(Promise promise) {
        try {
            Context context = reactContext.getApplicationContext();
            try {
                android.content.SharedPreferences embeddedPrefs =
                        context.getSharedPreferences(EmbeddedCmsRuntime.PREFS_NAME, Context.MODE_PRIVATE);
                String preservedDeviceName = embeddedPrefs.getString(EmbeddedCmsRuntime.KEY_DEVICE_NAME, "");
                String preservedHostname = embeddedPrefs.getString(EmbeddedCmsRuntime.KEY_HOSTNAME, "");
                int preservedPreferredPort = embeddedPrefs.getInt(EmbeddedCmsRuntime.KEY_PREFERRED_PORT, 0);
                String preservedEnterpriseState = embeddedPrefs.getString(EmbeddedCmsRuntime.KEY_ENTERPRISE_STATE, "");
                String preservedCmsPassword = embeddedPrefs.getString(EmbeddedCmsRuntime.KEY_CMS_PASSWORD, "");
                embeddedPrefs
                        .edit()
                        .clear()
                        .putString(EmbeddedCmsRuntime.KEY_DEVICE_NAME, preservedDeviceName)
                        .putString(EmbeddedCmsRuntime.KEY_HOSTNAME, preservedHostname)
                        .putInt(EmbeddedCmsRuntime.KEY_PREFERRED_PORT, preservedPreferredPort)
                        .putString(EmbeddedCmsRuntime.KEY_ENTERPRISE_STATE, preservedEnterpriseState)
                        .putString(EmbeddedCmsRuntime.KEY_CMS_PASSWORD, preservedCmsPassword)
                        .apply();
            } catch (Exception ignored) {
            }
            try {
                android.content.SharedPreferences kioskPrefs =
                        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                boolean preservedAutoReopen = kioskPrefs.getBoolean(KEY_AUTO_REOPEN_ENABLED, true);
                boolean preservedManualOff = kioskPrefs.getBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, false);
                long preservedVideoCacheMaxBytes = kioskPrefs.getLong(KEY_VIDEO_CACHE_MAX_BYTES, 0L);
                String preservedAppMode = kioskPrefs.getString(KEY_APP_MODE, "");
                boolean preservedLicenseActivated = kioskPrefs.getBoolean(KEY_LICENSE_ACTIVATED, false);
                kioskPrefs
                        .edit()
                        .clear()
                        .putBoolean(KEY_AUTO_REOPEN_ENABLED, preservedAutoReopen)
                        .putBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, preservedManualOff)
                        .putLong(KEY_VIDEO_CACHE_MAX_BYTES, preservedVideoCacheMaxBytes)
                        .putString(KEY_APP_MODE, preservedAppMode)
                        .putBoolean(KEY_LICENSE_ACTIVATED, preservedLicenseActivated)
                        .apply();
            } catch (Exception ignored) {
            }
            try {
                deleteRecursively(new File(context.getFilesDir(), "media"));
                deleteRecursively(new File(context.getFilesDir(), "usb-cache"));
                File mediaRoot = new File(context.getFilesDir(), "cms-media");
                deleteRecursively(mediaRoot);
            } catch (Exception ignored) {
            }
            try {
                File uploadedApk = new File(context.getFilesDir(), "NVAPlayer-Signage-update.apk");
                deleteRecursively(uploadedApk);
            } catch (Exception ignored) {
            }
            try {
                NativeVideoPlayerView.clearVideoCache(context);
            } catch (Exception ignored) {
            }
            try {
                File[] cacheChildren = context.getCacheDir().listFiles();
                if (cacheChildren != null) {
                    for (File child : cacheChildren) {
                        if (child != null) deleteRecursively(child);
                    }
                }
            } catch (Exception ignored) {
            }
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("clear_embedded_cms_failed", String.valueOf(e.getMessage()));
        }
    }

    /** Auto-reopen is enabled only after a valid license has been activated. */
    @ReactMethod
    public void setLicenseActivated(boolean activated) {
        Context context = reactContext.getApplicationContext();
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_LICENSE_ACTIVATED, activated)
                .putBoolean(KEY_AUTO_REOPEN_ENABLED, activated)
                .putBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, !activated)
                .commit();
        if (!activated) {
            cancelReopenAlarm(context, MAIN_REOPEN_REQ_CODE);
            cancelReopenAlarm(context, SERVICE_REOPEN_REQ_CODE);
        }
    }

    @ReactMethod
    public void executeDeviceCommand(String action, String payloadJson, Promise promise) {
        String safeAction = String.valueOf(action == null ? "" : action).trim();
        try {
            JSONObject payload = new JSONObject(payloadJson == null ? "{}" : payloadJson);
            switch (safeAction) {
                case "volume":
                    promise.resolve(applyVolume(payload));
                    return;
                case "volume-step":
                    promise.resolve(applyVolumeStep(payload));
                    return;
                case "mute":
                    promise.resolve(applyMute(payload));
                    return;
                case "brightness":
                    promise.resolve(applyBrightness(payload));
                    return;
                case "orientation":
                    promise.resolve(applyOrientation(payload));
                    return;
                case "kiosk-toggle":
                case "auto-start-on-boot":
                    promise.resolve(applyAutoReopen(payload));
                    return;
                case "restart-app":
                case "reboot":
                    restartApp();
                    promise.resolve(true);
                    return;
                default:
                    promise.resolve(false);
            }
        } catch (Exception e) {
            promise.reject("device_command_failed", String.valueOf(e.getMessage()));
        }
    }

    @ReactMethod
    public void pickMediaFilesForSection(double sectionValue, Promise promise) {
        try {
            if (pendingMediaPickerPromise != null) {
                promise.reject("picker_busy", "Another file picker request is already running.");
                return;
            }

            Activity activity = getCurrentActivity();
            if (activity == null) {
                promise.reject("no_activity", "TV activity is not available.");
                return;
            }

            int section = (int) Math.max(1, Math.min(3, Math.round(sectionValue)));
            pendingUploadSection = section;
            pendingMediaPickerPromise = promise;

            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            String[] mimeTypes = new String[]{
                    "video/*",
                    "image/*",
                    "text/plain",
                    "application/pdf",
                    "application/vnd.ms-powerpoint",
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            };
            intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes);
            activity.startActivityForResult(Intent.createChooser(intent, "Select media files"), PICK_MEDIA_REQ_CODE);
        } catch (Exception e) {
            pendingMediaPickerPromise = null;
            promise.reject("picker_launch_failed", String.valueOf(e.getMessage()));
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap getNetworkState() {
        WritableMap out = Arguments.createMap();
        out.putBoolean("connected", false);
        out.putBoolean("internet", false);
        out.putString("transport", "none");

        try {
            ConnectivityManager cm = (ConnectivityManager) reactContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return out;

            Network active = cm.getActiveNetwork();
            if (active == null) return out;

            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return out;

            boolean hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            boolean validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            boolean wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            boolean cellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
            boolean ethernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);

            out.putBoolean("connected", wifi || cellular || ethernet);
            out.putBoolean("internet", hasInternet && validated);
            if (wifi) out.putString("transport", "wifi");
            else if (ethernet) out.putString("transport", "ethernet");
            else if (cellular) out.putString("transport", "cellular");
            else out.putString("transport", "other");
        } catch (Exception ignored) {
        }

        return out;
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap tryRecoverInternet() {
        WritableMap out = Arguments.createMap();
        out.putBoolean("attempted", true);
        out.putBoolean("wifiEnabled", false);
        out.putBoolean("reassociateCalled", false);
        out.putBoolean("reconnectCalled", false);
        out.putString("note", "");

        try {
            WifiManager wifiManager = (WifiManager) reactContext.getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            if (wifiManager == null) {
                out.putString("note", "wifi-manager-unavailable");
                return out;
            }

            boolean enabled = wifiManager.isWifiEnabled();
            if (!enabled && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                enabled = wifiManager.setWifiEnabled(true);
            }
            out.putBoolean("wifiEnabled", enabled);

            try {
                wifiManager.reassociate();
                out.putBoolean("reassociateCalled", true);
            } catch (Exception ignored) {
            }

            try {
                wifiManager.reconnect();
                out.putBoolean("reconnectCalled", true);
            } catch (Exception ignored) {
            }

            if (!enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                out.putString("note", "android-q-plus-wifi-toggle-restricted");
            } else {
                out.putString("note", "wifi-recovery-triggered");
            }
        } catch (Exception e) {
            out.putString("note", "recovery-error:" + String.valueOf(e.getMessage()));
        }

        return out;
    }

    private static void cancelReopenAlarm(Context context, int requestCode) {
        try {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;

            // Cancel activity-based reopen (current behavior)
            Intent activityIntent = new Intent(context, MainActivity.class);
            activityIntent.setAction(Intent.ACTION_MAIN);
            activityIntent.addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER);
            activityIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            activityIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent activityPending = PendingIntent.getActivity(
                    context,
                    requestCode,
                    activityIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.cancel(activityPending);

            // Best-effort cleanup for older broadcast-based reopen.
            Intent reopenIntent = new Intent(context, ReopenReceiver.class);
            PendingIntent broadcastPending = PendingIntent.getBroadcast(
                    context,
                    requestCode,
                    reopenIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            alarmManager.cancel(broadcastPending);
        } catch (Exception ignored) {
            // Best-effort cleanup. Preference remains source of truth.
        }
    }

    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
        if (requestCode != PICK_MEDIA_REQ_CODE) return;

        Promise promise = pendingMediaPickerPromise;
        pendingMediaPickerPromise = null;

        if (promise == null) return;
        if (resultCode != Activity.RESULT_OK || data == null) {
            promise.reject("picker_cancelled", "File selection cancelled.");
            return;
        }

        try {
            List<SelectedUploadFile> pickedFiles = new ArrayList<>();
            ClipData clipData = data.getClipData();
            if (clipData != null && clipData.getItemCount() > 0) {
                for (int i = 0; i < clipData.getItemCount(); i += 1) {
                    SelectedUploadFile item = createSelectedUploadFile(clipData.getItemAt(i).getUri());
                    if (item != null) pickedFiles.add(item);
                }
            } else {
                SelectedUploadFile item = createSelectedUploadFile(data.getData());
                if (item != null) pickedFiles.add(item);
            }

            if (pickedFiles.isEmpty()) {
                promise.reject("no_valid_files", "No supported files were selected.");
                return;
            }
            stagedMediaBySection.put(pendingUploadSection, pickedFiles);

            WritableMap out = Arguments.createMap();
            out.putBoolean("success", true);
            out.putInt("section", pendingUploadSection);
            out.putInt("count", pickedFiles.size());
            promise.resolve(out);
        } catch (Exception e) {
            promise.reject("picker_failed", String.valueOf(e.getMessage()));
        }
    }

    @ReactMethod
    public void uploadPickedMediaFiles(double sectionValue, String targetOriginsJson, Promise promise) {
        int section = (int) Math.max(1, Math.min(3, Math.round(sectionValue)));
        List<SelectedUploadFile> staged = stagedMediaBySection.get(section);
        if (staged == null || staged.isEmpty()) {
            promise.reject("no_files_picked", "Pick files first using the section button.");
            return;
        }

        List<String> targetOrigins = parseTargetOrigins(targetOriginsJson);
        if (targetOrigins.isEmpty()) {
            targetOrigins.add(EmbeddedCmsRuntime.getLocalUrl());
        }

        final List<SelectedUploadFile> uploadFiles = new ArrayList<>(staged);
        final List<String> uploadTargets = new ArrayList<>(targetOrigins);

        new Thread(() -> {
            ExecutorService executor = Executors.newFixedThreadPool(Math.max(1, Math.min(2, uploadTargets.size())));
            try {
                final List<PreparedUploadFile> preparedFiles = prepareUploadFiles(uploadFiles);
                List<Future<?>> futures = new ArrayList<>();
                for (String origin : uploadTargets) {
                    futures.add(executor.submit(() -> {
                        if (isLocalCmsOrigin(origin)) {
                            importFilesToLocalSection(section, preparedFiles);
                        } else {
                            uploadFilesToOrigin(origin, section, preparedFiles);
                        }
                        return null;
                    }));
                }
                for (Future<?> future : futures) {
                    future.get();
                }

                try {
                    NativeVideoPlayerView.clearVideoCache(reactContext.getApplicationContext());
                } catch (Exception ignored) {
                }

                JSONObject payload = new JSONObject();
                payload.put("section", section);
                payload.put("count", preparedFiles.size());
                EmbeddedCmsRuntime.emitEvent("media-updated", payload);

                stagedMediaBySection.remove(section);

                WritableMap out = Arguments.createMap();
                out.putBoolean("success", true);
                out.putInt("section", section);
                out.putInt("count", preparedFiles.size());
                out.putInt("targets", uploadTargets.size());
                promise.resolve(out);
            } catch (Exception e) {
                promise.reject("upload_failed", String.valueOf(e.getMessage()));
            } finally {
                executor.shutdownNow();
                cleanupPreparedFiles();
            }
        }).start();
    }

    @Override
    public void onNewIntent(Intent intent) {
        // no-op
    }

    private SelectedUploadFile createSelectedUploadFile(Uri uri) {
        if (uri == null) return null;
        try {
            String safeName = sanitizeFileName(resolveDisplayName(uri));
            if (!isAllowedMedia(safeName)) return null;
            return new SelectedUploadFile(uri, safeName);
        } catch (Exception ignored) {
            return null;
        }
    }

    private List<String> parseTargetOrigins(String rawJson) {
        List<String> targets = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(rawJson == null ? "[]" : rawJson);
            for (int i = 0; i < array.length(); i += 1) {
                String value = String.valueOf(array.optString(i, "")).trim();
                if (value.isEmpty()) continue;
                targets.add(value.replaceAll("/+$", ""));
            }
        } catch (Exception ignored) {
        }
        return targets;
    }

    private final List<PreparedUploadFile> activePreparedFiles = new ArrayList<>();

    private synchronized void registerPreparedFile(PreparedUploadFile file) {
        activePreparedFiles.add(file);
    }

    private synchronized void cleanupPreparedFiles() {
        for (PreparedUploadFile file : activePreparedFiles) {
            try {
                if (file != null && file.tempFile != null && file.tempFile.exists()) {
                    file.tempFile.delete();
                }
            } catch (Exception ignored) {
            }
        }
        activePreparedFiles.clear();
    }

    private List<PreparedUploadFile> prepareUploadFiles(List<SelectedUploadFile> files) throws Exception {
        List<PreparedUploadFile> prepared = new ArrayList<>();
        for (SelectedUploadFile file : files) {
            prepared.add(copySelectedFileToCache(file));
        }
        return prepared;
    }

    private PreparedUploadFile copySelectedFileToCache(SelectedUploadFile file) throws Exception {
        File cacheDir = new File(reactContext.getCacheDir(), "prepared-tv-uploads");
        if (!cacheDir.exists()) cacheDir.mkdirs();
        File tempFile = new File(cacheDir, System.currentTimeMillis() + "_" + file.fileName);
        InputStream input = null;
        FileOutputStream output = null;
        try {
            input = reactContext.getContentResolver().openInputStream(file.uri);
            if (input == null) {
                throw new Exception("Unable to open selected file: " + file.fileName);
            }
            output = new FileOutputStream(tempFile, false);
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            output.flush();
        } finally {
            try {
                if (input != null) input.close();
            } catch (Exception ignored) {
            }
            try {
                if (output != null) output.close();
            } catch (Exception ignored) {
            }
        }
        PreparedUploadFile prepared = new PreparedUploadFile(tempFile, file.fileName, tempFile.length(), resolveMimeType(file.fileName));
        registerPreparedFile(prepared);
        return prepared;
    }

    private boolean isLocalCmsOrigin(String origin) {
        String safeOrigin = String.valueOf(origin == null ? "" : origin).trim().replaceAll("/+$", "");
        if (safeOrigin.isEmpty()) return true;
        String localUrl = String.valueOf(EmbeddedCmsRuntime.getLocalUrl()).trim().replaceAll("/+$", "");
        if (safeOrigin.equalsIgnoreCase(localUrl)) return true;
        try {
            URI uri = URI.create(safeOrigin);
            String host = String.valueOf(uri.getHost() == null ? "" : uri.getHost()).trim().toLowerCase(Locale.US);
            return "127.0.0.1".equals(host) || "localhost".equals(host);
        } catch (Exception ignored) {
            return false;
        }
    }

    private File getEmbeddedCmsMediaRoot() {
        File root = new File(reactContext.getApplicationContext().getFilesDir(), "cms-media");
        if (!root.exists()) root.mkdirs();
        return root;
    }

    private File getEmbeddedCmsSectionDir(int section) {
        return new File(getEmbeddedCmsMediaRoot(), "section" + Math.max(1, Math.min(3, section)));
    }

    private File getEmbeddedCmsSectionVersionsDir(int section) {
        File sectionBase = getEmbeddedCmsSectionDir(section);
        return new File(sectionBase.getAbsolutePath() + "__versions");
    }

    private File getEmbeddedCmsSectionActiveFile(int section) {
        File sectionBase = getEmbeddedCmsSectionDir(section);
        return new File(sectionBase.getAbsolutePath() + "__active.txt");
    }

    private String buildLocalSectionVersionName() {
        return System.currentTimeMillis() + "_" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 6);
    }

    private void cleanupOldLocalSectionVersions(File versionsDir, String keepVersion) {
        if (versionsDir == null || !versionsDir.exists() || !versionsDir.isDirectory()) return;
        File[] dirs = versionsDir.listFiles(File::isDirectory);
        if (dirs == null || dirs.length <= 2) return;
        java.util.Arrays.sort(dirs, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        int kept = 0;
        for (File dir : dirs) {
            if (dir == null) continue;
            if (dir.getName().equals(keepVersion)) {
                kept += 1;
                continue;
            }
            if (kept < 2) {
                kept += 1;
                continue;
            }
            deleteRecursively(dir);
        }
    }

    private void activateLocalIncomingSection(File incomingDir, int section) throws Exception {
        File versionsDir = getEmbeddedCmsSectionVersionsDir(section);
        File activeFile = getEmbeddedCmsSectionActiveFile(section);
        if (!versionsDir.exists() && !versionsDir.mkdirs()) {
            throw new IOException("Unable to prepare section versions directory.");
        }
        String versionName = buildLocalSectionVersionName();
        File versionDir = new File(versionsDir, versionName);
        if (!incomingDir.renameTo(versionDir)) {
            copyDirectory(incomingDir, versionDir);
            deleteRecursively(incomingDir);
        }
        org.json.JSONArray files = new org.json.JSONArray();
        File[] versionFiles = versionDir.listFiles();
        if (versionFiles != null) {
            java.util.Arrays.sort(versionFiles, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
            for (File file : versionFiles) {
                if (file != null && file.isFile() && isAllowedMedia(file.getName())) {
                    files.put(file.getName());
                }
            }
        }
        JSONObject activeState = new JSONObject();
        activeState.put("activeVersion", versionName);
        activeState.put("files", files);
        activeState.put("updatedAt", System.currentTimeMillis());
        FileOutputStream output = null;
        try {
            output = new FileOutputStream(activeFile, false);
            output.write(activeState.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            output.flush();
        } finally {
            try {
                if (output != null) output.close();
            } catch (Exception ignored) {
            }
        }
        cleanupOldLocalSectionVersions(versionsDir, versionName);
    }

    private void copyFile(File from, File to) throws IOException {
        InputStream input = null;
        FileOutputStream output = null;
        try {
            input = new FileInputStream(from);
            output = new FileOutputStream(to, false);
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            output.flush();
        } finally {
            try {
                if (input != null) input.close();
            } catch (Exception ignored) {
            }
            try {
                if (output != null) output.close();
            } catch (Exception ignored) {
            }
        }
    }

    private void copyDirectory(File from, File to) throws IOException {
        if (from == null || !from.exists()) return;
        if (from.isDirectory()) {
            if (!to.exists() && !to.mkdirs()) {
                throw new IOException("Unable to create directory: " + to.getAbsolutePath());
            }
            File[] children = from.listFiles();
            if (children != null) {
                for (File child : children) {
                    copyDirectory(child, new File(to, child.getName()));
                }
            }
            return;
        }
        File parent = to.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Unable to create directory: " + parent.getAbsolutePath());
        }
        copyFile(from, to);
    }

    private void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        try {
            if (!file.delete() && file.exists()) {
                file.deleteOnExit();
            }
        } catch (Exception ignored) {
        }
    }

    private void restoreBackupDirectory(File backupDir, File targetDir) throws IOException {
        if (backupDir == null || !backupDir.exists()) return;
        deleteRecursively(targetDir);
        if (!backupDir.renameTo(targetDir)) {
            copyDirectory(backupDir, targetDir);
            deleteRecursively(backupDir);
        }
    }

    private void replaceSectionDirSafely(File stagedDir, File targetDir) throws IOException {
        File parent = targetDir.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Unable to prepare media directory.");
        }
        File backupDir = new File(parent, targetDir.getName() + "__backup");
        deleteRecursively(backupDir);
        boolean hadPrevious = targetDir.exists();

        try {
            if (hadPrevious && !targetDir.renameTo(backupDir)) {
                copyDirectory(targetDir, backupDir);
                deleteRecursively(targetDir);
            }
            if (!stagedDir.renameTo(targetDir)) {
                if (!targetDir.exists() && !targetDir.mkdirs()) {
                    throw new IOException("Unable to activate uploaded media.");
                }
                copyDirectory(stagedDir, targetDir);
                deleteRecursively(stagedDir);
            }
            deleteRecursively(backupDir);
        } catch (IOException error) {
            deleteRecursively(targetDir);
            if (hadPrevious) restoreBackupDirectory(backupDir, targetDir);
            else deleteRecursively(backupDir);
            throw error;
        } catch (RuntimeException error) {
            deleteRecursively(targetDir);
            if (hadPrevious) {
                try {
                    restoreBackupDirectory(backupDir, targetDir);
                } catch (IOException ignored) {
                }
            } else {
                deleteRecursively(backupDir);
            }
            throw error;
        }
    }

    private void importFilesToLocalSection(int section, List<PreparedUploadFile> files) throws Exception {
        synchronized (localUploadLock) {
            File incomingDir = new File(getEmbeddedCmsMediaRoot(), "incoming-" + section + "-" + System.currentTimeMillis());
            if (!incomingDir.exists() && !incomingDir.mkdirs()) {
                throw new IOException("Unable to prepare incoming media directory.");
            }
            try {
                for (PreparedUploadFile file : files) {
                    String safeName = sanitizeFileName(file.fileName);
                    if (!isAllowedMedia(safeName)) continue;
                    copyFile(file.tempFile, new File(incomingDir, safeName));
                }
                File[] stagedFiles = incomingDir.listFiles();
                if (stagedFiles == null || stagedFiles.length == 0) {
                    throw new IOException("No valid files selected for local import.");
                }
                activateLocalIncomingSection(incomingDir, section);
            } catch (Exception error) {
                deleteRecursively(incomingDir);
                throw error;
            }
        }
    }

    private void uploadFilesToOrigin(String origin, int section, List<PreparedUploadFile> files) throws Exception {
        String safeOrigin = String.valueOf(origin == null ? "" : origin).trim().replaceAll("/+$", "");
        if (safeOrigin.isEmpty()) {
            throw new Exception("Upload target is empty.");
        }
        Exception lastError = null;
        for (int attempt = 0; attempt < 3; attempt += 1) {
            String boundary = "----SignageTvBoundary" + System.currentTimeMillis() + "_" + attempt;
            HttpURLConnection connection = null;
            OutputStream rawOutput = null;
            BufferedOutputStream output = null;
            InputStream inputStream = null;
            try {
                URL url = new URL(safeOrigin + "/upload?section=" + section);
                connection = (HttpURLConnection) url.openConnection();
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(15 * 60 * 1000);
                connection.setUseCaches(false);
                connection.setDoOutput(true);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                long contentLength = computeMultipartLength(boundary, files);
                if (contentLength > 0 && contentLength < Integer.MAX_VALUE) {
                    connection.setFixedLengthStreamingMode((int) contentLength);
                } else if (contentLength > 0) {
                    connection.setFixedLengthStreamingMode(contentLength);
                } else {
                    connection.setChunkedStreamingMode(256 * 1024);
                }

                rawOutput = connection.getOutputStream();
                output = new BufferedOutputStream(rawOutput);

                boolean containsPpt = false;
                for (PreparedUploadFile file : files) {
                    if (isPptFile(file.fileName)) {
                        containsPpt = true;
                        break;
                    }
                }
                if (containsPpt) {
                    writeTextPart(output, boundary, "containsPpt", "1");
                }

                for (PreparedUploadFile file : files) {
                    writePreparedFilePart(output, boundary, file);
                }
                writeClosingBoundary(output, boundary);
                output.flush();

                int status = connection.getResponseCode();
                inputStream = status >= 200 && status < 300
                        ? connection.getInputStream()
                        : connection.getErrorStream();
                String responseText = readStreamText(inputStream);
                if (status < 200 || status >= 300) {
                    throw new Exception("Upload failed for " + safeOrigin + " (HTTP " + status + "): " + responseText);
                }
                return;
            } catch (Exception error) {
                lastError = error;
                if (attempt < 2) {
                    try {
                        Thread.sleep(1400L * (attempt + 1));
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                }
            } finally {
                try {
                    if (inputStream != null) inputStream.close();
                } catch (Exception ignored) {
                }
                try {
                    if (output != null) output.close();
                } catch (Exception ignored) {
                }
                try {
                    if (rawOutput != null) rawOutput.close();
                } catch (Exception ignored) {
                }
                try {
                    if (connection != null) connection.disconnect();
                } catch (Exception ignored) {
                }
            }
        }
        throw lastError != null ? lastError : new Exception("Upload failed.");
    }

    private void writeTextPart(OutputStream output, String boundary, String name, String value) throws Exception {
        output.write(("--" + boundary + "\r\n").getBytes("UTF-8"));
        output.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes("UTF-8"));
        output.write(String.valueOf(value == null ? "" : value).getBytes("UTF-8"));
        output.write("\r\n".getBytes("UTF-8"));
    }

    private long computeMultipartLength(String boundary, List<PreparedUploadFile> files) {
        long total = 0L;
        boolean containsPpt = false;
        for (PreparedUploadFile file : files) {
            if (isPptFile(file.fileName)) {
                containsPpt = true;
                break;
            }
        }
        if (containsPpt) {
            total += estimateUtf8Length("--" + boundary + "\r\n");
            total += estimateUtf8Length("Content-Disposition: form-data; name=\"containsPpt\"\r\n\r\n");
            total += estimateUtf8Length("1");
            total += estimateUtf8Length("\r\n");
        }
        for (PreparedUploadFile file : files) {
            total += estimateUtf8Length("--" + boundary + "\r\n");
            total += estimateUtf8Length("Content-Disposition: form-data; name=\"files\"; filename=\"" + file.fileName + "\"\r\n");
            total += estimateUtf8Length("Content-Type: " + file.mimeType + "\r\n\r\n");
            total += Math.max(0L, file.size);
            total += estimateUtf8Length("\r\n");
        }
        total += estimateUtf8Length("--" + boundary + "--\r\n");
        return total;
    }

    private long estimateUtf8Length(String value) {
        try {
            return value.getBytes("UTF-8").length;
        } catch (Exception ignored) {
            return value.length();
        }
    }

    private void writePreparedFilePart(OutputStream output, String boundary, PreparedUploadFile file) throws Exception {
        output.write(("--" + boundary + "\r\n").getBytes("UTF-8"));
        output.write(("Content-Disposition: form-data; name=\"files\"; filename=\"" + file.fileName + "\"\r\n").getBytes("UTF-8"));
        output.write(("Content-Type: " + file.mimeType + "\r\n\r\n").getBytes("UTF-8"));

        InputStream input = null;
        try {
            input = new FileInputStream(file.tempFile);
            if (input == null) {
                throw new Exception("Unable to read selected file: " + file.fileName);
            }
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
        } finally {
            try {
                if (input != null) input.close();
            } catch (Exception ignored) {
            }
        }

        output.write("\r\n".getBytes("UTF-8"));
    }

    private void writeClosingBoundary(OutputStream output, String boundary) throws Exception {
        output.write(("--" + boundary + "--\r\n").getBytes("UTF-8"));
    }

    private String resolveMimeType(String fileName) {
        String lower = String.valueOf(fileName == null ? "" : fileName).toLowerCase(Locale.US);
        if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
        if (lower.endsWith(".mov")) return "video/quicktime";
        if (lower.endsWith(".mkv")) return "video/x-matroska";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".txt")) return "text/plain";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
        if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
        if (lower.endsWith(".pptm")) return "application/vnd.ms-powerpoint.presentation.macroEnabled.12";
        if (lower.endsWith(".pps")) return "application/vnd.ms-powerpoint";
        if (lower.endsWith(".ppsx")) return "application/vnd.openxmlformats-officedocument.presentationml.slideshow";
        if (lower.endsWith(".potx")) return "application/vnd.openxmlformats-officedocument.presentationml.template";
        return "application/octet-stream";
    }

    private boolean isPptFile(String fileName) {
        String lower = String.valueOf(fileName == null ? "" : fileName).toLowerCase(Locale.US);
        return lower.endsWith(".ppt") || lower.endsWith(".pptx") || lower.endsWith(".pptm")
                || lower.endsWith(".pps") || lower.endsWith(".ppsx") || lower.endsWith(".potx");
    }

    private String readStreamText(InputStream inputStream) {
        if (inputStream == null) return "";
        try {
            byte[] buffer = new byte[8 * 1024];
            StringBuilder builder = new StringBuilder();
            int read;
            while ((read = inputStream.read(buffer)) != -1) {
                builder.append(new String(buffer, 0, read, "UTF-8"));
            }
            return builder.toString().trim();
        } catch (Exception ignored) {
            return "";
        }
    }

    private static class SelectedUploadFile {
        final Uri uri;
        final String fileName;

        SelectedUploadFile(Uri uri, String fileName) {
            this.uri = uri;
            this.fileName = fileName;
        }
    }

    private static class PreparedUploadFile {
        final File tempFile;
        final String fileName;
        final long size;
        final String mimeType;

        PreparedUploadFile(File tempFile, String fileName, long size, String mimeType) {
            this.tempFile = tempFile;
            this.fileName = fileName;
            this.size = size;
            this.mimeType = mimeType;
        }
    }

    private String resolveDisplayName(Uri uri) {
        try {
            String last = String.valueOf(uri.getLastPathSegment() == null ? "" : uri.getLastPathSegment()).trim();
            if (!last.isEmpty()) {
                int slash = last.lastIndexOf('/');
                if (slash >= 0 && slash < last.length() - 1) {
                    last = last.substring(slash + 1);
                }
                return last;
            }
        } catch (Exception ignored) {
        }
        return "media-" + System.currentTimeMillis();
    }

    private String sanitizeFileName(String raw) {
        String safe = String.valueOf(raw == null ? "media" : raw).replaceAll("[^a-zA-Z0-9._-]", "_");
        return safe.isEmpty() ? "media" : safe;
    }

    private boolean isAllowedMedia(String name) {
        String lower = String.valueOf(name == null ? "" : name).toLowerCase(Locale.US);
        return lower.endsWith(".mp4") || lower.endsWith(".m4v") || lower.endsWith(".mov") || lower.endsWith(".mkv")
                || lower.endsWith(".webm") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                || lower.endsWith(".png") || lower.endsWith(".txt") || lower.endsWith(".pdf")
                || lower.endsWith(".ppt") || lower.endsWith(".pptx") || lower.endsWith(".pptm")
                || lower.endsWith(".pps") || lower.endsWith(".ppsx") || lower.endsWith(".potx");
    }

    private boolean applyVolume(JSONObject payload) {
        try {
            AudioManager audioManager = (AudioManager) reactContext.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return false;
            int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            int percent = Math.max(0, Math.min(100, payload.optInt("volume", payload.optInt("value", 0))));
            int target = Math.max(0, Math.min(max, Math.round((percent / 100f) * max)));
            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean applyMute(JSONObject payload) {
        try {
            AudioManager audioManager = (AudioManager) reactContext.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return false;
            boolean enabled = payload.optBoolean("enabled", payload.optBoolean("value", false));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                audioManager.adjustStreamVolume(
                        AudioManager.STREAM_MUSIC,
                        enabled ? AudioManager.ADJUST_MUTE : AudioManager.ADJUST_UNMUTE,
                        0
                );
            } else {
                audioManager.setStreamMute(AudioManager.STREAM_MUSIC, enabled);
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean applyVolumeStep(JSONObject payload) {
        try {
            AudioManager audioManager = (AudioManager) reactContext.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return false;
            int delta = payload.optInt("delta", payload.optInt("step", 0));
            if (delta == 0) return false;
            audioManager.adjustStreamVolume(
                    AudioManager.STREAM_MUSIC,
                    delta > 0 ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER,
                    0
            );
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean applyBrightness(JSONObject payload) {
        try {
            Activity activity = getCurrentActivity();
            if (activity == null) return false;
            int percent = Math.max(1, Math.min(100, payload.optInt("brightness", payload.optInt("value", 50))));
            final float value = Math.max(0.02f, Math.min(1f, percent / 100f));
            activity.runOnUiThread(() -> {
                WindowManager.LayoutParams params = activity.getWindow().getAttributes();
                params.screenBrightness = value;
                activity.getWindow().setAttributes(params);
            });
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean applyOrientation(JSONObject payload) {
        try {
            Activity activity = getCurrentActivity();
            if (activity == null) return false;
            String orientation = String.valueOf(payload.optString("orientation", payload.optString("value", "horizontal")));
            int requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
            if ("vertical".equalsIgnoreCase(orientation)) {
                requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
            } else if ("reverse-vertical".equalsIgnoreCase(orientation)) {
                requested = ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT;
            } else if ("reverse-horizontal".equalsIgnoreCase(orientation)) {
                requested = ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE;
            }
            final int finalRequested = requested;
            activity.runOnUiThread(() -> activity.setRequestedOrientation(finalRequested));
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean applyAutoReopen(JSONObject payload) {
        boolean enabled = payload.optBoolean("enabled", payload.optBoolean("value", true));
        setAutoReopenEnabled(enabled);
        return true;
    }

    private static android.media.MediaPlayer sirenPlayer = null;
    private static android.media.ToneGenerator toneGenerator = null;
    private static java.util.Timer sirenTimer = null;

    @ReactMethod
    public void playSirenAlarm() {
        try {
            if (sirenPlayer != null && sirenPlayer.isPlaying()) {
                return;
            }
            Context context = reactContext.getApplicationContext();
            sirenPlayer = new android.media.MediaPlayer();
            int resourceId = context.getResources().getIdentifier("siren", "raw", context.getPackageName());
            if (resourceId != 0) {
                android.content.res.AssetFileDescriptor afd = context.getResources().openRawResourceFd(resourceId);
                sirenPlayer.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
                afd.close();
                sirenPlayer.setAudioStreamType(android.media.AudioManager.STREAM_ALARM);
                sirenPlayer.setLooping(true);
                sirenPlayer.prepare();
                sirenPlayer.start();
            } else {
                // Fallback: use ToneGenerator for siren effect
                if (toneGenerator != null) {
                    toneGenerator.release();
                }
                android.media.AudioManager audioManager = (android.media.AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                toneGenerator = new android.media.ToneGenerator(android.media.AudioManager.STREAM_ALARM, 100);
                
                // Create alternating high-low tone pattern
                sirenTimer = new java.util.Timer();
                sirenTimer.scheduleAtFixedRate(new java.util.TimerTask() {
                    private boolean high = true;
                    @Override
                    public void run() {
                        if (toneGenerator != null) {
                            toneGenerator.stopTone();
                            if (high) {
                                toneGenerator.startTone(android.media.ToneGenerator.TONE_CDMA_HIGH_L, 500);
                            } else {
                                toneGenerator.startTone(android.media.ToneGenerator.TONE_CDMA_LOW_L, 500);
                            }
                            high = !high;
                        }
                    }
                }, 0, 500);
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    @ReactMethod
    public void stopSirenAlarm() {
        try {
            if (sirenPlayer != null) {
                sirenPlayer.release();
                sirenPlayer = null;
            }
            if (sirenTimer != null) {
                sirenTimer.cancel();
                sirenTimer = null;
            }
            if (toneGenerator != null) {
                toneGenerator.release();
                toneGenerator = null;
            }
        } catch (Exception ignored) {
        }
    }
}
