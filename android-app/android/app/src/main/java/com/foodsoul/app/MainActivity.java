package com.foodsoul.app;

import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(StreamClientPlugin.class);
        registerPlugin(NativeGeolocationPlugin.class);
        registerPlugin(NativeSpeechPlugin.class);
        super.onCreate(savedInstanceState);
        applyImeInsetsToWebView();
    }

    /**
     * Android 15 强制 edge-to-edge 后窗口不会随软键盘 resize，而 Capacitor
     * 自带的 edgeToEdgeHandler 只处理系统栏 inset。这里在保留系统栏边距的
     * 同时把 IME 的底部 inset 应用到 WebView，让 CSS visualViewport 拿到
     * 真实的可视高度，输入框才能贴着键盘上沿。
     */
    private void applyImeInsetsToWebView() {
        if (getBridge() == null) {
            return;
        }

        String edgeMode = getBridge().getConfig().adjustMarginsForEdgeToEdge();
        if ("disable".equals(edgeMode)) {
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM && !"force".equals(edgeMode)) {
            return;
        }

        WebView webView = getBridge().getWebView();
        if (webView == null) {
            return;
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            params.leftMargin = bars.left;
            params.rightMargin = bars.right;
            params.topMargin = bars.top;
            // IME 高度包含底部导航栏区域，取较大值，避免重复叠加。
            params.bottomMargin = Math.max(bars.bottom, ime.bottom);
            view.setLayoutParams(params);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(webView);
    }
}
