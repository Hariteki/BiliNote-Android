package com.bilinote.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * BiliNote 独立安卓版：
 * - 界面：内嵌离线前端资源（assets/m），通过虚拟 https 域名加载，不访问任何远程前端/后端
 * - 引擎：Java 原生实现 B 站解析下载、抽帧拼图、云转写直连；LLM 通过原生 HTTP 桥直连用户配置的服务
 * - 用户 API Key 等配置保存在 WebView 本地存储中（应用私有）
 */
public class MainActivity extends Activity {

    private static final String TAG = "BiliNote";
    private static final String LOCAL_HOST = "appassets.androidplatform.net";
    private static final String LOCAL_URL = "https://" + LOCAL_HOST + "/m/";
    private static final String UA_SUFFIX = " BiliNoteAndroid/2.0";
    private static final int REQ_FILE_CHOOSER = 1001;

    private WebView webView;
    private FrameLayout root;
    private View errorView;
    private TextView errorText;
    private ValueCallback<Uri[]> filePathCallback;
    private final ExecutorService executor = Executors.newFixedThreadPool(4);
    private String pendingShareText = null;

    private String extractShareText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null || text.trim().isEmpty()) text = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        return text == null ? null : text.trim();
    }

    private String buildStartUrl() {
        if (pendingShareText == null || pendingShareText.isEmpty()) return LOCAL_URL;
        try {
            return LOCAL_URL + "?share=" + java.net.URLEncoder.encode(pendingShareText, "UTF-8");
        } catch (Exception e) {
            return LOCAL_URL;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#FAF8FF"));
        int flags = window.getDecorView().getSystemUiVisibility();
        window.getDecorView().setSystemUiVisibility(flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#FAF8FF"));

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        // 禁止页面缩放：双指放大/缩小、手势缩放控件、系统字体缩放都不应改变页面视口
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + UA_SUFFIX);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        WebView.setWebContentsDebuggingEnabled(true);
        webView.addJavascriptInterface(new BiliNoteBridge(), "BiliNoteAndroid");
        webView.setWebViewClient(new LocalWebViewClient());
        webView.setWebChromeClient(new LocalChromeClient());

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        errorView = buildErrorView();
        errorView.setVisibility(View.GONE);
        root.addView(errorView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        pendingShareText = extractShareText(getIntent());
        webView.loadUrl(buildStartUrl());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String shared = extractShareText(intent);
        if (shared != null && webView != null) {
            pendingShareText = shared;
            errorView.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            webView.loadUrl(buildStartUrl());
        }
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics());
    }

    private View buildErrorView() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(24), dp(24), dp(24), dp(24));
        box.setBackgroundColor(Color.parseColor("#FAF8FF"));
        box.setClickable(true);

        TextView title = new TextView(this);
        title.setText("页面加载失败");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTextColor(Color.parseColor("#1B1B1F"));
        title.setGravity(Gravity.CENTER);
        box.addView(title);

        errorText = new TextView(this);
        errorText.setText("请点击重试重新加载应用界面。");
        errorText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        errorText.setTextColor(Color.parseColor("#5D5E66"));
        errorText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = dp(12);
        box.addView(errorText, tp);

        Button retry = new Button(this);
        retry.setText("重试");
        retry.setOnClickListener(v -> {
            errorView.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            webView.loadUrl(LOCAL_URL);
        });
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = dp(20);
        box.addView(retry, bp);
        return box;
    }

    /* ---------------- 本地离线资源拦截 ---------------- */

    private String mimeOf(String path) {
        String lower = path.toLowerCase(java.util.Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".map")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".eot")) return "application/vnd.ms-fontobject";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    private boolean isTextMime(String mime) {
        return mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")
                || mime.contains("svg") || mime.contains("xml");
    }

    private WebResourceResponse serveAsset(String assetPath) throws Exception {
        InputStream is = getAssets().open(assetPath);
        String mime = mimeOf(assetPath);
        return new WebResourceResponse(mime, isTextMime(mime) ? "utf-8" : null, is);
    }

    private WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8",
                new ByteArrayInputStream("Not Found".getBytes(StandardCharsets.UTF_8)));
    }

    private WebResourceResponse interceptLocal(Uri uri) {
        try {
            String path = uri.getPath();
            if (path == null) return null;
            if (path.startsWith("/api/sys_check")) {
                ByteArrayInputStream in = new ByteArrayInputStream(
                        "{\"code\":0,\"msg\":\"success\",\"data\":null}".getBytes(StandardCharsets.UTF_8));
                return new WebResourceResponse("application/json", "utf-8", in);
            }
            if (!path.equals("/m") && !path.startsWith("/m/")) return null;
            String rel = path.startsWith("/m/") ? path.substring(3) : "";
            if (rel.isEmpty()) rel = "index.html";
            String assetPath = "m/" + rel;
            try {
                return serveAsset(assetPath);
            } catch (Exception notFoundEx) {
                String lastSegment = rel.contains("/") ? rel.substring(rel.lastIndexOf('/') + 1) : rel;
                boolean hasExtension = lastSegment.contains(".");
                if (hasExtension) return notFound();
                // SPA 路由（/m/settings/models 等）回退 index.html
                return serveAsset("m/index.html");
            }
        } catch (Exception e) {
            return notFound();
        }
    }

    private class LocalWebViewClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && LOCAL_HOST.equalsIgnoreCase(uri.getHost())) {
                return interceptLocal(uri);
            }
            return super.shouldInterceptRequest(view, request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleExternal(request.getUrl());
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleExternal(Uri.parse(url));
        }

        private boolean handleExternal(Uri uri) {
            if (uri == null) return false;
            String host = uri.getHost();
            String scheme = uri.getScheme();
            if (scheme == null) return false;
            if (LOCAL_HOST.equalsIgnoreCase(host)) return false;
            if (scheme.equalsIgnoreCase("about") || scheme.equalsIgnoreCase("blob")
                    || scheme.equalsIgnoreCase("data") || scheme.equalsIgnoreCase("javascript")) {
                return false;
            }
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception ignored) {
            }
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            view.evaluateJavascript("window.__BILINOTE_ANDROID__ = true;", null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            super.onReceivedError(view, request, error);
            if (request != null && request.isForMainFrame()) {
                showLoadError(String.valueOf(error.getDescription()));
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
            super.onReceivedError(view, errorCode, description, failingUrl);
            showLoadError(description);
        }
    }

    private void showLoadError(String description) {
        if (isFinishing()) return;
        runOnUiThread(() -> {
            errorText.setText("错误原因：" + description);
            webView.setVisibility(View.GONE);
            errorView.setVisibility(View.VISIBLE);
        });
    }

    private class LocalChromeClient extends WebChromeClient {
        @Override
        public boolean onConsoleMessage(ConsoleMessage msg) {
            Log.d(TAG, "[Web] " + msg.message() + " (" + msg.sourceId() + ":" + msg.lineNumber() + ")");
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (filePathCallback != null) filePathCallback.onReceiveValue(null);
            filePathCallback = callback;
            try {
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("video/*");
                startActivityForResult(Intent.createChooser(intent, "选择视频"), REQ_FILE_CHOOSER);
                return true;
            } catch (Exception e) {
                filePathCallback = null;
                return false;
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (errorView != null && errorView.getVisibility() == View.VISIBLE) {
            errorView.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) webView.onPause();
    }

    @Override
    protected void onDestroy() {
        executor.shutdownNow();
        if (webView != null) {
            webView.removeJavascriptInterface("BiliNoteAndroid");
            webView.destroy();
        }
        super.onDestroy();
    }

    /* ---------------- JS 桥 ---------------- */

    private void sendNativeCallback(final String reqId, final boolean ok, final String dataJson, final String error) {
        String result;
        try {
            if (ok) {
                String data = (dataJson == null || dataJson.isEmpty()) ? "null" : dataJson;
                result = "{\"ok\":true,\"data\":" + data + "}";
            } else {
                result = "{\"ok\":false,\"error\":" + JSONObject.quote(error == null ? "原生操作失败" : error) + "}";
            }
        } catch (Exception e) {
            result = "{\"ok\":false,\"error\":\"回调序列化失败\"}";
        }
        final String js = "window.__bilinoteNativeCallback&&window.__bilinoteNativeCallback("
                + JSONObject.quote(reqId) + "," + JSONObject.quote(result) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    private String handleOpenBiliLogin() throws Exception {
        final CountDownLatch latch = new CountDownLatch(1);
        final String[] result = new String[1];
        runOnUiThread(() -> showBiliLoginDialog(latch, result));
        latch.await(5, TimeUnit.MINUTES);
        if (result[0] != null) return result[0];
        return BiliApi.fetchLoginState(MainActivity.this).toString();
    }

    private void showBiliLoginDialog(CountDownLatch latch, String[] resultOut) {
        WebView loginView = new WebView(this);
        WebSettings s = loginView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(BiliApi.UA);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(loginView, true);
        loginView.setWebViewClient(new WebViewClient());
        loginView.loadUrl("https://passport.bilibili.com/login");

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("登录哔哩哔哩（可选）")
                .setView(loginView)
                .setPositiveButton("完成登录", null)
                .setNegativeButton("取消", null)
                .create();
        dialog.setOnDismissListener(d -> executor.execute(() -> {
            String state = "{\"loggedIn\":false}";
            try {
                CookieManager.getInstance().flush();
                String cookie = CookieManager.getInstance().getCookie("https://www.bilibili.com");
                if (cookie != null && !cookie.isEmpty()) {
                    BiliApi.saveLoginCookie(MainActivity.this, cookie);
                }
                state = BiliApi.fetchLoginState(MainActivity.this).toString();
            } catch (Exception e) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("loggedIn", false);
                    err.put("error", e.getMessage());
                    state = err.toString();
                } catch (Exception ignored) {
                }
            }
            resultOut[0] = state;
            latch.countDown();
        }));
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> dialog.dismiss());
    }

    private void toast(final String message) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());
    }

    private void copyToClipboard(final String text) {
        runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("BiliNote", text));
            } catch (Exception ignored) {
            }
        });
    }

    private String readClipboardBlocking() {
        final String[] result = {""};
        final CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null && cm.hasPrimaryClip()) {
                    ClipData clip = cm.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        CharSequence cs = clip.getItemAt(0).coerceToText(MainActivity.this);
                        if (cs != null) result[0] = cs.toString();
                    }
                }
            } catch (Exception ignored) {
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
        }
        return result[0];
    }

    private static String sanitizeFileName(String name) {
        String cleaned = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        if (cleaned.isEmpty()) cleaned = "bilinote_" + System.currentTimeMillis();
        return cleaned;
    }

    private String saveBase64File(String filename, String mime, String base64) {
        String safeName = sanitizeFileName(filename);
        String safeMime = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, safeMime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/BiliNote");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri item = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (item == null) return "insert_failed";
            try (OutputStream out = getContentResolver().openOutputStream(item)) {
                if (out == null) return "open_failed";
                out.write(bytes);
                out.flush();
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(item, values, null, null);
            toast("已保存到 下载/BiliNote/" + safeName);
            return "ok:" + item;
        } catch (Exception e) {
            toast("保存失败：" + e.getMessage());
            return "error:" + e.getMessage();
        }
    }

    private class BiliNoteBridge {
        @JavascriptInterface
        public boolean isStandalone() {
            return true;
        }

        @JavascriptInterface
        public void invokeAsync(final String reqId, final String action, final String argsJson) {
            executor.execute(() -> {
                try {
                    if ("openBiliLogin".equals(action)) {
                        String data = handleOpenBiliLogin();
                        sendNativeCallback(reqId, true, data, null);
                        return;
                    }
                    JSONObject args = (argsJson == null || argsJson.isEmpty())
                            ? new JSONObject() : new JSONObject(argsJson);
                    String data = NativeEngine.handle(MainActivity.this, action, args);
                    sendNativeCallback(reqId, true, data, null);
                } catch (Throwable e) {
                    Log.e(TAG, "native action failed: " + action, e);
                    String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                    sendNativeCallback(reqId, false, null, msg);
                }
            });
        }

        @JavascriptInterface
        public String getClipboardText() {
            return readClipboardBlocking();
        }

        @JavascriptInterface
        public boolean copyText(String text) {
            copyToClipboard(text == null ? "" : text);
            return true;
        }

        @JavascriptInterface
        public String saveBase64File(String filename, String mime, String base64) {
            return MainActivity.this.saveBase64File(filename, mime, base64);
        }

        @JavascriptInterface
        public String getBiliLoginState() {
            return BiliApi.getCachedLoginState(MainActivity.this).toString();
        }
    }
}
