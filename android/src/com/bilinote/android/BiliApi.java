package com.bilinote.android;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 在手机上直接调 B 站接口，不经过自己的服务器：
 * - 查视频信息、抓字幕（接口要 WBI 签名，下面自己算）
 * - 下载纯音频流（DASH m4a）或带画面的 MP4
 * - 存登录 Cookie，就是登录弹窗里拿到的那份
 */
public class BiliApi {

    public static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    private static final String PREFS = "bilinote_prefs";
    private static final String KEY_COOKIE = "bili_cookie";
    private static final String KEY_UNAME = "bili_uname";

    private static final int[] MIXIN_KEY_ENC_TAB = {
            46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
            27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
            37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
            22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52
    };

    private static String cachedMixinKey = "";
    private static long cachedMixinAt = 0;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String getCookie(Context ctx) {
        String c = prefs(ctx).getString(KEY_COOKIE, "");
        return c == null ? "" : c;
    }

    private static Map<String, String> parseCookie(String cookie) {
        Map<String, String> map = new LinkedHashMap<>();
        if (cookie == null) return map;
        for (String part : cookie.split(";")) {
            String p = part.trim();
            if (p.isEmpty()) continue;
            int idx = p.indexOf('=');
            if (idx > 0) map.put(p.substring(0, idx).trim(), p.substring(idx + 1).trim());
        }
        return map;
    }

