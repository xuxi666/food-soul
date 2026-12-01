package com.foodsoul.app;

import android.content.ActivityNotFoundException;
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

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * 应用内更新：下载 APK、校验 SHA-256，再通过 FileProvider 拉起系统安装器。
 *
 * 不静默安装（Android 也不允许普通应用静默安装）；用户仍需在系统安装器里确认。
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static volatile boolean downloading = false;

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        String sha256 = call.getString("sha256", "").trim().toLowerCase(Locale.ROOT);
        String versionName = call.getString("versionName", "").trim();
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            call.reject("更新地址不合法", "BAD_URL");
            return;
        }
        if (!sha256.matches("[a-f0-9]{64}")) {
            call.reject("安装包缺少有效校验值", "BAD_CHECKSUM");
            return;
        }
        if (downloading) {
            call.reject("更新包正在下载，请稍候", "BUSY");
            return;
        }
        if (!canInstallPackages()) {
            call.reject("请先允许“食有灵”安装未知应用", "INSTALL_PERMISSION");
            return;
        }

        downloading = true;
        new Thread(() -> {
            File apk = null;
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("无法创建更新目录");
                apk = new File(dir, "food-soul-update.apk");
                if (apk.exists() && !apk.delete()) throw new IllegalStateException("无法覆盖旧安装包");

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(90000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive");
                int code = connection.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new IllegalStateException("下载失败（HTTP " + code + "）");
                }
                try (InputStream input = connection.getInputStream();
                     FileOutputStream output = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        output.write(buffer, 0, read);
                        digest.update(buffer, 0, read);
                    }
                    output.flush();
                } finally {
                    connection.disconnect();
                }

                String actual = toHex(digest.digest());
                if (!actual.equals(sha256)) {
                    // 校验失败时立即删除，绝不把被替换的安装包交给系统。
                    //noinspection ResultOfMethodCallIgnored
                    apk.delete();
                    call.reject("安装包校验失败，请重新下载", "CHECKSUM_MISMATCH");
                    return;
                }
                if (!canInstallPackages()) {
                    call.reject("请先允许“食有灵”安装未知应用", "INSTALL_PERMISSION");
                    return;
                }

                final File ready = apk;
                getActivity().runOnUiThread(() -> {
                    try {
                        openInstaller(ready, versionName);
                        JSObject result = new JSObject();
                        result.put("ok", true);
                        call.resolve(result);
                    } catch (ActivityNotFoundException err) {
                        call.reject("系统没有可用的安装器", "NO_INSTALLER");
                    } catch (Exception err) {
                        call.reject("无法打开系统安装器：" + err.getMessage(), "INSTALL_FAILED");
                    }
                });
            } catch (Exception err) {
                if (apk != null && apk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    apk.delete();
                }
                String message = err.getMessage();
                call.reject(message != null && !message.isEmpty() ? message : "下载更新失败", "DOWNLOAD_FAILED");
            } finally {
                downloading = false;
            }
        }, "food-soul-updater").start();
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception err) {
            call.reject("无法打开安装权限设置", "SETTINGS_FAILED");
        }
    }

    private boolean canInstallPackages() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void openInstaller(File apk, String versionName) {
        Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                apk
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }

    private static String toHex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format(Locale.ROOT, "%02x", value));
        return out.toString();
    }
}