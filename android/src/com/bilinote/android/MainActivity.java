package com.bilinote.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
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
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;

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
    private Dialog biliLoginDialog = null;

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
            // 自定义移动端登录页（assets/bili-login）：仅登录弹窗 WebView 使用
            if (path.startsWith("/bili-login/")) {
                try {
                    return serveAsset("bili-login/" + path.substring("/bili-login/".length()));
                } catch (Exception notFoundEx) {
                    return notFound();
                }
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
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        // 返回键按「层级」处理，不做浏览器历史后退：
        // 页面脚本返回 handled（关闭弹层 / 退出多选 / 回到上一级）或 exit（顶层页面 → 退出 App）
        webView.evaluateJavascript(
                "(function(){try{return window.__bilinoteBack?window.__bilinoteBack():'legacy'}catch(e){return 'legacy'}})()",
                value -> {
                    String v = value == null ? "" : value.replace("\"", "");
                    if ("handled".equals(v)) return;
                    if ("exit".equals(v)) {
                        finish();
                        return;
                    }
                    // 旧页面兜底：按浏览器历史后退
                    if (webView != null && webView.canGoBack()) webView.goBack();
                    else finish();
                });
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

    /**
     * 移动端登录弹窗：加载自制移动端登录页（assets/bili-login/login.html）。
     * 页面以扫码登录为主，另提供密码登录与短信登录，全部走 B 站官方新版接口；
     * 密码/短信登录的人机验证为极验弹窗（gt.js，270px 宽，适配手机屏幕）。
     * 页面通过 {@link BiliLoginBridge} 原生桥发请求、保存登录态 Cookie，成功后调用 finish() 关闭弹窗。
     */
    private void showBiliLoginDialog(CountDownLatch latch, String[] resultOut) {
        final String LOGIN_URL = "https://" + LOCAL_HOST + "/bili-login/login.html";
        final Dialog dialog = new Dialog(this);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        biliLoginDialog = dialog;

        WebView loginView = new WebView(this);
        WebSettings s = loginView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        // 不设置桌面 UA：沿用 WebView 默认的 Android 移动 UA，页面按 width=device-width 排版为移动端样式
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(loginView, true);
        loginView.addJavascriptInterface(new BiliLoginBridge(), "BiliLoginAndroid");
        loginView.setWebViewClient(new WebViewClient() {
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
                // 登录页不跳转外链，防止误触离开登录流程
                return true;
            }
        });
        loginView.loadUrl(LOGIN_URL);

        // 顶部栏：标题 + 关闭按钮
        LinearLayout rootLayout = new LinearLayout(this);
        rootLayout.setOrientation(LinearLayout.VERTICAL);
        rootLayout.setBackgroundColor(Color.parseColor("#FAF8FF"));
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(16), dp(6), dp(4), dp(6));
        TextView title = new TextView(this);
        title.setText("登录哔哩哔哩");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setTextColor(Color.parseColor("#1B1B1F"));
        header.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView closeBtn = new TextView(this);
        closeBtn.setText("关闭");
        closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        closeBtn.setTextColor(Color.parseColor("#6750A4"));
        closeBtn.setPadding(dp(16), dp(10), dp(16), dp(10));
        closeBtn.setOnClickListener(v -> dialog.dismiss());
        header.addView(closeBtn);
        rootLayout.addView(header, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        rootLayout.addView(loginView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        dialog.setContentView(rootLayout);
        dialog.setCancelable(true);

        // 登录成功自动关闭：轮询 WebView Cookie，SESSDATA 出现且与打开弹窗前不同时关闭
        // （不能比较整串 Cookie：页面加载本身就会写入 buvid3 等无关 Cookie，已登录用户会被误判）
        final Handler handler = new Handler(Looper.getMainLooper());
        final String[] initialSess = {""};
        try {
            initialSess[0] = cookieValue(cm.getCookie("https://www.bilibili.com"), "SESSDATA");
        } catch (Exception ignored) {
        }
        final Runnable[] pollRef = new Runnable[1];
        pollRef[0] = new Runnable() {
            @Override
            public void run() {
                if (!dialog.isShowing()) return;
                try {
                    String sess = cookieValue(
                            CookieManager.getInstance().getCookie("https://www.bilibili.com"), "SESSDATA");
                    if (!sess.isEmpty() && !sess.equals(initialSess[0])) {
                        dialog.dismiss();
                        return;
                    }
                } catch (Exception ignored) {
                }
                handler.postDelayed(pollRef[0], 1000);
            }
        };

        dialog.setOnDismissListener(d -> {
            handler.removeCallbacks(pollRef[0]);
            biliLoginDialog = null;
            try {
                loginView.removeJavascriptInterface("BiliLoginAndroid");
                loginView.stopLoading();
                loginView.destroy();
            } catch (Exception ignored) {
            }
            executor.execute(() -> {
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
            });
        });

        dialog.show();
        Window dw = dialog.getWindow();
        if (dw != null) {
            dw.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            dw.setBackgroundDrawable(new ColorDrawable(Color.parseColor("#FAF8FF")));
            dw.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        handler.postDelayed(pollRef[0], 1000);
    }

    /**
     * 登录页专用原生桥（页面通过 BiliLoginAndroid.xxx 同步调用，方法运行在 WebView 的 JavaBridge 线程）：
     * - 直接用官方新版接口发请求（不经过页面 fetch，避免跨域）
     * - 从响应 Set-Cookie 里提取登录态并保存（BiliApi.mergeSetCookies + WebView CookieManager）
     * - RSA 加密带盐密码（PKCS#1 v1.5，Base64）
     */
    private class BiliLoginBridge {
        private String http(String method, String url, String formBody) {
            Map<String, String> h = new LinkedHashMap<>();
            h.put("User-Agent", BiliApi.UA);
            h.put("Referer", "https://www.bilibili.com/");
            h.put("Origin", "https://www.bilibili.com");
            h.put("Accept", "application/json, text/plain, */*");
            h.put("Accept-Language", "zh-CN,zh;q=0.9");
            if (formBody != null) h.put("Content-Type", "application/x-www-form-urlencoded");
            HttpClient.Response res = HttpClient.request(method, url, h,
                    formBody == null ? null : formBody.getBytes(StandardCharsets.UTF_8), 15000);
            if (res.error != null && !res.error.isEmpty()) {
                return "{\"error\":" + JSONObject.quote(res.error) + "}";
            }
            if (!res.setCookies.isEmpty()) applyLoginCookies(res.setCookies);
            if (res.body == null || res.body.isEmpty()) {
                return "{\"error\":\"服务器返回为空\"}";
            }
            return res.body;
        }

        private void applyLoginCookies(List<String> setCookies) {
            try {
                BiliApi.mergeSetCookies(MainActivity.this, setCookies);
            } catch (Exception ignored) {
            }
            try {
                CookieManager cm = CookieManager.getInstance();
                for (String sc : setCookies) {
                    if (sc == null) continue;
                    String first = sc.split(";")[0].trim();
                    if (first.startsWith("SESSDATA=") || first.startsWith("bili_jct=")
                            || first.startsWith("DedeUserID=") || first.startsWith("DedeUserID__ckMd5=")
                            || first.startsWith("sid=")) {
                        cm.setCookie("https://www.bilibili.com", first + "; Path=/");
                    }
                }
            } catch (Exception ignored) {
            }
        }

        /** 申请扫码登录二维码：data.url 为二维码内容，data.qrcode_key 用于轮询 */
        @JavascriptInterface
        public String qrGenerate() {
            return http("GET", "https://passport.bilibili.com/x/passport-login/web/qrcode/generate", null);
        }

        /** 轮询扫码状态：data.code 0=成功 86101=未扫码 86090=已扫码待确认 86038=已过期；成功时保存 Cookie */
        @JavascriptInterface
        public String qrPoll(String qrcodeKey) {
            try {
                String url = "https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key="
                        + java.net.URLEncoder.encode(qrcodeKey == null ? "" : qrcodeKey, "UTF-8");
                return http("GET", url, null);
            } catch (Exception e) {
                return "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            }
        }

        /** 申请人机验证参数（极验 gt/challenge 与登录 token） */
        @JavascriptInterface
        public String captcha() {
            return http("GET", "https://passport.bilibili.com/x/passport-login/captcha?source=main_web", null);
        }

        /** 获取 RSA 公钥与盐（密码需加密为 RSA(hash + 密码)） */
        @JavascriptInterface
        public String publicKey() {
            return http("GET", "https://passport.bilibili.com/x/passport-login/web/key", null);
        }

        /** 密码 RSA 加密：返回 Base64 密文；失败返回 ERR:xxx */
        @JavascriptInterface
        public String rsaEncrypt(String text, String pemKey) {
            try {
                String base64 = pemKey
                        .replace("-----BEGIN PUBLIC KEY-----", "")
                        .replace("-----END PUBLIC KEY-----", "")
                        .replaceAll("\\s", "");
                byte[] keyBytes = Base64.decode(base64, Base64.DEFAULT);
                PublicKey pk = KeyFactory.getInstance("RSA")
                        .generatePublic(new X509EncodedKeySpec(keyBytes));
                Cipher cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
                cipher.init(Cipher.ENCRYPT_MODE, pk);
                byte[] out = cipher.doFinal((text == null ? "" : text).getBytes(StandardCharsets.UTF_8));
                return Base64.encodeToString(out, Base64.NO_WRAP);
            } catch (Throwable e) {
                return "ERR:" + e.getMessage();
            }
        }

        /** 账号密码登录（表单已由页面编码）：成功时响应 Set-Cookie 带登录态 */
        @JavascriptInterface
        public String passwordLogin(String form) {
            return http("POST", "https://passport.bilibili.com/x/passport-login/web/login", form == null ? "" : form);
        }

        /** 发送短信验证码（需先通过极验）：成功返回 data.captcha_key */
        @JavascriptInterface
        public String smsSend(String form) {
            return http("POST", "https://passport.bilibili.com/x/passport-login/web/sms/send", form == null ? "" : form);
        }

        /** 短信验证码登录：成功时响应 Set-Cookie 带登录态 */
        @JavascriptInterface
        public String smsLogin(String form) {
            return http("POST", "https://passport.bilibili.com/x/passport-login/web/login/sms", form == null ? "" : form);
        }

        /** 登录成功，关闭登录弹窗（触发 onDismiss 里保存 Cookie 并拉取登录状态） */
        @JavascriptInterface
        public void finish() {
            runOnUiThread(() -> {
                if (biliLoginDialog != null) biliLoginDialog.dismiss();
            });
        }
    }

    /** 从 Cookie 字符串中取某个 Cookie 的值（不存在返回空串） */
    private static String cookieValue(String cookie, String name) {
        if (cookie == null || cookie.isEmpty()) return "";
        String prefix = name + "=";
        for (String part : cookie.split(";")) {
            String p = part.trim();
            if (p.startsWith(prefix)) return p.substring(prefix.length());
        }
        return "";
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
