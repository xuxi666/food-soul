package com.foodsoul.app;

import android.Manifest;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.android.StorageService;

/**
 * 原生中文语音识别桥（Vosk 离线模型）。
 *
 * 为什么不用 android.speech.SpeechRecognizer：
 * 多数国产 ROM（本机 ColorOS）没有预装 RecognitionService，isRecognitionAvailable()
 * 直接返回 false，麦克风权限再正确也永远不会出字。这里自带 Apache-2.0 的 Vosk
 * 中文小模型，不依赖 Google Play、不请求付费 API，离线完成普通话识别。
 *
 * 音频采集使用 AudioRecord(MIC) 自己喂给 Vosk，而不是 Vosk 的 SpeechService：
 * 这样可以明确控制 16k/单声道/超时，并在用户手动结束时保留最后一段临时结果。
 */
@CapacitorPlugin(
    name = "NativeSpeech",
    permissions = @Permission(
        strings = { Manifest.permission.RECORD_AUDIO },
        alias = "microphone"
    )
)
public class NativeSpeechPlugin extends Plugin {
    private static final String TAG = "NativeSpeech";
    private static final String ASSET_MODEL = "model-cn";
    private static final String MODEL_DIR = "vosk-model-cn";
    private static final int SAMPLE_RATE = 16000;
    private static final long LISTEN_TIMEOUT_MS = 20_000L;

    private Model model;
    private Recognizer recognizer;
    private AudioRecord recorder;
    private Thread captureThread;
    private volatile boolean listening;
    private boolean preparing;
    private String lastPartial = "";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> {
        if (!listening) return;
        stopAndFinish(true);
    };

    @PluginMethod
    public void available(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", true);
        result.put("engine", "vosk-offline");
        result.put("modelReady", model != null);
        call.resolve(result);
    }

    /**
     * 首次使用时把 APK 内置模型解包到应用私有目录。
     * StorageService 自带 uuid 校验，后续启动不会重复复制 68MB。
     */
    @PluginMethod
    public void prepare(PluginCall call) {
        if (model != null) {
            resolvePrepared(call);
            return;
        }
        if (preparing) {
            call.reject("语音模型正在准备中", "preparing");
            return;
        }
        preparing = true;
        StorageService.unpack(
            getContext(),
            ASSET_MODEL,
            MODEL_DIR,
            loaded -> {
                preparing = false;
                model = loaded;
                resolvePrepared(call);
            },
            error -> {
                preparing = false;
                Log.e(TAG, "model unpack failed", error);
                call.reject("离线语音模型准备失败：" + error.getMessage(), "model_failed");
            }
        );
    }

