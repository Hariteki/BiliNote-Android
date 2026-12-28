package com.bilinote.android;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/** 前端要用的原生功能都从这里分发：在后台线程里跑，结果统一包成 JSON 字符串返回 */
public class NativeEngine {

    public static String handle(Context ctx, String action, JSONObject args) throws Exception {
        if (action == null) throw new IllegalArgumentException("未知操作");
        switch (action) {
            case "http":
                return actionHttp(args);
            case "biliFetchInfo":
                return actionBiliFetchInfo(ctx, args);
            case "biliDownloadAudio":
                return actionBiliDownloadAudio(ctx, args);
            case "biliDownloadVideo":
                return actionBiliDownloadVideo(ctx, args);
            case "extractAudio":
                return actionExtractAudio(args);
            case "extractFrames":
                return actionExtractFrames(args);
            case "transcribe":
                return actionTranscribe(ctx, args);
            case "localAsrStatus":
                return LocalAsr.status(ctx).toString();
            case "localAsrDownload":
                return LocalAsr.startDownload(ctx).toString();
            case "localAsrDelete":
                return LocalAsr.deleteModel(ctx).toString();
            case "tinyAsrStatus":
                return TinyAsr.status(ctx).toString();
            case "notifyTaskFinished":
                return actionNotifyTaskFinished(ctx, args);
            case "keepAliveStart":
                return actionKeepAliveStart(ctx, args);
            case "keepAliveStop":
                KeepAliveService.stop(ctx);
                return "{\"running\":false}";
            case "keepAliveStatus":
                return actionKeepAliveStatus(ctx);
            case "requestIgnoreBattery":
                return actionRequestIgnoreBattery(ctx);
            case "extractScreenshot":
                return actionExtractScreenshot(args);
            case "biliFavFolders":
                return BiliApi.getFavFolders(ctx).toString();
            case "biliFavVideos":
                return actionBiliFavVideos(ctx, args);
            case "biliLoginState":
                return BiliApi.fetchLoginState(ctx).toString();
            case "biliLogout":
                return BiliApi.logout(ctx).toString();
            default:
                throw new IllegalArgumentException("不支持的原生操作：" + action);
        }
    }

