package com.bilinote.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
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
 * 哔哩笔记安卓独立版的主界面：
 * - 界面：前端页面打包在 assets/m 里，用虚拟的 https 域名从本地读，不连任何远程前端/后端
 * - 功能：B 站解析下载、抽帧、云转写都用 Java 在手机上做；大模型请求走原生 HTTP 桥，直接发给用户自己配的服务
 * - 用户的 API Key 等设置存在 WebView 的本地存储里，属于应用私有数据
 */
public class MainActivity extends Activity {

    private static final String TAG = "BiliNote";
    private static final String LOCAL_HOST = "appassets.androidplatform.net";
    private static final String LOCAL_URL = "https://" + LOCAL_HOST + "/m/";
    private static final String UA_SUFFIX = " BiliNoteAndroid/2.0";
    // 状态栏 / 底部手势条跟着网页主题走，颜色记下来下次启动直接沿用
    private static final String UI_PREFS = "bilinote_ui";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_NOTIFICATIONS = 1002;
    // 当前 App 是不是在前台：回到后台时每完成一个任务弹系统通知，前台不弹
    private static volatile boolean appForeground = false;
    // 当前界面实例：保活停了用它把网页暂停回去
    private static volatile MainActivity instance = null;

    /** 给 TaskNotifier 用：App 现在是不是在前台 */
    public static boolean isAppForeground() {
        return appForeground;
    }

    /** 保活停了：还在后台就把网页暂停回去，省电 */
    static void onKeepAliveStopped() {
        final MainActivity act = instance;
        if (act == null || appForeground) return;
        act.runOnUiThread(() -> {
            if (!appForeground && !KeepAliveService.isRunning() && act.webView != null) {
                act.webView.onPause();
            }
        });
    }

    /**
     * 保活期间，窗口被切到看不见也不告诉内核。
     * 不然网页变 hidden 约 1 分钟会被内核冻结，计时器、保存结果全卡住，任务停在最后一步等回前台才继续。
     */
    private class KeepAliveWebView extends WebView {
        KeepAliveWebView(Context context) {
            super(context);
        }

        @Override
        protected void onWindowVisibilityChanged(int visibility) {
            if (visibility != View.VISIBLE && KeepAliveService.isRunning()) return;
            super.onWindowVisibilityChanged(visibility);
        }
    }

    private WebView webView;
    private FrameLayout root;
    private boolean darkTheme = false;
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

        SharedPreferences uiPrefs = getSharedPreferences(UI_PREFS, MODE_PRIVATE);
        darkTheme = uiPrefs.getBoolean("dark", false);
        int statusColor = uiPrefs.getInt("status_color", Color.parseColor(darkTheme ? "#10131C" : "#FAF8FF"));
        int navColor = uiPrefs.getInt("nav_color", Color.parseColor(darkTheme ? "#1C1F29" : "#ECEDFB"));
        applySystemBars(statusColor, navColor, darkTheme);

        root = new FrameLayout(this);
        root.setBackgroundColor(statusColor);

        webView = new KeepAliveWebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        // 禁止缩放：双指缩放、缩放按钮、系统字体大小都别影响页面排版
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
        instance = this;
        TaskNotifier.ensureChannel(this);
        // 内置模型版：启动就在后台把包里的语音模型解压出来（普通版没带模型，什么都不做）
        try {
            LocalAsr.prepareBundled(this);
        } catch (Throwable ignored) {
        }
        // TinyASR 中文包是默认内置的本地转写引擎，启动时顺手解压好，第一次转写不用等
        try {
            TinyAsr.prepareBundled(this);
        } catch (Throwable ignored) {
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
        }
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

