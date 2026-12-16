package com.zelix.player.updater;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Zelix in-app APK updater.
 *
 * Flow (all user-initiated from Settings → App Updates):
 *  1. downloadApk downloads the release APK over HTTPS into
 *     cacheDir/updates/, emitting "downloadProgress" listener events.
 *  2. installApk checks the unknown-apps install permission on
 *     Android 8+ (canRequestPackageInstalls); if missing, the JS layer
 *     offers openInstallSettings, then retries.
 *  3. The installer is launched with a FileProvider content URI
 *     (authority "<applicationId>.fileprovider", see res/xml/file_paths.xml),
 *     never a raw file:// URI.
 */
@CapacitorPlugin(name = "ZelixUpdater")
public class ZelixUpdaterPlugin extends Plugin {

    private File updatesDir() {
        File dir = new File(getContext().getCacheDir(), "updates");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26
            || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void getInstallStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("canInstall", canInstall());
        result.put("needsPermission", !canInstall());
        result.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            JSObject result = new JSObject();
            result.put("opened", false);
            result.put("reason", "not-required");
            call.resolve(result);
            return;
        }
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not open install settings: " + e.getMessage(), "SETTINGS_FAILED");
        }
    }

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Update URL must be HTTPS", "BAD_URL");
            return;
        }
        String rawName = call.getString("fileName", "zelix-update.apk");
        String fileName = rawName == null ? "zelix-update.apk"
            : rawName.replaceAll("[^A-Za-z0-9._-]", "_");
        if (!fileName.endsWith(".apk")) fileName += ".apk";
        final String downloadUrl = url;
        final String finalName = fileName;

        // Network + disk IO runs on Capacitor's background executor, and
        // progress is streamed to JS via the downloadProgress event.
        execute(() -> {
            HttpURLConnection connection = null;
            try {
                File target = new File(updatesDir(), finalName);
                connection = (HttpURLConnection) new URL(downloadUrl).openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(60_000);
                connection.setRequestProperty("User-Agent", "Zelix-Updater");

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("Download failed with HTTP " + status, "HTTP_" + status);
                    return;
                }

                long total = connection.getContentLengthLong();
                long downloaded = 0;
                int lastPercent = -1;
                try (InputStream in = new BufferedInputStream(connection.getInputStream());
                     FileOutputStream out = new FileOutputStream(target)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        downloaded += read;
                        int percent = total > 0 ? (int) (downloaded * 100 / total) : -1;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            progress.put("bytesDownloaded", downloaded);
                            progress.put("totalBytes", total);
                            notifyListeners("downloadProgress", progress);
                        }
                    }
                }

                if (target.length() <= 0) {
                    call.reject("Downloaded file is empty", "EMPTY_FILE");
                    return;
                }

                JSObject result = new JSObject();
                result.put("path", target.getAbsolutePath());
                result.put("fileName", finalName);
                result.put("size", target.length());
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Download failed: " + e.getMessage(), "DOWNLOAD_FAILED");
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String path = call.getString("path", "");
        if (path == null || path.isEmpty()) {
            call.reject("Missing APK path", "BAD_PATH");
            return;
        }
        File file = new File(path);
        if (!file.exists() || file.length() <= 0) {
            call.reject("APK file not found", "NOT_FOUND");
            return;
        }

        if (!canInstall()) {
            // Caller shows the explainer and sends the user to
            // openInstallSettings, then retries installApk.
            JSObject result = new JSObject();
            result.put("status", "needs-install-permission");
            call.resolve(result);
            return;
        }

        try {
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject result = new JSObject();
            result.put("status", "installer-opened");
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not start installer: " + e.getMessage(), "INSTALL_FAILED");
        }
    }
}
