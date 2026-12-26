package com.bilinote.android;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/** 自己写的轻量 HTTP 工具：发请求、收文本、把文件边下边存，只用系统自带的类，不引第三方库 */
public class HttpClient {

    public static class Response {
        public int status = 0;
        public String body = "";
        public String error = "";
        public String finalUrl = "";
        public Map<String, String> headers = new LinkedHashMap<>();
        public List<String> setCookies = new ArrayList<>();

        public boolean ok() {
            return status >= 200 && status < 300 && (error == null || error.isEmpty());
        }
    }

    public static Response request(String method, String url, Map<String, String> headers, byte[] body, int timeoutMs) {
        Response res = new Response();
        HttpURLConnection conn = null;
        try {
            URL u = new URL(url);
            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(Math.min(timeoutMs, 30000));
            conn.setReadTimeout(timeoutMs);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Accept-Encoding", "identity");
            if (headers != null) {
                for (Map.Entry<String, String> e : headers.entrySet()) {
                    if (e.getValue() != null) conn.setRequestProperty(e.getKey(), e.getValue());
                }
            }
            if (body != null) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body);
                }
            }
            res.status = conn.getResponseCode();
            res.finalUrl = conn.getURL().toString();
            for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                if (e.getKey() == null) continue;
                String key = e.getKey().toLowerCase(Locale.ROOT);
                List<String> values = e.getValue();
                if (values == null || values.isEmpty()) continue;
                res.headers.put(key, values.get(0));
                if (key.equals("set-cookie")) {
                    res.setCookies.addAll(values);
                }
            }
            InputStream is = res.status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] raw = is == null ? new byte[0] : readAll(is);
            String enc = res.headers.get("content-encoding");
            if (enc != null && enc.toLowerCase(Locale.ROOT).contains("gzip")
                    && raw.length >= 2 && (raw[0] & 0xff) == 0x1f && (raw[1] & 0xff) == 0x8b) {
                try (GZIPInputStream gz = new GZIPInputStream(new ByteArrayInputStream(raw))) {
                    raw = readAll(gz);
                }
            }
            res.body = new String(raw, StandardCharsets.UTF_8);
            return res;
        } catch (Exception e) {
            res.status = 0;
            res.error = e.getMessage() == null ? e.toString() : e.getMessage();
            return res;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static Response get(String url, Map<String, String> headers, int timeoutMs) {
        return request("GET", url, headers, null, timeoutMs);
    }

    public static Response postJson(String url, Map<String, String> headers, String json, int timeoutMs) {
        return request("POST", url, headers, json == null ? null : json.getBytes(StandardCharsets.UTF_8), timeoutMs);
    }

    public static byte[] readAll(InputStream is) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        return bos.toByteArray();
    }

    /** 边下边写进文件，重定向自己追（最多跳 6 次），返回一共下了多少字节 */
    public static long downloadToFile(String url, Map<String, String> headers, File target, int timeoutMs) throws IOException {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = null;
            try {
                URL u = new URL(current);
                conn = (HttpURLConnection) u.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(Math.max(timeoutMs, 60000));
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("Accept-Encoding", "identity");
                if (headers != null) {
                    for (Map.Entry<String, String> e : headers.entrySet()) {
                        if (e.getValue() != null) conn.setRequestProperty(e.getKey(), e.getValue());
                    }
                }
                int status = conn.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) throw new IOException("重定向缺少 Location");
                    current = new URL(new URL(current), loc).toString();
                    continue;
                }
                if (status != 200 && status != 206) {
                    InputStream err = conn.getErrorStream();
                    String detail = "";
                    if (err != null) {
                        try {
                            detail = new String(readAll(err), StandardCharsets.UTF_8);
                        } catch (Exception ignored) {
                        }
                    }
                    throw new IOException("下载失败 HTTP " + status + (detail.isEmpty() ? "" : (" " + detail.substring(0, Math.min(120, detail.length())))));
                }
                File parent = target.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                File tmp = new File(target.getAbsolutePath() + ".part");
                long total = 0;
                try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[32768];
                    int n;
                    while ((n = is.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                        total += n;
                    }
                }
                if (target.exists()) target.delete();
                if (!tmp.renameTo(target)) {
                    // 直接改名失败（比如跨存储区）就老实复制一份过去
                    try (InputStream in = new java.io.FileInputStream(tmp); FileOutputStream out = new FileOutputStream(target)) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    }
                    tmp.delete();
                }
                return total;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw new IOException("重定向次数过多");
    }
}