    private void resolvePrepared(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ready", true);
        result.put("engine", "vosk-offline");
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            resolvePermission(call);
            return;
        }
        requestPermissionForAlias("microphone", call, "permissionCallback");
    }

    @PermissionCallback
    public void permissionCallback(PluginCall call) {
        resolvePermission(call);
    }

    private void resolvePermission(PluginCall call) {
        boolean granted = getPermissionState("microphone") == PermissionState.GRANTED;
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("麦克风权限未授予", "permission_denied");
            return;
        }
        if (model == null) {
            call.reject("离线语音模型尚未准备完成", "not_ready");
            return;
        }
        if (listening) {
            // WebView 重载后旧的原生会话可能还在；先结束它，避免用户点麦克风一直没反应。
            Log.w(TAG, "stale listening session, resetting before start");
            stopAndFinish(false);
        }

        try {
            recognizer = new Recognizer(model, SAMPLE_RATE);
            int min = AudioRecord.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            int bufferSize = Math.max(min, SAMPLE_RATE * 2);
            recorder = new AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufferSize
            );
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                throw new IllegalStateException("麦克风初始化失败");
            }
            lastPartial = "";
            listening = true;
            recorder.startRecording();
            captureThread = new Thread(this::captureLoop, "azao-vosk-capture");
            captureThread.start();
            handler.removeCallbacks(timeout);
            handler.postDelayed(timeout, LISTEN_TIMEOUT_MS);
            Log.i(TAG, "listening started");
            notifyListeners("started", new JSObject());
            call.resolve();
        } catch (Exception error) {
            Log.w(TAG, "start failed", error);
            cleanup();
            call.reject("语音识别启动失败：" + error.getMessage(), "start_failed");
        }
    }

    private void captureLoop() {
        short[] buffer = new short[1600];
        short[] boosted = new short[1600];
        int frames = 0;
        while (listening) {
            int read;
            try {
                read = recorder == null ? -1 : recorder.read(buffer, 0, buffer.length);
            } catch (Exception error) {
                if (listening) emitError("audio", "麦克风读取失败，请检查是否被其他应用占用");
                return;
            }
            if (!listening) return;
            if (read <= 0) {
                if (listening) emitError("audio", "没有读到麦克风声音，请重试");
                return;
            }
            // 手机麦克风在安静环境里电平常常偏低；先做一层温和 AGC，
            // 让 Vosk 拿到接近训练集电平的 16k PCM，别直接喂原始小音量。
            double sum = 0;
            for (int index = 0; index < read; index += 1) {
                sum += (double) buffer[index] * buffer[index];
            }
            double rms = Math.sqrt(sum / Math.max(1, read));
            double gain = rms > 60 ? Math.min(5.0, 2600.0 / rms) : 1.0;
            for (int index = 0; index < read; index += 1) {
                long value = Math.round(buffer[index] * gain);
                boosted[index] = (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, value));
            }
            if (frames++ % 10 == 0) Log.i(TAG, "rms=" + Math.round(rms) + " gain=" + String.format("%.2f", gain));
            String result;
            try {
                if (recognizer == null) return;
                if (recognizer.acceptWaveForm(boosted, read)) {
                    result = textOf(recognizer.getResult());
                    if (!result.isEmpty()) {
                        emitResult(result);
                        finishCapture();
                        return;
                    }
                    // 纯静音也会产生空 endpoint；继续听，不能把录音静默关掉。
                } else {
                    String partial = textOf(recognizer.getPartialResult());
                    if (!partial.isEmpty() && !partial.equals(lastPartial)) {
                        lastPartial = partial;
                        Log.i(TAG, "partial=" + partial);
                        JSObject data = new JSObject();
                        data.put("text", partial);
                        data.put("partial", true);
                        notifyListeners("partial", data);
                    }
                }
            } catch (Exception error) {
                Log.w(TAG, "capture failed", error);
                if (listening) emitError("recognition", "语音识别中断，请再说一次");
                return;
            }
        }
    }

    private void emitResult(String text) {
        JSObject data = new JSObject();
        data.put("text", text);
        data.put("partial", false);
        notifyListeners("result", data);
    }

    /** 识别线程自然结束时收尾；不能在该线程里 join 自己。 */
    private void finishCapture() {
        if (!listening) return;
        listening = false;
        handler.removeCallbacks(timeout);
        notifyListeners("end", new JSObject());
        cleanup();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (listening) {
            // 用户主动结束：不回调 final result，JS 用最后一段 partial 收尾。
            stopAndFinish(false);
        }
        call.resolve();
    }

    private void stopAndFinish(boolean timedOut) {
        if (!listening) return;
        boolean hadPartial = lastPartial != null && !lastPartial.trim().isEmpty();
        listening = false;
        handler.removeCallbacks(timeout);
        stopRecorder();
        if (timedOut) {
            emitError(hadPartial ? "timeout" : "no_speech", hadPartial ? "这次没有听清，可以再试一次" : "没有听到声音，请再说一次");
            return;
        }
        notifyListeners("end", new JSObject());
        cleanup();
    }

    private void stopRecorder() {
        AudioRecord current = recorder;
        recorder = null;
        if (current != null) {
            try {
                if (current.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    current.stop();
                }
            } catch (Exception ignored) {
                // Already stopped.
            }
            try {
                current.release();
            } catch (Exception ignored) {
                // Already released.
            }
        }
    }

    private void cleanup() {
        handler.removeCallbacks(timeout);
        listening = false;
        stopRecorder();
        Thread thread = captureThread;
        captureThread = null;
        if (thread != null && thread != Thread.currentThread()) {
            try {
                thread.join(250);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        if (recognizer != null) {
            try {
                recognizer.close();
            } catch (Exception ignored) {
                // no-op
            }
            recognizer = null;
        }
        lastPartial = "";
    }

    private void emitError(String code, String message) {
        cleanup();
        JSObject data = new JSObject();
        data.put("code", code);
        data.put("message", message == null ? "" : message);
        notifyListeners("error", data);
        notifyListeners("end", new JSObject());
    }

    private String textOf(String json) {
        if (json == null || json.isEmpty()) return "";
        try {
            JSONObject object = new JSONObject(json);
            String text = object.optString("text", "").trim();
            if (text.isEmpty()) text = object.optString("partial", "").trim();
            if (text.isEmpty()) return "";
            // Vosk 中文模型会把汉字按词切开（“麻 婆 豆 腐”），输入框里要去掉汉字间空格。
            text = text.replace("<unk>", "").replaceAll("(?<=[\\u4e00-\\u9fa5])\\s+(?=[\\u4e00-\\u9fa5])", "");
            return text.trim();
        } catch (Exception ignored) {
            return "";
        }
    }

    @Override
    public void handleOnDestroy() {
        cleanup();
        super.handleOnDestroy();
    }
}