    /** 把状态栏和底部系统条的颜色、图标明暗一起设好，让它们和页面背景连成一片 */
    private void applySystemBars(int statusColor, int navColor, boolean dark) {
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(statusColor);
        window.setNavigationBarColor(navColor);
        // 关掉系统自带的半透明遮罩，不然深色底部还会蒙一层灰
        window.setStatusBarContrastEnforced(false);
        window.setNavigationBarContrastEnforced(false);
        int flags = window.getDecorView().getSystemUiVisibility();
        flags |= View.SYSTEM_UI_FLAG_LAYOUT_STABLE;
        if (dark) {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        } else {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        window.getDecorView().setSystemUiVisibility(flags);
        if (root != null) root.setBackgroundColor(statusColor);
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
        box.setBackgroundColor(Color.parseColor(darkTheme ? "#10131C" : "#FAF8FF"));
        box.setClickable(true);

        TextView title = new TextView(this);
        title.setText("页面加载失败");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTextColor(Color.parseColor(darkTheme ? "#E0E2EF" : "#1B1B1F"));
        title.setGravity(Gravity.CENTER);
        box.addView(title);

        errorText = new TextView(this);
        errorText.setText("请点击重试重新加载应用界面。");
        errorText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        errorText.setTextColor(Color.parseColor(darkTheme ? "#C3C6D6" : "#5D5E66"));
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

    /* ---------- 拦截虚拟域名，从本地 assets 里取页面和资源 ---------- */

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
            // 自己写的手机版登录页（assets/bili-login），只给登录弹窗里的 WebView 用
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
                // 前端是单页应用，/m/settings/models 这种没扩展名的路径一律返回 index.html，交给前端路由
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
        // 返回键交给页面脚本按「层级」处理，不走浏览器历史后退：
        // 脚本返回 handled 表示它自己处理了（关弹层、退出多选、回上一级）；返回 exit 表示已在最外层，直接退出 App
        webView.evaluateJavascript(
                "(function(){try{return window.__bilinoteBack?window.__bilinoteBack():'legacy'}catch(e){return 'legacy'}})()",
                value -> {
                    String v = value == null ? "" : value.replace("\"", "");
                    if ("handled".equals(v)) return;
                    if ("exit".equals(v)) {
                        finish();
                        return;
                    }
                    // 页面没给处理函数时的老办法：能后退就按历史后退，不能就退出
                    if (webView != null && webView.canGoBack()) webView.goBack();
                    else finish();
                });
    }

    @Override
    protected void onResume() {
        super.onResume();
        appForeground = true;
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        super.onPause();
        appForeground = false;
        // 保活时别暂停网页、也别让它知道窗口不见了（见 KeepAliveWebView），否则约 1 分钟被冻结，任务卡在最后一步
        if (webView != null && !KeepAliveService.isRunning()) webView.onPause();
    }

    @Override
    protected void onDestroy() {
        if (instance == this) instance = null;
        // 界面没了网页也没了，保活一起停，别留孤儿通知
        KeepAliveService.stop(this);
        executor.shutdownNow();
        if (webView != null) {
            webView.removeJavascriptInterface("BiliNoteAndroid");
            webView.destroy();
        }
        super.onDestroy();
    }

    /* ---------- 给前端页面调用的 JS 桥 ---------- */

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
     * 弹出登录窗口，里面加载自己写的登录页（assets/bili-login/login.html）。
     * 页面默认是短信登录，也能切到密码登录或扫码登录，背后调的都是 B 站官方新版接口；
     * 密码和短信登录要先过极验人机验证（gt.js 弹窗，270px 宽，手机上放得下）。
     * 页面通过 {@link BiliLoginBridge} 原生桥发请求、保存登录 Cookie，登录成功后调 finish() 关掉弹窗。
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
        // 不改 UA，留着 WebView 默认的安卓手机 UA，登录页才会按手机宽度排版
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
                // 登录页里点任何链接都不跳转，免得手滑点出去离开登录流程
                return true;
            }
        });
        loginView.loadUrl(LOGIN_URL);

        // 自己搭个顶部栏：左边标题，右边关闭按钮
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

        // 登录成功就自动关窗：每秒看一眼 WebView 的 Cookie，SESSDATA 出现了、而且和打开弹窗前不一样，就关
        // 不能拿整串 Cookie 去比：页面一加载就会写 buvid3 之类的无关 Cookie，已经登录的人会被误判成刚登录成功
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
     * 登录页专用的原生桥（页面用 BiliLoginAndroid.xxx 直接同步调用，方法跑在 WebView 的 JavaBridge 线程上）：
     * - 请求由原生代码调 B 站新版接口，不走页面 fetch，就没有跨域问题
     * - 从响应的 Set-Cookie 里认出登录 Cookie，存两份：自己的偏好存储和 WebView 的 CookieManager
     * - 顺手帮页面把密码做 RSA 加密（hash + 密码，PKCS#1 v1.5，结果转 Base64）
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

        /** 要一张扫码登录的二维码：data.url 是二维码内容，data.qrcode_key 是后面查状态的凭据 */
        @JavascriptInterface
        public String qrGenerate() {
            return http("GET", "https://passport.bilibili.com/x/passport-login/web/qrcode/generate", null);
        }

        /** 查扫码到哪一步了：data.code 0=成功，86101=还没扫，86090=扫了等确认，86038=二维码过期；成功时顺手存 Cookie */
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

        /** 取人机验证要用的参数（极验的 gt、challenge 和登录 token） */
        @JavascriptInterface
        public String captcha() {
            return http("GET", "https://passport.bilibili.com/x/passport-login/captcha?source=main_web", null);
        }

        /** 取 RSA 公钥和盐（hash），密码要先拼成 hash+密码 再做 RSA 加密 */
        @JavascriptInterface
        public String publicKey() {
            return http("GET", "https://passport.bilibili.com/x/passport-login/web/key", null);
        }

        /** 用 RSA 公钥加密传进来的文本，返回 Base64 密文；失败返回 ERR:错误原因 */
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

        /** 账号密码登录，表单页面已经拼好了；成功的话响应头 Set-Cookie 里就带着登录态 */
        @JavascriptInterface
        public String passwordLogin(String form) {
            return http("POST", "https://passport.bilibili.com/x/passport-login/web/login", form == null ? "" : form);
        }

        /** 发短信验证码（得先过极验），成功后返回的 data.captcha_key 登录时要用 */
        @JavascriptInterface
        public String smsSend(String form) {
            return http("POST", "https://passport.bilibili.com/x/passport-login/web/sms/send", form == null ? "" : form);
        }

        /** 用手机号和短信验证码登录，成功时响应头 Set-Cookie 里带着登录态 */
        @JavascriptInterface
        public String smsLogin(String form) {
            return http("POST", "https://passport.bilibili.com/x/passport-login/web/login/sms", form == null ? "" : form);
        }

        /** 登录成功了，关掉登录弹窗（关闭时会自动存 Cookie 并重新查登录状态） */
        @JavascriptInterface
        public void finish() {
            runOnUiThread(() -> {
                if (biliLoginDialog != null) biliLoginDialog.dismiss();
            });
        }
    }

    /** 从 Cookie 字符串里取某一项的值，没有就返回空字符串 */
    private static String cookieValue(String cookie, String name) {
        if (cookie == null || cookie.isEmpty()) return "";
        String prefix = name + "=";
        for (String part : cookie.split(";")) {
            String p = part.trim();
            if (p.startsWith(prefix)) return p.substring(prefix.length());
        }
        return "";
    }

    private void copyToClipboard(final String text) {
        runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("哔哩笔记", text));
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
        if (cleaned.isEmpty()) cleaned = "哔哩笔记_" + System.currentTimeMillis();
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
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/哔哩笔记");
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
            return "ok:" + item;
        } catch (Exception e) {
            return "error:" + e.getMessage();
        }
    }

    private class BiliNoteBridge {
        @JavascriptInterface
        public boolean isStandalone() {
            return true;
        }

        /** 网页切主题 / 换页面时调一下，把状态栏和底部系统条的颜色同步过来 */
        @JavascriptInterface
        public void setSystemBars(final String statusColorHex, final String navColorHex, final boolean dark) {
            runOnUiThread(() -> {
                try {
                    int status = Color.parseColor(statusColorHex);
                    int nav = Color.parseColor(navColorHex);
                    darkTheme = dark;
                    applySystemBars(status, nav, dark);
                    getSharedPreferences(UI_PREFS, MODE_PRIVATE).edit()
                            .putBoolean("dark", dark)
                            .putInt("status_color", status)
                            .putInt("nav_color", nav)
                            .apply();
                } catch (Exception ignored) {
                }
            });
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

        /**
         * 「在其它应用中打开」：把笔记正文写成缓存里的 .md 文件，再以文件（content:// 临时授权）
         * 的形式交给系统「打开方式」，让用户选编辑器、备忘录等应用打开原笔记文件。
         * 返回 ok / error:empty / error:xxx。
         */
        @JavascriptInterface
        public String shareNoteFile(final String filename, final String base64) {
            if (base64 == null || base64.isEmpty()) return "error:empty";
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                File shareDir = new File(getCacheDir(), "notes");
                if (!shareDir.exists() && !shareDir.mkdirs()) return "error:dir_failed";
                // 只保留最近 5 个分享文件，避免缓存越攒越多
                File[] olds = shareDir.listFiles();
                if (olds != null) {
                    java.util.Arrays.sort(olds, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                    for (int i = 5; i < olds.length; i++) olds[i].delete();
                }
                String name = sanitizeFileName(filename == null || filename.isEmpty() ? "note" : filename);
                boolean isZip = name.toLowerCase().endsWith(".zip");
                boolean isXmind = name.toLowerCase().endsWith(".xmind");
                if (!name.toLowerCase().endsWith(".md") && !isZip && !isXmind) name = name + ".md";
                if (name.length() > 80) {
                    String ext = isXmind ? ".xmind" : (isZip ? ".zip" : ".md");
                    name = name.substring(0, 80 - ext.length()) + ext;
                }
                File f = new File(shareDir, name);
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                    out.write(bytes);
                    out.flush();
                }
                Uri uri = Uri.parse("content://" + NoteFileProvider.AUTHORITY + "/notes/" + Uri.encode(f.getName()));
                final Intent send = new Intent(Intent.ACTION_SEND);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                // 同时声明 markdown / 纯文本两种类型：只标 text/markdown 会把面板筛得很窄，
                // 只收纯文本的编辑器、蓝牙之类的应用都会被漏掉；
                // ZIP / XMind 这类二进制则声明对应的打包类型，方便文件类和导图应用认领
                send.setType("*/*");
                String[] extraMimes;
                if (isXmind) {
                    extraMimes = new String[]{"application/octet-stream", "application/xmind", "application/vnd.xmind.workbook"};
                } else if (isZip) {
                    extraMimes = new String[]{"application/zip", "application/octet-stream"};
                } else {
                    extraMimes = new String[]{"text/markdown", "text/plain"};
                }
                send.putExtra(Intent.EXTRA_MIME_TYPES, extraMimes);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> {
                    try {
                        startActivity(Intent.createChooser(send, "在其它应用中打开"));
                    } catch (Exception e) {
                        Log.e(TAG, "share file failed", e);
                    }
                });
                return "ok";
            } catch (Exception e) {
                return "error:" + e.getMessage();
            }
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