    private static Map<String, String> readHeaders(JSONObject obj) throws Exception {
        Map<String, String> map = new LinkedHashMap<>();
        if (obj == null) return map;
        Iterator<String> keys = obj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            map.put(k, obj.optString(k, ""));
        }
        return map;
    }

    private static String actionHttp(JSONObject args) throws Exception {
        String method = args.optString("method", "GET").toUpperCase();
        String url = args.optString("url", "");
        String body = args.optString("body", "");
        int timeoutMs = args.optInt("timeoutMs", 120000);
        Map<String, String> headers = readHeaders(args.optJSONObject("headers"));
        if (!headers.containsKey("Accept-Encoding")) headers.put("Accept-Encoding", "identity");
        byte[] bodyBytes = null;
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            bodyBytes = body == null ? new byte[0] : body.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        }
        HttpClient.Response res = HttpClient.request(method, url, headers, bodyBytes, timeoutMs);
        JSONObject out = new JSONObject();
        out.put("status", res.status);
        out.put("body", res.body == null ? "" : res.body);
        out.put("error", res.error == null ? "" : res.error);
        return out.toString();
    }

    private static File ensureCacheDir(Context ctx) {
        File dir = new File(ctx.getCacheDir(), "bilinote");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static String actionBiliFetchInfo(Context ctx, JSONObject args) throws Exception {
        String url = args.optString("url", "");
        JSONObject result = BiliApi.fetchInfo(ctx, url);
        return result.toString();
    }

    private static String actionBiliDownloadAudio(Context ctx, JSONObject args) throws Exception {
        String bvid = args.optString("bvid", "");
        long cid = args.optLong("cid", 0);
        File cacheDir = ensureCacheDir(ctx);
        File audio;
        try {
            audio = BiliApi.downloadAudio(ctx, bvid, cid, cacheDir);
        } catch (Exception audioErr) {
            // 单独的音频流拿不到时换个办法：把带画面的 MP4 下下来，再在手机上把音轨抠出来
            File video = BiliApi.downloadVideo(ctx, bvid, cid, cacheDir, 32);
            File out = new File(cacheDir, "bili_" + bvid + "_" + cid + "_audio_from_video.m4a");
            audio = MediaProc.extractAudioFromVideo(video.getAbsolutePath(), out);
        }
        JSONObject out = new JSONObject();
        out.put("path", audio.getAbsolutePath());
        out.put("size", audio.length());
        return out.toString();
    }

    private static String actionBiliDownloadVideo(Context ctx, JSONObject args) throws Exception {
        String bvid = args.optString("bvid", "");
        long cid = args.optLong("cid", 0);
        int qn = args.optInt("qn", 64);
        File cacheDir = ensureCacheDir(ctx);
        File video = BiliApi.downloadVideo(ctx, bvid, cid, cacheDir, qn);
        JSONObject out = new JSONObject();
        out.put("path", video.getAbsolutePath());
        out.put("size", video.length());
        return out.toString();
    }

    private static String actionExtractAudio(JSONObject args) throws Exception {
        String path = args.optString("path", "");
        File src = new File(path);
        if (!src.exists()) throw new IllegalArgumentException("视频文件不存在");
        String name = src.getName().replaceAll("\\.[^.]+$", "");
        File out = new File(src.getParentFile(), name + "_audio.m4a");
        File audio = MediaProc.extractAudioFromVideo(path, out);
        JSONObject result = new JSONObject();
        result.put("path", audio.getAbsolutePath());
        result.put("size", audio.length());
        return result.toString();
    }

    private static String actionExtractFrames(JSONObject args) throws Exception {
        String path = args.optString("path", "");
        int interval = args.optInt("interval", 6);
        int cols = args.optInt("cols", 2);
        int rows = args.optInt("rows", 2);
        JSONArray images = MediaProc.extractFrames(path, interval, cols, rows);
        JSONObject out = new JSONObject();
        out.put("images", images);
        return out.toString();
    }

    private static String actionTranscribe(Context ctx, JSONObject args) throws Exception {
        String type = args.optString("type", "bcut");
        String audioPath = args.optString("audioPath", "");
        // 本地转写走手机自己的引擎：tinyasr 是内置的轻量版，local 是 SenseVoice（可选下载）
        if ("tinyasr".equalsIgnoreCase(type)) {
            return TinyAsr.transcribe(ctx, audioPath).toString();
        }
        if ("local".equalsIgnoreCase(type)) {
            return LocalAsr.transcribe(ctx, audioPath).toString();
        }
        String groqKey = args.optString("groqApiKey", "");
        String openaiKey = args.optString("openaiApiKey", "");
        String openaiBase = args.optString("openaiBaseUrl", "");
        double duration = args.optDouble("durationSec", 0);
        JSONObject transcript = CloudAsr.transcribe(type, audioPath, groqKey, openaiKey, openaiBase, duration);
        return transcript.toString();
    }

    private static String actionNotifyTaskFinished(Context ctx, JSONObject args) throws Exception {
        String taskId = args.optString("taskId", "");
        String title = args.optString("title", "");
        boolean success = args.optBoolean("success", true);
        String message = args.optString("message", "");
        // 只有 App 在后台时才会真的弹通知，前台调用会被忽略
        boolean shown = TaskNotifier.notifyFinished(ctx, taskId, title, success, message);
        JSONObject out = new JSONObject();
        out.put("shown", shown);
        return out.toString();
    }

    private static String actionKeepAliveStart(Context ctx, JSONObject args) throws Exception {
        String title = args.optString("title", "");
        String heading = args.optString("heading", "");
        // 拉不起来也不崩，返回 ok=false
        boolean started = KeepAliveService.start(ctx, title, heading);
        JSONObject out = new JSONObject();
        out.put("ok", started);
        out.put("running", KeepAliveService.isRunning());
        return out.toString();
    }

    private static boolean isIgnoringBattery(Context ctx) {
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        } catch (Throwable e) {
            return false;
        }
    }

    private static boolean notificationsEnabled(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm != null && nm.areNotificationsEnabled();
        } catch (Throwable e) {
            return true;
        }
    }

    private static String actionKeepAliveStatus(Context ctx) throws Exception {
        JSONObject out = new JSONObject();
        out.put("running", KeepAliveService.isRunning());
        out.put("batteryWhitelisted", isIgnoringBattery(ctx));
        out.put("notifications", notificationsEnabled(ctx));
        out.put("foreground", MainActivity.isAppForeground());
        return out.toString();
    }

    private static String actionRequestIgnoreBattery(Context ctx) throws Exception {
        JSONObject out = new JSONObject();
        if (isIgnoringBattery(ctx)) {
            out.put("whitelisted", true);
            return out.toString();
        }
        boolean opened = false;
        try {
            // 系统弹窗：允许在后台运行吗
            Intent ask = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + ctx.getPackageName()));
            ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(ask);
            opened = true;
        } catch (Throwable ignored) {
        }
        if (!opened) {
            try {
                // 没有这个弹窗就打开电池优化列表
                Intent list = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                list.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(list);
                opened = true;
            } catch (Throwable ignored) {
            }
        }
        out.put("whitelisted", false);
        out.put("opened", opened);
        return out.toString();
    }

    private static String actionExtractScreenshot(JSONObject args) throws Exception {
        String path = args.optString("path", "");
        int timestamp = args.optInt("timestamp", 0);
        String image = MediaProc.extractScreenshot(path, timestamp);
        JSONObject out = new JSONObject();
        out.put("image", image);
        return out.toString();
    }

    private static String actionBiliFavVideos(Context ctx, JSONObject args) throws Exception {
        long mediaId = args.optLong("mediaId", 0);
        int page = args.optInt("page", 1);
        return BiliApi.getFavVideos(ctx, mediaId, page).toString();
    }
}
