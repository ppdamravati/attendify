package com.attendify.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "AttendifyOta")
public class AttendifyOtaPlugin extends Plugin {

    private static final String PINNED_OTA_PUBLIC_KEY_SPKI_B64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAER+rW+b2rDPYBAETAeFR8FQVJYdXLfV512dLHG21Q0yVo/K/kdtkfPxYk5fElTRayyj6VAhZ3EnkLuSUPy7/8NA==";

    private static final String OTA_DIR_NAME = "attendify_ota";
    private static final String STATE_FILE_NAME = "ota_state.json";
    private static final String PREFS_DEVICE_ID = "attendify_ota_prefs";
    private static final String KEY_DEVICE_ID = "ota_device_id";
    private static final int MAX_BUNDLE_BYTES = 50 * 1024 * 1024;
    private static final int MAX_REDIRECTS = 5;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private static File getOtaRootDir(Context ctx) {
        File dir = new File(ctx.getFilesDir(), OTA_DIR_NAME);
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private static JSONObject readState(Context ctx) {
        File file = new File(getOtaRootDir(ctx), STATE_FILE_NAME);
        if (!file.exists()) {
            return new JSONObject();
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[(int) Math.min(file.length(), 262144)];
            int read = fis.read(buf);
            if (read <= 0) return new JSONObject();
            return new JSONObject(new String(buf, 0, read, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static synchronized void writeState(Context ctx, JSONObject state) {
        File root = getOtaRootDir(ctx);
        File tmp = new File(root, STATE_FILE_NAME + ".tmp");
        File target = new File(root, STATE_FILE_NAME);
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(state.toString().getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Exception ignored) {
            return;
        }
        if (target.exists()) {
            target.delete();
        }
        tmp.renameTo(target);
    }

    private static String getOrCreateDeviceId(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS_DEVICE_ID, Context.MODE_PRIVATE);
        String id = sp.getString(KEY_DEVICE_ID, null);
        if (id == null || id.isEmpty()) {
            id = "and_" + UUID.randomUUID().toString();
            sp.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    private static long getAppVersionCode(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return pi.getLongVersionCode();
            }
            return pi.versionCode;
        } catch (Exception e) {
            return 1;
        }
    }

    private static String getAppVersionName(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "1.0.0";
        } catch (Exception e) {
            return "1.0.0";
        }
    }

    private static void setCapacitorServerPath(Context ctx, String path) {
        SharedPreferences prefs = ctx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
        prefs.edit().putString(WebView.CAP_SERVER_PATH, path != null ? path : "").apply();
    }

    private static boolean hasValidBundleAt(String path) {
        if (path == null || path.isEmpty()) return false;
        File dir = new File(path);
        File indexHtml = new File(dir, "index.html");
        File manifest = new File(dir, "ota-manifest.json");
        return dir.isDirectory() && indexHtml.isFile() && indexHtml.length() > 100 && manifest.isFile();
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        target.delete();
    }

    private static void cleanupUnusedBundles(Context ctx, JSONObject state) {
        File stagingDir = new File(getOtaRootDir(ctx), "staging");
        if (stagingDir.isDirectory()) {
            File[] tempFiles = stagingDir.listFiles();
            if (tempFiles != null) {
                for (File f : tempFiles) {
                    deleteRecursive(f);
                }
            }
        }
        File bundlesDir = new File(getOtaRootDir(ctx), "bundles");
        if (!bundlesDir.isDirectory()) return;
        String activePath = state.optString("activePath", "");
        String pendingPath = state.optString("pendingPath", "");
        String lkgPath = state.optString("lastKnownGoodPath", "");
        File[] items = bundlesDir.listFiles();
        if (items == null) return;
        for (File item : items) {
            String p = item.getAbsolutePath();
            if (!p.equals(activePath) && !p.equals(pendingPath) && !p.equals(lkgPath)) {
                deleteRecursive(item);
            }
        }
    }

    /**
     * Executed synchronously in MainActivity.onCreate() BEFORE super.onCreate() so Capacitor's
     * Bridge picks up the verified CAP_SERVER_PATH on startup and rolls back unconfirmed crashes.
     */
    public static synchronized void prepareBootBundle(Context ctx) {
        JSONObject state = readState(ctx);
        long currentBinaryCode = getAppVersionCode(ctx);
        long lastBinaryCode = state.optLong("lastBinaryVersionCode", 0);

        if (lastBinaryCode != 0 && lastBinaryCode != currentBinaryCode) {
            // Native APK was updated: discard older OTA bundles cleanly and boot APK bundled assets.
            deleteRecursive(new File(getOtaRootDir(ctx), "bundles"));
            deleteRecursive(new File(getOtaRootDir(ctx), "staging"));
            JSONObject fresh = new JSONObject();
            try {
                fresh.put("lastBinaryVersionCode", currentBinaryCode);
                fresh.put("activeCode", 0);
                fresh.put("activeVersion", "bundled");
                fresh.put("activePath", "");
                fresh.put("bootConfirmed", true);
            } catch (Exception ignored) {
            }
            writeState(ctx, fresh);
            setCapacitorServerPath(ctx, "");
            return;
        }

        try {
            state.put("lastBinaryVersionCode", currentBinaryCode);

            // 1. Check whether previous OTA boot failed before JS health confirmation.
            int bootAttemptCode = state.optInt("bootAttemptCode", 0);
            boolean bootConfirmed = state.optBoolean("bootConfirmed", true);
            if (bootAttemptCode > 0 && !bootConfirmed) {
                JSONArray blacklist = state.optJSONArray("blacklistedCodes");
                if (blacklist == null) blacklist = new JSONArray();
                blacklist.put(bootAttemptCode);
                state.put("blacklistedCodes", blacklist);

                String failedVersion = state.optString("activeVersion", "unknown");
                String lkgPath = state.optString("lastKnownGoodPath", "");
                int lkgCode = state.optInt("lastKnownGoodCode", 0);
                String lkgVersion = state.optString("lastKnownGoodVersion", "bundled");

                if (!hasValidBundleAt(lkgPath)) {
                    lkgPath = "";
                    lkgCode = 0;
                    lkgVersion = "bundled";
                }

                JSONObject rollbackEvent = new JSONObject();
                rollbackEvent.put("fromCode", bootAttemptCode);
                rollbackEvent.put("fromVersion", failedVersion);
                rollbackEvent.put("toCode", lkgCode);
                rollbackEvent.put("toVersion", lkgVersion);
                rollbackEvent.put("reason", "Unconfirmed boot health timeout or crash on launch");
                state.put("pendingRollbackReport", rollbackEvent);

                state.put("activePath", lkgPath);
                state.put("activeCode", lkgCode);
                state.put("activeVersion", lkgVersion);
                state.put("pendingPath", "");
                state.put("pendingCode", 0);
                state.put("pendingVersion", "");
                state.put("bootAttemptCode", 0);
                state.put("bootConfirmed", true);

                writeState(ctx, state);
                setCapacitorServerPath(ctx, lkgPath);
                cleanupUnusedBundles(ctx, state);
                return;
            }

            // 2. Promote verified pending OTA update atomically on this clean launch.
            int pendingCode = state.optInt("pendingCode", 0);
            String pendingPath = state.optString("pendingPath", "");
            String pendingVersion = state.optString("pendingVersion", "");
            if (pendingCode > 0 && hasValidBundleAt(pendingPath) && !isCodeBlacklisted(state, pendingCode)) {
                String currentActivePath = state.optString("activePath", "");
                int currentActiveCode = state.optInt("activeCode", 0);
                String currentActiveVersion = state.optString("activeVersion", "bundled");

                if (hasValidBundleAt(currentActivePath) && currentActiveCode > 0) {
                    state.put("lastKnownGoodPath", currentActivePath);
                    state.put("lastKnownGoodCode", currentActiveCode);
                    state.put("lastKnownGoodVersion", currentActiveVersion);
                }

                state.put("activePath", pendingPath);
                state.put("activeCode", pendingCode);
                state.put("activeVersion", pendingVersion);
                state.put("pendingPath", "");
                state.put("pendingCode", 0);
                state.put("pendingVersion", "");
                state.put("bootAttemptCode", pendingCode);
                state.put("bootConfirmed", false);

                writeState(ctx, state);
                setCapacitorServerPath(ctx, pendingPath);
                return;
            }

            // 3. Validate existing active bundle on disk; fall back to bundled APK assets if missing.
            String activePath = state.optString("activePath", "");
            if (!activePath.isEmpty() && !hasValidBundleAt(activePath)) {
                state.put("activePath", "");
                state.put("activeCode", 0);
                state.put("activeVersion", "bundled");
                state.put("bootAttemptCode", 0);
                state.put("bootConfirmed", true);
                writeState(ctx, state);
                cleanupUnusedBundles(ctx, state);
                setCapacitorServerPath(ctx, "");
                return;
            }

            writeState(ctx, state);
            cleanupUnusedBundles(ctx, state);
            setCapacitorServerPath(ctx, activePath);
        } catch (Exception ignored) {
            setCapacitorServerPath(ctx, "");
        }
    }

    private static boolean isCodeBlacklisted(JSONObject state, int code) {
        JSONArray arr = state.optJSONArray("blacklistedCodes");
        if (arr == null) return false;
        for (int i = 0; i < arr.length(); i++) {
            if (arr.optInt(i, -1) == code) return true;
        }
        return false;
    }

    private boolean isAllowedUrl(String rawUrl, String channel) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.startsWith("https://github.com/ppdamravati/attendify/releases/")
            || trimmed.startsWith("https://attendify.amplify.app/")
            || trimmed.startsWith("https://attendify-olive-eta.vercel.app/")) {
            return true;
        }
        if ("staging".equals(channel)
            && trimmed.startsWith("https://attendify-staging-ppdamravati-8475.vercel.app/")) {
            return true;
        }
        return false;
    }

    private boolean verifyEcdsaSignature(
        String channel,
        int bundleVersionCode,
        String bundleVersion,
        int minNativeVersionCode,
        int maxNativeVersionCode,
        List<String> requiredPlugins,
        String sha256Hex,
        String sigBase64
    ) {
        try {
            List<String> sorted = new ArrayList<>();
            for (String p : requiredPlugins) {
                if (p != null && !p.trim().isEmpty()) {
                    String trimmed = p.trim();
                    if (!sorted.contains(trimmed)) sorted.add(trimmed);
                }
            }
            Collections.sort(sorted);

            StringBuilder pluginJoined = new StringBuilder();
            for (int i = 0; i < sorted.size(); i++) {
                if (i > 0) pluginJoined.append(",");
                pluginJoined.append(sorted.get(i));
            }

            String canonical =
                "attendify-ota-v1|" +
                channel + "|" +
                bundleVersionCode + "|" +
                bundleVersion.trim() + "|" +
                minNativeVersionCode + "|" +
                maxNativeVersionCode + "|" +
                pluginJoined + "|" +
                sha256Hex.trim().toLowerCase();

            byte[] keyBytes = Base64.decode(PINNED_OTA_PUBLIC_KEY_SPKI_B64, Base64.DEFAULT);
            KeyFactory kf = KeyFactory.getInstance("EC");
            PublicKey pubKey = kf.generatePublic(new X509EncodedKeySpec(keyBytes));

            Signature sig = Signature.getInstance("SHA256withECDSA");
            sig.initVerify(pubKey);
            sig.update(canonical.getBytes(StandardCharsets.UTF_8));
            return sig.verify(Base64.decode(sigBase64.trim(), Base64.DEFAULT));
        } catch (Exception e) {
            return false;
        }
    }

    private String downloadHttpsFileWithSha256(String rawUrl, File targetFile) throws Exception {
        String currentUrl = rawUrl;
        HttpURLConnection conn = null;

        for (int hops = 0; hops <= MAX_REDIRECTS; hops++) {
            if (!currentUrl.startsWith("https://")) {
                throw new SecurityException("Insecure redirect blocked; HTTPS required.");
            }
            URL url = new URL(currentUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestMethod("GET");

            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IllegalStateException("Redirect missing Location header.");
                }
                currentUrl = new URL(url, loc).toString();
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new IllegalStateException("HTTP " + code + " downloading OTA bundle.");
            }

            long total = 0;
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (
                InputStream in = new BufferedInputStream(conn.getInputStream());
                FileOutputStream out = new FileOutputStream(targetFile)
            ) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > MAX_BUNDLE_BYTES) {
                        throw new SecurityException("OTA bundle exceeds 50 MB size safety limit.");
                    }
                    md.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
                out.flush();
            } finally {
                conn.disconnect();
            }

            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        }
        throw new IllegalStateException("Too many redirects downloading OTA bundle.");
    }

    private void extractZipSafely(File zipFile, File destDir) throws Exception {
        if (destDir.exists()) {
            deleteRecursive(destDir);
        }
        destDir.mkdirs();
        String canonicalDest = destDir.getCanonicalPath() + File.separator;

        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buffer = new byte[16384];
            long totalExtracted = 0;
            while ((entry = zis.getNextEntry()) != null) {
                String entryName = entry.getName().replace('\\', '/');
                File outFile = new File(destDir, entryName);
                String canonicalOut = outFile.getCanonicalPath();
                if (!canonicalOut.startsWith(canonicalDest)) {
                    throw new SecurityException("ZIP path traversal blocked: " + entryName);
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) {
                        parent.mkdirs();
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = zis.read(buffer)) != -1) {
                            totalExtracted += n;
                            if (totalExtracted > 100L * 1024L * 1024L) {
                                throw new SecurityException("Extracted bundle exceeds safe size limit.");
                            }
                            fos.write(buffer, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        JSONObject state = readState(ctx);
        JSObject ret = new JSObject();
        ret.put("appVersionCode", getAppVersionCode(ctx));
        ret.put("appVersionName", getAppVersionName(ctx));
        ret.put("activeBundleCode", state.optInt("activeCode", 0));
        ret.put("activeBundleVersion", state.optString("activeVersion", "bundled"));
        ret.put("pendingBundleCode", state.optInt("pendingCode", 0));
        ret.put("pendingBundleVersion", state.optString("pendingVersion", ""));
        ret.put("lastKnownGoodCode", state.optInt("lastKnownGoodCode", 0));
        ret.put("highestAcceptedBundleCode", state.optInt("highestAcceptedBundleCode", 0));
        ret.put("bootAttemptCode", state.optInt("bootAttemptCode", 0));
        ret.put("bootConfirmed", state.optBoolean("bootConfirmed", true));
        ret.put("isUsingOtaBundle", state.optInt("activeCode", 0) > 0 && !state.optString("activePath", "").isEmpty());
        ret.put("deviceId", getOrCreateDeviceId(ctx));

        JSONObject pendingReport = state.optJSONObject("pendingRollbackReport");
        if (pendingReport != null) {
            try {
                ret.put("pendingRollbackReport", JSObject.fromJSONObject(pendingReport));
            } catch (Exception ignored) {
            }
        }

        JSArray plugins = new JSArray();
        Bridge br = getBridge();
        if (br != null) {
            String[] known = new String[] {
                "App", "Browser", "Geolocation", "Haptics", "Network",
                "PushNotifications", "SplashScreen", "StatusBar",
                "BarcodeScanner", "AttendifySecurity", "AttendifyLocation", "AttendifyOta"
            };
            for (String p : known) {
                if (br.getPlugin(p) != null) plugins.put(p);
            }
        }
        ret.put("compiledPlugins", plugins);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndStageUpdate(PluginCall call) {
        String channel = call.getString("channel", "production");
        String bundleVersion = call.getString("bundleVersion", "");
        int bundleVersionCode = call.getInt("bundleVersionCode", 0);
        int minNativeVersionCode = call.getInt("minNativeVersionCode", 1);
        int maxNativeVersionCode = call.getInt("maxNativeVersionCode", 0);
        String bundleUrl = call.getString("bundleUrl", "");
        String expectedSha256 = call.getString("sha256", "").toLowerCase();
        String signature = call.getString("ecdsaSignature", "");

        JSArray reqPluginsArr = call.getArray("requiredPlugins", new JSArray());
        List<String> requiredPlugins = new ArrayList<>();
        if (reqPluginsArr != null) {
            for (int i = 0; i < reqPluginsArr.length(); i++) {
                String p = reqPluginsArr.optString(i, "").trim();
                if (!p.isEmpty()) requiredPlugins.add(p);
            }
        }

        Context ctx = getContext();
        long appVersionCode = getAppVersionCode(ctx);

        if (bundleVersionCode <= 0 || bundleVersion.isEmpty()) {
            call.reject("Invalid OTA bundle version metadata.", "INVALID_METADATA");
            return;
        }
        if (appVersionCode < minNativeVersionCode || (maxNativeVersionCode > 0 && appVersionCode > maxNativeVersionCode)) {
            call.reject("Native APK upgrade required before applying this web update.", "NATIVE_UPGRADE_REQUIRED");
            return;
        }

        Bridge br = getBridge();
        if (br != null) {
            for (String reqPlugin : requiredPlugins) {
                if (br.getPlugin(reqPlugin) == null) {
                    call.reject("Missing required native plugin: " + reqPlugin, "NATIVE_UPGRADE_REQUIRED");
                    return;
                }
            }
        }

        if (!isAllowedUrl(bundleUrl, channel)) {
            call.reject("Untrusted OTA download URL rejected.", "UNTRUSTED_URL");
            return;
        }

        executor.execute(() -> {
            File stagingFile = null;
            File extractDir = null;
            try {
                JSONObject state = readState(ctx);
                int activeCode = state.optInt("activeCode", 0);
                int pendingCode = state.optInt("pendingCode", 0);
                int highestCode = state.optInt("highestAcceptedBundleCode", 0);

                if (isCodeBlacklisted(state, bundleVersionCode)) {
                    call.reject("Bundle version " + bundleVersionCode + " previously failed boot verification.", "BLACKLISTED_VERSION");
                    return;
                }
                if (bundleVersionCode <= activeCode || bundleVersionCode <= highestCode) {
                    call.reject("Anti-downgrade policy blocked bundle code " + bundleVersionCode, "DOWNGRADE_REJECTED");
                    return;
                }
                if (pendingCode == bundleVersionCode && hasValidBundleAt(state.optString("pendingPath", ""))) {
                    JSObject already = new JSObject();
                    already.put("staged", true);
                    already.put("alreadyStaged", true);
                    already.put("bundleVersion", bundleVersion);
                    already.put("bundleVersionCode", bundleVersionCode);
                    call.resolve(already);
                    return;
                }

                File stagingDir = new File(getOtaRootDir(ctx), "staging");
                if (!stagingDir.exists()) stagingDir.mkdirs();
                stagingFile = new File(stagingDir, "ota_" + bundleVersionCode + "_" + System.currentTimeMillis() + ".zip");

                String actualSha256 = downloadHttpsFileWithSha256(bundleUrl, stagingFile);
                if (!actualSha256.equalsIgnoreCase(expectedSha256)) {
                    deleteRecursive(stagingFile);
                    call.reject("Downloaded OTA bundle SHA-256 checksum mismatch.", "CHECKSUM_MISMATCH");
                    return;
                }

                boolean sigValid = verifyEcdsaSignature(
                    channel,
                    bundleVersionCode,
                    bundleVersion,
                    minNativeVersionCode,
                    maxNativeVersionCode,
                    requiredPlugins,
                    actualSha256,
                    signature
                );
                if (!sigValid) {
                    deleteRecursive(stagingFile);
                    call.reject("ECDSA signature verification failed.", "INVALID_SIGNATURE");
                    return;
                }

                String dirName = "v" + bundleVersionCode + "_" + actualSha256.substring(0, 8);
                extractDir = new File(new File(getOtaRootDir(ctx), "bundles"), dirName);
                extractZipSafely(stagingFile, extractDir);
                deleteRecursive(stagingFile);

                if (!hasValidBundleAt(extractDir.getAbsolutePath())) {
                    deleteRecursive(extractDir);
                    call.reject("Extracted OTA bundle missing index.html or ota-manifest.json.", "INVALID_BUNDLE");
                    return;
                }

                synchronized (AttendifyOtaPlugin.class) {
                    JSONObject latestState = readState(ctx);
                    latestState.put("pendingCode", bundleVersionCode);
                    latestState.put("pendingVersion", bundleVersion);
                    latestState.put("pendingPath", extractDir.getAbsolutePath());
                    writeState(ctx, latestState);
                    cleanupUnusedBundles(ctx, latestState);
                }

                JSObject res = new JSObject();
                res.put("staged", true);
                res.put("alreadyStaged", false);
                res.put("bundleVersion", bundleVersion);
                res.put("bundleVersionCode", bundleVersionCode);
                res.put("sha256", actualSha256);
                call.resolve(res);
            } catch (Exception ex) {
                if (stagingFile != null) deleteRecursive(stagingFile);
                if (extractDir != null) deleteRecursive(extractDir);
                call.reject(ex.getMessage() != null ? ex.getMessage() : "OTA staging error.", "OTA_STAGING_FAILED");
            }
        });
    }

    @PluginMethod
    public void confirmBootHealthy(PluginCall call) {
        Context ctx = getContext();
        synchronized (AttendifyOtaPlugin.class) {
            JSONObject state = readState(ctx);
            int activeCode = state.optInt("activeCode", 0);
            int highest = state.optInt("highestAcceptedBundleCode", 0);
            int bootAttempt = state.optInt("bootAttemptCode", 0);
            boolean newlyConfirmed = bootAttempt > 0 && !state.optBoolean("bootConfirmed", true);
            try {
                state.put("bootConfirmed", true);
                state.put("bootAttemptCode", 0);
                if (activeCode > highest) {
                    state.put("highestAcceptedBundleCode", activeCode);
                }
                writeState(ctx, state);
                cleanupUnusedBundles(ctx, state);
            } catch (Exception ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("confirmed", true);
            ret.put("newlyConfirmed", newlyConfirmed);
            ret.put("activeBundleCode", activeCode);
            ret.put("activeBundleVersion", state.optString("activeVersion", "bundled"));
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void clearRollbackReport(PluginCall call) {
        Context ctx = getContext();
        synchronized (AttendifyOtaPlugin.class) {
            JSONObject state = readState(ctx);
            state.remove("pendingRollbackReport");
            writeState(ctx, state);
        }
        call.resolve();
    }

    @PluginMethod
    public void applyPendingAndReload(PluginCall call) {
        Activity act = getActivity();
        if (act == null) {
            call.reject("Activity unavailable.");
            return;
        }
        call.resolve();
        act.runOnUiThread(act::recreate);
    }

    @PluginMethod
    public void rollbackBundle(PluginCall call) {
        boolean toBundled = call.getBoolean("toBundled", false);
        boolean reloadNow = call.getBoolean("reload", true);
        String reason = call.getString("reason", "Manual or health rollback");
        Context ctx = getContext();

        synchronized (AttendifyOtaPlugin.class) {
            JSONObject state = readState(ctx);
            int currentCode = state.optInt("activeCode", 0);
            String currentVer = state.optString("activeVersion", "bundled");

            try {
                if (currentCode > 0) {
                    JSONArray blacklist = state.optJSONArray("blacklistedCodes");
                    if (blacklist == null) blacklist = new JSONArray();
                    blacklist.put(currentCode);
                    state.put("blacklistedCodes", blacklist);
                }

                String nextPath = "";
                int nextCode = 0;
                String nextVer = "bundled";

                if (!toBundled) {
                    String lkgPath = state.optString("lastKnownGoodPath", "");
                    int lkgCode = state.optInt("lastKnownGoodCode", 0);
                    String lkgVer = state.optString("lastKnownGoodVersion", "bundled");
                    if (lkgCode > 0 && lkgCode != currentCode && hasValidBundleAt(lkgPath)) {
                        nextPath = lkgPath;
                        nextCode = lkgCode;
                        nextVer = lkgVer;
                    }
                }

                JSONObject ev = new JSONObject();
                ev.put("fromCode", currentCode);
                ev.put("fromVersion", currentVer);
                ev.put("toCode", nextCode);
                ev.put("toVersion", nextVer);
                ev.put("reason", reason);
                state.put("pendingRollbackReport", ev);

                state.put("activePath", nextPath);
                state.put("activeCode", nextCode);
                state.put("activeVersion", nextVer);
                state.put("pendingPath", "");
                state.put("pendingCode", 0);
                state.put("pendingVersion", "");
                state.put("bootAttemptCode", 0);
                state.put("bootConfirmed", true);
                writeState(ctx, state);
                setCapacitorServerPath(ctx, nextPath);
                cleanupUnusedBundles(ctx, state);
            } catch (Exception ignored) {
            }
        }

        JSObject ret = new JSObject();
        ret.put("rolledBack", true);
        call.resolve(ret);

        if (reloadNow) {
            Activity act = getActivity();
            if (act != null) {
                act.runOnUiThread(act::recreate);
            }
        }
    }
}
