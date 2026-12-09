package com.foodsoul.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 逐行读取服务端 SSE。
 *
 * CapacitorHttp 会等整个响应结束后才把 text 交给 WebView，无法做真正的渐进式
 * 生成；这里用 HttpURLConnection 在后台线程逐行读取，并把每个 SSE data 块通过
 * streamData 事件交给 JS。取消时直接断开连接，服务端会收到 close 并停止生成。
 */
@CapacitorPlugin(name = "StreamClient")
public class StreamClientPlugin extends Plugin {
    private final Map<String, HttpURLConnection> connections = new ConcurrentHashMap<>();

    @PluginMethod
    public void open(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        String method = call.getString("method", "POST");
        String body = call.getString("body", "");
        JSObject headers = call.getObject("headers", new JSObject());

        if (id == null || id.isEmpty() || url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            call.reject("生成连接参数不合法", "BAD_STREAM");
            return;
        }

        call.setKeepAlive(true);
        new Thread(() -> {
            HttpURLConnection connection = null;
            boolean naturallyEnded = false;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod(method == null || method.isEmpty() ? "POST" : method);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(180000);
                connection.setDoInput(true);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept", "text/event-stream");
                connection.setRequestProperty("Cache-Control", "no-cache");
                connection.setRequestProperty("Accept-Encoding", "identity");

                if (headers != null) {
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String value = headers.getString(key, "");
                        if (key != null && value != null) connection.setRequestProperty(key, value);
                    }
                }

                if (body != null && !body.isEmpty()) {
                    byte[] data = body.getBytes(StandardCharsets.UTF_8);
                    connection.setDoOutput(true);
                    connection.setFixedLengthStreamingMode(data.length);
                    if (connection.getRequestProperty("Content-Type") == null) {
                        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    }
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(data);
                        output.flush();
                    }
                }

                connections.put(id, connection);
                int code = connection.getResponseCode();
                if (code < 200 || code >= 300) {
                    notifyError(id, "生成请求失败（HTTP " + code + "）", readError(connection));
                    return;
                }

                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                    StringBuilder data = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        if (line.isEmpty()) {
                            if (data.length() > 0) notifyData(id, data.toString());
                            data.setLength(0);
                        } else if (line.startsWith("data:")) {
                            if (data.length() > 0) data.append('\n');
                            data.append(line.substring(5).trim());
                        }
                    }
                    if (data.length() > 0) notifyData(id, data.toString());
                }
                naturallyEnded = true;
            } catch (Exception error) {
                // close() 会先从 connections 移除 id，再断开连接；此时的异常是主动取消，不再上报。
                if (connections.containsKey(id)) {
                    notifyError(id, String.valueOf(error.getMessage() == null ? "生成连接中断" : error.getMessage()), "");
                }
            } finally {
                connections.remove(id);
                if (connection != null) connection.disconnect();
                if (naturallyEnded) notifyEnd(id);
                call.resolve();
            }
        }).start();
    }

    @PluginMethod
    public void close(PluginCall call) {
        String id = call.getString("id", "");
        HttpURLConnection connection = id == null ? null : connections.remove(id);
        if (connection != null) {
            try {
                connection.disconnect();
            } catch (Exception ignored) {
                /* no-op */
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void closeAll(PluginCall call) {
        for (String id : connections.keySet()) {
            HttpURLConnection connection = connections.remove(id);
            if (connection != null) {
                try {
                    connection.disconnect();
                } catch (Exception ignored) {
                    /* no-op */
                }
            }
        }
        call.resolve();
    }

    private void notifyData(String id, String data) {
        JSObject payload = new JSObject();
        payload.put("id", id);
        payload.put("data", data);
        notifyListeners("streamData", payload);
    }

    private void notifyEnd(String id) {
        JSObject payload = new JSObject();
        payload.put("id", id);
        notifyListeners("streamEnd", payload);
    }

    private void notifyError(String id, String message, String detail) {
        JSObject payload = new JSObject();
        payload.put("id", id);
        payload.put("message", message);
        if (detail != null && !detail.isEmpty()) payload.put("detail", detail);
        notifyListeners("streamError", payload);
    }

    private String readError(HttpURLConnection connection) {
        try {
            InputStream stream = connection.getErrorStream();
            if (stream == null) return "";
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[2048];
            int read;
            while ((read = stream.read(buffer)) != -1) output.write(buffer, 0, read);
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return "";
        }
    }
}