    private static String joinCookie(Map<String, String> map) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : map.entrySet()) {
            if (e.getKey() == null || e.getKey().isEmpty()) continue;
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private static void saveCookieMap(Context ctx, Map<String, String> map) {
        prefs(ctx).edit().putString(KEY_COOKIE, joinCookie(map)).apply();
    }

    /** 把 WebView 里拿到的登录 Cookie 跟已经存的合并后保存 */
    public static void saveLoginCookie(Context ctx, String webViewCookie) {
        Map<String, String> map = parseCookie(getCookie(ctx));
        map.putAll(parseCookie(webViewCookie));
        saveCookieMap(ctx, map);
    }

    /** 把接口响应里的 Set-Cookie 合并进已保存的登录 Cookie（登录弹窗的原生桥用） */
    public static void mergeSetCookies(Context ctx, List<String> setCookies) {
        if (setCookies == null || setCookies.isEmpty()) return;
        Map<String, String> map = parseCookie(getCookie(ctx));
        boolean changed = false;
        for (String sc : setCookies) {
            if (sc == null) continue;
            String first = sc.split(";")[0].trim();
            int idx = first.indexOf('=');
            if (idx > 0) {
                String k = first.substring(0, idx).trim();
                String v = first.substring(idx + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) {
                    map.put(k, v);
                    changed = true;
                }
            }
        }
        if (changed) saveCookieMap(ctx, map);
    }

    public static Map<String, String> headers(Context ctx, String referer, boolean withCookie) {
        Map<String, String> h = new LinkedHashMap<>();
        h.put("User-Agent", UA);
        h.put("Referer", referer == null || referer.isEmpty() ? "https://www.bilibili.com/" : referer);
        h.put("Accept", "application/json, text/plain, */*");
        h.put("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
        if (withCookie) {
            String cookie = getCookie(ctx);
            if (!cookie.isEmpty()) h.put("Cookie", cookie);
        }
        return h;
    }

    public static void ensureGuestCookie(Context ctx) {
        Map<String, String> map = parseCookie(getCookie(ctx));
        if (map.containsKey("buvid3")) return;
        try {
            Map<String, String> h = headers(ctx, "https://www.bilibili.com/", false);
            HttpClient.Response res = HttpClient.get("https://www.bilibili.com/", h, 15000);
            mergeSetCookies(ctx, res.setCookies);
        } catch (Exception ignored) {
        }
    }

    private static String md5Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : digest) sb.append(String.format("%02x", b & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static String mixinKey(Context ctx) {
        long now = System.currentTimeMillis();
        if (!cachedMixinKey.isEmpty() && now - cachedMixinAt < 3600_000L) return cachedMixinKey;
        try {
            JSONObject json = getApiJson(
                    "https://api.bilibili.com/x/web-interface/nav",
                    headers(ctx, "https://www.bilibili.com/", true),
                    15000);
            JSONObject wbi = json.optJSONObject("data").optJSONObject("wbi_img");
            if (wbi == null) throw new IOException("无法获取 WBI 签名参数");
            String imgKey = fileKey(wbi.optString("img_url"));
            String subKey = fileKey(wbi.optString("sub_url"));
            String raw = imgKey + subKey;
            StringBuilder key = new StringBuilder();
            for (int i = 0; i < raw.length() && key.length() < 32; i++) {
                if (i < MIXIN_KEY_ENC_TAB.length) key.append(raw.charAt(MIXIN_KEY_ENC_TAB[i]));
            }
            cachedMixinKey = key.substring(0, Math.min(32, key.length()));
            cachedMixinAt = now;
            return cachedMixinKey;
        } catch (Exception e) {
            throw new RuntimeException("获取 WBI 签名参数失败：" + e.getMessage());
        }
    }

    /** 把 http 开头的图片地址换成 https，不然 https 页面里加载会被拦 */
    private static String httpsUrl(String url) {
        if (url == null) return "";
        if (url.startsWith("http://")) return "https://" + url.substring(7);
        return url;
    }

    private static String fileKey(String url) {
        if (url == null) return "";
        int slash = url.lastIndexOf('/');
        String name = slash >= 0 ? url.substring(slash + 1) : url;
        int dot = name.lastIndexOf('.');
        return dot >= 0 ? name.substring(0, dot) : name;
    }

    private static String signedQuery(Context ctx, Map<String, String> params) throws Exception {
        Map<String, String> all = new LinkedHashMap<>(params);
        all.put("wts", String.valueOf(System.currentTimeMillis() / 1000L));
        List<String> keys = new ArrayList<>(all.keySet());
        Collections.sort(keys);
        StringBuilder query = new StringBuilder();
        for (String k : keys) {
            String v = all.get(k);
            if (v == null) v = "";
            v = v.replaceAll("[!'()*]", "");
            if (query.length() > 0) query.append('&');
            query.append(URLEncoder.encode(k, "UTF-8"))
                    .append('=')
                    .append(URLEncoder.encode(v, "UTF-8").replace("+", "%20"));
        }
        String wRid = md5Hex(query.toString() + mixinKey(ctx));
        return query.append("&w_rid=").append(wRid).toString();
    }

    private static String joinUrl(String base, String query) {
        return base + (base.contains("?") ? "&" : "?") + query;
    }

    /** B 站接口偶尔返回空内容，自动重试两次（隔 1 秒）；还不行就抛出看得懂的提示 */
    private static JSONObject getApiJson(String url, Map<String, String> headers, int timeoutMs) throws Exception {
        for (int attempt = 0; attempt < 3; attempt++) {
            if (attempt > 0) Thread.sleep(1000);
            HttpClient.Response res = HttpClient.get(url, headers, timeoutMs);
            if (res.error != null && !res.error.isEmpty()) continue;
            String body = res.body == null ? "" : res.body.trim();
            if (body.isEmpty()) continue;
            try {
                return new JSONObject(body);
            } catch (Exception ignored) {
                // 返回的不是 JSON，也按失败重试
            }
        }
        throw new IOException("网络开小差了，请稍后重试");
    }

    private static final Pattern BV_PATTERN = Pattern.compile("BV[0-9A-Za-z]{10}");
    private static final Pattern AV_PATTERN = Pattern.compile("(?i)(?:^|/|video/)av(\\d+)");
    private static final Pattern P_PATTERN = Pattern.compile("[?&]p=(\\d+)");

    public static String normalizeInputUrl(String input) {
        String text = input == null ? "" : input.trim();
        Matcher urlMatcher = Pattern.compile("https?://[^\\s，,。；;、\"'<>]+").matcher(text);
        if (urlMatcher.find()) {
            return urlMatcher.group().replaceAll("[)\\]}】）]+$", "");
        }
        Matcher bv = BV_PATTERN.matcher(text);
        if (bv.find()) {
            String p = "";
            Matcher pm = P_PATTERN.matcher(text);
            if (pm.find()) p = "?p=" + pm.group(1);
            return "https://www.bilibili.com/video/" + bv.group() + p;
        }
        Matcher av = Pattern.compile("(?i)av(\\d+)").matcher(text);
        if (av.find()) {
            return "https://www.bilibili.com/video/av" + av.group(1);
        }
        return text;
    }

    public static String resolveShortUrl(Context ctx, String url) {
        String resolved = normalizeInputUrl(url);
        String lower = resolved.toLowerCase(Locale.ROOT);
        boolean isShort = lower.contains("b23.tv") || lower.contains("bili2233.cn");
        if (!isShort) return resolved;
        try {
            HttpClient.Response res = HttpClient.get(resolved, headers(ctx, "https://www.bilibili.com/", true), 15000);
            if (res.finalUrl != null && !res.finalUrl.isEmpty()) return res.finalUrl;
        } catch (Exception ignored) {
        }
        return resolved;
    }

    /** 查视频信息和字幕，有字幕就一起带上；链接、BV 号、av 号、分享文本都能认 */
    public static JSONObject fetchInfo(Context ctx, String input) throws Exception {
        ensureGuestCookie(ctx);
        String resolved = resolveShortUrl(ctx, input);
        String bvid = "";
        Matcher bvm = BV_PATTERN.matcher(resolved);
        if (bvm.find()) bvid = bvm.group();
        long aid = 0;
        if (bvid.isEmpty()) {
            Matcher avm = AV_PATTERN.matcher(resolved);
            if (avm.find()) aid = Long.parseLong(avm.group(1));
            if (aid == 0) {
                // 解析后的链接里没找到，可能用户贴的是分享文本，回原始输入里再找一次 BV 号
                Matcher bv2 = BV_PATTERN.matcher(input == null ? "" : input);
                if (bv2.find()) bvid = bv2.group();
            }
        }
        if (bvid.isEmpty() && aid == 0) throw new IllegalArgumentException("无法识别 BV 号或视频链接");

        Map<String, String> params = new LinkedHashMap<>();
        if (!bvid.isEmpty()) params.put("bvid", bvid);
        else params.put("aid", String.valueOf(aid));
        String viewUrl = joinUrl("https://api.bilibili.com/x/web-interface/view", buildSimpleQuery(params));
        JSONObject viewJson = getApiJson(viewUrl, headers(ctx, "https://www.bilibili.com/", true), 20000);
        if (viewJson.optInt("code", -1) != 0) {
            int viewCode = viewJson.optInt("code", -1);
            String viewMsg = viewJson.optString("message", "未知错误");
            // B 站对 404 返回的是接口黑话「啥都木有」，换成用户能看懂的说法
            if (viewCode == -404 || viewMsg.contains("啥都木有") || viewMsg.contains("啥木有")) {
                throw new IllegalStateException("获取视频信息失败：视频不存在、已被删除或不可见");
            }
            throw new IllegalStateException("获取视频信息失败：" + viewMsg);
        }
        JSONObject data = viewJson.getJSONObject("data");
        bvid = data.optString("bvid", bvid);
        JSONObject owner = data.optJSONObject("owner");

        int p = 1;
        Matcher pm = P_PATTERN.matcher(resolved);
        if (pm.find()) {
            try {
                p = Math.max(1, Integer.parseInt(pm.group(1)));
            } catch (Exception ignored) {
            }
        }
        long cid = data.optLong("cid", 0);
        JSONArray pages = data.optJSONArray("pages");
        if (pages != null && pages.length() > 0) {
            int idx = Math.min(p - 1, pages.length() - 1);
            JSONObject pageObj = pages.optJSONObject(idx);
            if (pageObj != null && pageObj.optLong("cid", 0) > 0) {
                if (idx != p - 1) p = idx + 1;
                cid = pageObj.optLong("cid", cid);
            }
        }
        if (cid <= 0) throw new IllegalStateException("未获取到视频 cid");

        JSONObject info = new JSONObject();
        info.put("bvid", bvid);
        info.put("aid", data.optLong("aid", aid));
        info.put("cid", cid);
        info.put("title", data.optString("title", "未命名视频"));
        info.put("desc", data.optString("desc", ""));
        info.put("owner", owner == null ? "" : owner.optString("name", ""));
        info.put("cover", httpsUrl(data.optString("pic", "")));
        info.put("duration", data.optInt("duration", 0));
        info.put("tname", data.optString("tname", ""));
        info.put("webpage_url", "https://www.bilibili.com/video/" + bvid + (p > 1 ? "?p=" + p : ""));

        JSONObject result = new JSONObject();
        result.put("info", info);
        JSONObject transcript = tryFetchSubtitle(ctx, bvid, cid);
        if (transcript != null) result.put("transcript", transcript);
        return result;
    }

    private static String buildSimpleQuery(Map<String, String> params) throws Exception {
        List<String> keys = new ArrayList<>(params.keySet());
        Collections.sort(keys);
        StringBuilder sb = new StringBuilder();
        for (String k : keys) {
            if (sb.length() > 0) sb.append('&');
            sb.append(URLEncoder.encode(k, "UTF-8")).append('=').append(URLEncoder.encode(params.get(k), "UTF-8"));
        }
        return sb.toString();
    }

    private static JSONObject tryFetchSubtitle(Context ctx, String bvid, long cid) {
        try {
            Map<String, String> params = new LinkedHashMap<>();
            params.put("bvid", bvid);
            params.put("cid", String.valueOf(cid));
            String query = signedQuery(ctx, params);
            String videoReferer = "https://www.bilibili.com/video/" + bvid;
            JSONObject json = getApiJson(
                    "https://api.bilibili.com/x/player/wbi/v2?" + query,
                    headers(ctx, videoReferer, true),
                    15000);
            if (json.optInt("code", -1) != 0) return null;
            JSONObject data = json.optJSONObject("data");
            if (data == null) return null;
            JSONObject subtitle = data.optJSONObject("subtitle");
            JSONArray subs = subtitle == null ? null : subtitle.optJSONArray("subtitles");
            if (subs == null || subs.length() == 0) return null;
            JSONObject chosen = null;
            // 挑字幕的顺序：先人工中文，再 AI 中文，再随便哪种中文，最后实在没有就拿第一条
            for (int i = 0; i < subs.length(); i++) {
                JSONObject s = subs.optJSONObject(i);
                if (s == null) continue;
                String lan = s.optString("lan", "").toLowerCase(Locale.ROOT);
                boolean isZh = lan.startsWith("zh") || lan.equals("ai-zh");
                if (isZh && s.optInt("ai_type", 0) == 0) {
                    chosen = s;
                    break;
                }
            }
            if (chosen == null) {
                for (int i = 0; i < subs.length(); i++) {
                    JSONObject s = subs.optJSONObject(i);
                    if (s == null) continue;
                    String lan = s.optString("lan", "").toLowerCase(Locale.ROOT);
                    if (lan.startsWith("zh") || lan.equals("ai-zh")) {
                        chosen = s;
                        break;
                    }
                }
            }
            if (chosen == null) chosen = subs.optJSONObject(0);
            if (chosen == null) return null;
            String subUrl = chosen.optString("subtitle_url", "");
            if (subUrl.isEmpty()) return null;
            if (subUrl.startsWith("//")) subUrl = "https:" + subUrl;
            JSONObject bodyJson = getApiJson(subUrl, headers(ctx, videoReferer, true), 15000);
            JSONArray body = bodyJson.optJSONArray("body");
            if (body == null || body.length() == 0) return null;
            JSONArray segments = new JSONArray();
            StringBuilder fullText = new StringBuilder();
            for (int i = 0; i < body.length(); i++) {
                JSONObject item = body.optJSONObject(i);
                if (item == null) continue;
                String text = item.optString("content", "").trim();
                if (text.isEmpty()) continue;
                JSONObject seg = new JSONObject();
                seg.put("start", item.optDouble("from", 0));
                seg.put("end", item.optDouble("to", 0));
                seg.put("text", text);
                segments.put(seg);
                if (fullText.length() > 0) fullText.append(' ');
                fullText.append(text);
            }
            if (segments.length() == 0) return null;
            JSONObject out = new JSONObject();
            out.put("language", chosen.optString("lan", "zh"));
            out.put("full_text", fullText.toString());
            out.put("segments", segments);
            JSONObject raw = new JSONObject();
            raw.put("source", "bilibili_subtitle");
            raw.put("lan", chosen.optString("lan", "zh"));
            raw.put("ai_type", chosen.optInt("ai_type", 0));
            out.put("raw", raw);
            return out;
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject fetchPlayurl(Context ctx, String bvid, long cid, int fnval, int qn) throws Exception {
        Map<String, String> params = new LinkedHashMap<>();
        params.put("bvid", bvid);
        params.put("cid", String.valueOf(cid));
        params.put("qn", String.valueOf(qn));
        params.put("fnval", String.valueOf(fnval));
        params.put("fourk", "1");
        String query = signedQuery(ctx, params);
        String referer = "https://www.bilibili.com/video/" + bvid;
        JSONObject json = getApiJson(
                "https://api.bilibili.com/x/player/wbi/playurl?" + query,
                headers(ctx, referer, true),
                20000);
        if (json.optInt("code", -1) != 0) {
            throw new IllegalStateException("获取播放地址失败：" + json.optString("message", "未知错误"));
        }
        JSONObject data = json.optJSONObject("data");
        if (data == null) throw new IllegalStateException("播放地址为空");
        return data;
    }

    /** 只下载音频流存成 m4a，文件小，专门给语音转写用；有多条就优先挑 mp4a 编码、码率最高的 */
    public static File downloadAudio(Context ctx, String bvid, long cid, File cacheDir) throws Exception {
        JSONObject data = fetchPlayurl(ctx, bvid, cid, 16, 64);
        JSONObject dash = data.optJSONObject("dash");
        if (dash == null) throw new IllegalStateException("该视频没有 DASH 音频流");
        JSONArray audios = dash.optJSONArray("audio");
        if (audios == null || audios.length() == 0) throw new IllegalStateException("NO_AUDIO_TRACK:未找到可用音频流");
        JSONObject best = null;
        long bestScore = -1;
        for (int i = 0; i < audios.length(); i++) {
            JSONObject a = audios.optJSONObject(i);
            if (a == null) continue;
            long bw = a.optLong("bandwidth", 0);
            String codecs = a.optString("codecs", "");
            long score = (codecs.startsWith("mp4a") ? 10_000_000L : 0L) + bw;
            if (score > bestScore) {
                bestScore = score;
                best = a;
            }
        }
        if (best == null) throw new IllegalStateException("NO_AUDIO_TRACK:未找到可用音频流");
        List<String> urls = new ArrayList<>();
        urls.add(best.optString("baseUrl", best.optString("base_url", "")));
        JSONArray backups = best.optJSONArray("backupUrl");
        if (backups == null) backups = best.optJSONArray("backup_url");
        if (backups != null) {
            for (int i = 0; i < backups.length(); i++) {
                String u = backups.optString(i, "");
                if (!u.isEmpty()) urls.add(u);
            }
        }
        File target = new File(cacheDir, "bili_" + bvid + "_" + cid + "_audio.m4a");
        String referer = "https://www.bilibili.com/video/" + bvid;
        String lastError = "音频下载失败";
        for (String u : urls) {
            if (u == null || u.isEmpty()) continue;
            try {
                long size = HttpClient.downloadToFile(u, headers(ctx, referer, true), target, 60000);
                if (size > 1000) return target;
                lastError = "下载内容过小";
            } catch (Exception e) {
                lastError = e.getMessage();
            }
        }
        throw new IOException(lastError);
    }

    /** 下载画面和声音都在一起的 MP4，用来抽帧或者抠出音轨；分段的话依次下完再拼成一个文件 */
    public static File downloadVideo(Context ctx, String bvid, long cid, File cacheDir, int qn) throws Exception {
        JSONObject data = fetchPlayurl(ctx, bvid, cid, 1, qn);
        JSONArray durl = data.optJSONArray("durl");
        if (durl == null || durl.length() == 0) {
            // 接口没给 durl（只有画面和声音分开的 DASH 流）就凑不出完整 MP4，直接报错说明白
            throw new IllegalStateException("未获取到可用的 MP4 视频流");
        }
        File target = new File(cacheDir, "bili_" + bvid + "_" + cid + "_video.mp4");
        File tmp = new File(cacheDir, "bili_" + bvid + "_" + cid + "_seg.tmp");
        String referer = "https://www.bilibili.com/video/" + bvid;
        boolean first = true;
        for (int i = 0; i < durl.length(); i++) {
            JSONObject seg = durl.optJSONObject(i);
            if (seg == null) continue;
            String url = seg.optString("url", "");
            if (url.isEmpty()) continue;
            if (first) {
                HttpClient.downloadToFile(url, headers(ctx, referer, true), target, 120000);
                first = false;
            } else {
                HttpClient.downloadToFile(url, headers(ctx, referer, true), tmp, 120000);
                try (InputStream in = new java.io.FileInputStream(tmp);
                     FileOutputStream out = new FileOutputStream(target, true)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                tmp.delete();
            }
        }
        if (first || !target.exists() || target.length() < 1000) {
            throw new IOException("视频下载失败");
        }
        return target;
    }

    /* ---------- 收藏夹：得先登录，没登录拿不到 ---------- */

    /** 取当前登录用户自己建的收藏夹（默认收藏夹也在里面） */
    public static JSONObject getFavFolders(Context ctx) {
        JSONObject out = new JSONObject();
        try {
            ensureGuestCookie(ctx);
            JSONObject navJson = getApiJson(
                    "https://api.bilibili.com/x/web-interface/nav",
                    headers(ctx, "https://www.bilibili.com/", true),
                    15000);
            JSONObject navData = navJson.optJSONObject("data");
            boolean login = navData != null && navData.optBoolean("isLogin", false);
            if (!login) {
                out.put("loggedIn", false);
                return out;
            }
            long mid = navData.optLong("mid", 0);
            String uname = navData.optString("uname", "");
            prefs(ctx).edit().putString(KEY_UNAME, uname).apply();

            String url = "https://api.bilibili.com/x/v3/fav/folder/created/list-all"
                    + "?up_mid=" + mid + "&type=2&web_location=333.1387";
            JSONObject json = getApiJson(
                    url, headers(ctx, "https://space.bilibili.com/" + mid + "/favlist", true), 20000);
            if (json.optInt("code", -1) != 0) {
                out.put("loggedIn", true);
                out.put("uname", uname);
                out.put("mid", mid);
                out.put("folders", new JSONArray());
                out.put("error", json.optString("message", "获取收藏夹失败"));
                return out;
            }
            JSONObject data = json.optJSONObject("data");
            JSONArray list = data == null ? null : data.optJSONArray("list");
            JSONArray folders = new JSONArray();
            if (list != null) {
                for (int i = 0; i < list.length(); i++) {
                    JSONObject f = list.optJSONObject(i);
                    if (f == null) continue;
                    JSONObject item = new JSONObject();
                    item.put("id", f.optLong("id", 0));
                    item.put("fid", f.optLong("fid", 0));
                    item.put("title", f.optString("title", "未命名收藏夹"));
                    item.put("media_count", f.optInt("media_count", 0));
                    item.put("cover", httpsUrl(f.optString("cover", "")));
                    item.put("intro", f.optString("intro", ""));
                    int attr = f.optInt("attr", 0);
                    // attr 里值为 2 的那一位是 0，说明这是默认收藏夹
                    item.put("isDefault", (attr & 2) == 0);
                    folders.put(item);
                }
            }
            out.put("loggedIn", true);
            out.put("uname", uname);
            out.put("mid", mid);
            out.put("folders", folders);
            return out;
        } catch (Exception e) {
            try {
                out.put("loggedIn", false);
                out.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
            } catch (Exception ignored) {
            }
            return out;
        }
    }

    /** 取某个收藏夹里的视频，一页 20 条；失败时返回带 error 的结果，不往外抛异常 */
    public static JSONObject getFavVideos(Context ctx, long mediaId, int page) {
        JSONObject out = new JSONObject();
        try {
            int pn = Math.max(1, page);
            String url = "https://api.bilibili.com/x/v3/fav/resource/list"
                    + "?media_id=" + mediaId
                    + "&ps=20&pn=" + pn
                    + "&platform=web&type=0&tid=0&order=mtime";
            JSONObject json = getApiJson(
                    url, headers(ctx, "https://www.bilibili.com/", true), 20000);
            if (json.optInt("code", -1) != 0) {
                out.put("videos", new JSONArray());
                out.put("hasMore", false);
                out.put("error", json.optString("message", "获取收藏夹内容失败"));
                return out;
            }
            JSONObject data = json.optJSONObject("data");
            JSONArray medias = data == null ? null : data.optJSONArray("medias");
            JSONArray videos = new JSONArray();
            if (medias != null) {
                for (int i = 0; i < medias.length(); i++) {
                    JSONObject m = medias.optJSONObject(i);
                    if (m == null) continue;
                    String bvid = m.optString("bvid", m.optString("bv_id", ""));
                    if (bvid == null || bvid.isEmpty()) continue;
                    if (m.optInt("attr", 0) != 0) continue; // 已经失效的视频跳过
                    JSONObject v = new JSONObject();
                    v.put("bvid", bvid);
                    v.put("title", m.optString("title", bvid));
                    v.put("cover", httpsUrl(m.optString("cover", "")));
                    v.put("duration", m.optInt("duration", 0));
                    v.put("aid", m.optLong("id", 0));
                    JSONObject upper = m.optJSONObject("upper");
                    v.put("upper", upper == null ? "" : upper.optString("name", ""));
                    videos.put(v);
                }
            }
            boolean hasMore = data != null && data.optBoolean("has_more", false);
            out.put("videos", videos);
            out.put("hasMore", hasMore);
            return out;
        } catch (Exception e) {
            try {
                out.put("videos", new JSONArray());
                out.put("hasMore", false);
                String msg = e.getMessage();
                out.put("error", msg == null || msg.isEmpty() ? "获取收藏夹内容失败" : msg);
            } catch (Exception ignored) {
            }
            return out;
        }
    }

    /* ---------- 登录状态：查、刷新、退出 ---------- */

    public static JSONObject getCachedLoginState(Context ctx) {
        JSONObject out = new JSONObject();
        try {
            Map<String, String> map = parseCookie(getCookie(ctx));
            boolean hasSess = map.containsKey("SESSDATA") && !map.get("SESSDATA").isEmpty();
            String uname = prefs(ctx).getString(KEY_UNAME, "");
            out.put("loggedIn", hasSess);
            out.put("uname", hasSess ? (uname.isEmpty() ? "已登录" : uname) : "");
        } catch (Exception ignored) {
        }
        return out;
    }

    public static JSONObject fetchLoginState(Context ctx) {
        JSONObject out = new JSONObject();
        try {
            Map<String, String> map = parseCookie(getCookie(ctx));
            boolean hasSess = map.containsKey("SESSDATA") && !map.get("SESSDATA").isEmpty();
            if (!hasSess) {
                out.put("loggedIn", false);
                return out;
            }
            JSONObject json = getApiJson(
                    "https://api.bilibili.com/x/web-interface/nav",
                    headers(ctx, "https://www.bilibili.com/", true),
                    15000);
            JSONObject data = json.optJSONObject("data");
            boolean login = data != null && data.optBoolean("isLogin", false);
            String uname = data == null ? "" : data.optString("uname", "");
            if (login) {
                prefs(ctx).edit().putString(KEY_UNAME, uname).apply();
                out.put("loggedIn", true);
                out.put("uname", uname);
                out.put("mid", data.optLong("mid", 0));
            } else {
                out.put("loggedIn", false);
            }
        } catch (Exception e) {
            try {
                out.put("loggedIn", false);
                out.put("error", e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    public static JSONObject logout(Context ctx) {
        prefs(ctx).edit().remove(KEY_COOKIE).remove(KEY_UNAME).apply();
        JSONObject out = new JSONObject();
        try {
            out.put("loggedIn", false);
        } catch (Exception ignored2) {
        }
        return out;
    }
}
