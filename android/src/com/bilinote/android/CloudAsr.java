package com.bilinote.android;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 云端语音转写直连（在手机本地调用，无需自建后端）：
 * - bcut：必剪在线接口（免费，无需 Key）
 * - openai：OpenAI 语音转写（复用用户 OpenAI API Key，gpt-transcribe，单文件 25MB）
 * - groq：Groq whisper-large-v3-turbo（用户自带 API Key）
 */
public class CloudAsr {

    public static JSONObject transcribe(
            String type,
            String audioPath,
            String groqApiKey,
            String openaiApiKey,
            String openaiBaseUrl,
            double durationSec) throws Exception {
        String t = type == null ? "bcut" : type.trim().toLowerCase(Locale.ROOT);
        if ("bcut".equals(t)) return bcut(audioPath);
        if ("openai".equals(t)) return openai(audioPath, openaiApiKey, openaiBaseUrl, durationSec);
        if ("groq".equals(t)) return groq(audioPath, groqApiKey, durationSec);
        throw new IllegalArgumentException("不支持的云转写引擎：" + type);
    }

    private static JSONObject buildTranscript(String language, JSONArray segments, String rawEngine) throws Exception {
        StringBuilder full = new StringBuilder();
        for (int i = 0; i < segments.length(); i++) {
            JSONObject seg = segments.optJSONObject(i);
            if (seg == null) continue;
            if (full.length() > 0) full.append(' ');
            full.append(seg.optString("text", ""));
        }
        JSONObject out = new JSONObject();
        out.put("language", language == null || language.isEmpty() ? "zh" : language);
        out.put("full_text", full.toString().trim());
        out.put("segments", segments);
        JSONObject raw = new JSONObject();
        raw.put("engine", rawEngine);
        out.put("raw", raw);
        return out;
    }

    private static String readErrorMessage(String body, int status) {
        try {
            JSONObject json = new JSONObject(body);
            JSONObject err = json.optJSONObject("error");
            if (err != null && err.has("message")) return err.optString("message");
            if (json.has("message")) return json.optString("message");
            if (json.has("msg")) return json.optString("msg");
        } catch (Exception ignored) {
        }
        String b = body == null ? "" : body.trim();
        return b.isEmpty() ? ("HTTP " + status) : b.substring(0, Math.min(200, b.length()));
    }

    /* ---------------- 必剪 bcut ---------------- */

    private static JSONObject bcut(String audioPath) throws Exception {
        final String base = "https://member.bilibili.com/x/bcut/rubick-interface";
        File file = new File(audioPath);
        if (!file.exists() || file.length() == 0) throw new IOException("音频文件不存在");
        long size = file.length();

        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("User-Agent", "Bilibili/1.0.0 (https://www.bilibili.com)");
        headers.put("Content-Type", "application/json");

        JSONObject createBody = new JSONObject();
        createBody.put("type", 2);
        createBody.put("name", "audio.mp3");
        createBody.put("size", size);
        createBody.put("ResourceFileType", "mp3");
        createBody.put("model_id", "8");
        HttpClient.Response createRes = HttpClient.postJson(base + "/resource/create", headers, createBody.toString(), 60000);
        if (!createRes.ok()) throw new IOException("必剪创建上传失败：" + readErrorMessage(createRes.body, createRes.status));
        JSONObject createJson = new JSONObject(createRes.body);
        if (createJson.optInt("code", -1) != 0) throw new IOException("必剪创建上传失败：" + createJson.optString("message"));
        JSONObject data = createJson.getJSONObject("data");
        String inBossKey = data.optString("in_boss_key");
        String resourceId = data.optString("resource_id");
        String uploadId = data.optString("upload_id");
        long perSize = data.optLong("per_size", 5 * 1024 * 1024);
        JSONArray uploadUrls = data.optJSONArray("upload_urls");
        if (uploadUrls == null || uploadUrls.length() == 0) throw new IOException("必剪未返回上传地址");

        List<String> etags = new ArrayList<>();
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            for (int i = 0; i < uploadUrls.length(); i++) {
                long start = i * perSize;
                long len = Math.min(perSize, size - start);
                if (len <= 0) break;
                byte[] chunk = new byte[(int) len];
                raf.seek(start);
                raf.readFully(chunk);
                Map<String, String> putHeaders = new LinkedHashMap<>();
                putHeaders.put("Content-Type", "application/octet-stream");
                HttpClient.Response putRes = HttpClient.request("PUT", uploadUrls.optString(i), putHeaders, chunk, 180000);
                if (!putRes.ok()) throw new IOException("必剪上传分片失败：HTTP " + putRes.status);
                String etag = putRes.headers.get("etag");
                if (etag == null) etag = "";
                etag = etag.replace("\"", "").trim();
                etags.add(etag);
            }
        }

        JSONObject commitBody = new JSONObject();
        commitBody.put("InBossKey", inBossKey);
        commitBody.put("ResourceId", resourceId);
        commitBody.put("Etags", String.join(",", etags));
        commitBody.put("UploadId", uploadId);
        commitBody.put("model_id", "8");
        HttpClient.Response commitRes = HttpClient.postJson(base + "/resource/create/complete", headers, commitBody.toString(), 60000);
        if (!commitRes.ok()) throw new IOException("必剪提交上传失败：" + readErrorMessage(commitRes.body, commitRes.status));
        JSONObject commitJson = new JSONObject(commitRes.body);
        if (commitJson.optInt("code", -1) != 0) throw new IOException("必剪提交上传失败：" + commitJson.optString("message"));
        String downloadUrl = commitJson.getJSONObject("data").optString("download_url", "");

        JSONObject taskBody = new JSONObject();
        taskBody.put("resource", downloadUrl);
        taskBody.put("model_id", "8");
        HttpClient.Response taskRes = HttpClient.postJson(base + "/task", headers, taskBody.toString(), 60000);
        if (!taskRes.ok()) throw new IOException("必剪创建转写任务失败：" + readErrorMessage(taskRes.body, taskRes.status));
        JSONObject taskJson = new JSONObject(taskRes.body);
        if (taskJson.optInt("code", -1) != 0) throw new IOException("必剪创建转写任务失败：" + taskJson.optString("message"));
        String taskId = taskJson.getJSONObject("data").optString("task_id", "");
        if (taskId.isEmpty()) throw new IOException("必剪未返回任务 ID");

        String resultStr = null;
        for (int i = 0; i < 500; i++) {
            String url = base + "/task/result?model_id=7&task_id=" + URLEncoder.encode(taskId, "UTF-8");
            HttpClient.Response r = HttpClient.get(url, headers, 30000);
            if (r.ok()) {
                JSONObject json = new JSONObject(r.body);
                if (json.optInt("code", 0) == 0) {
                    JSONObject rd = json.optJSONObject("data");
                    if (rd != null) {
                        int state = rd.optInt("state", 0);
                        if (state == 4) {
                            resultStr = rd.optString("result", "");
                            break;
                        }
                        if (state == 3) {
                            throw new IOException("必剪转写失败：" + rd.optString("message", "任务失败"));
                        }
                    }
                }
            }
            Thread.sleep(1000);
        }
        if (resultStr == null || resultStr.isEmpty()) throw new IOException("必剪转写超时或失败");

        JSONObject rj = new JSONObject(resultStr);
        JSONArray utterances = rj.optJSONArray("utterances");
        JSONArray segments = new JSONArray();
        if (utterances != null) {
            for (int i = 0; i < utterances.length(); i++) {
                JSONObject u = utterances.optJSONObject(i);
                if (u == null) continue;
                String text = u.optString("transcript", "").trim();
                if (text.isEmpty()) continue;
                JSONObject seg = new JSONObject();
                seg.put("start", u.optDouble("start_time", 0) / 1000.0);
                seg.put("end", u.optDouble("end_time", 0) / 1000.0);
                seg.put("text", text);
                segments.put(seg);
            }
        }
        return buildTranscript(rj.optString("language", "zh"), segments, "bcut");
    }

    /* ---------------- OpenAI 语音转写（gpt-transcribe，兼容 whisper-1 回退） ---------------- */

    private static JSONObject openai(String audioPath, String apiKey, String baseUrl, double durationSec) throws Exception {
        String key = apiKey == null ? "" : apiKey.trim();
        if (key.isEmpty()) throw new IOException("使用 OpenAI 语音转写需要先配置 OpenAI API Key");
        String base = (baseUrl == null || baseUrl.trim().isEmpty())
                ? "https://api.openai.com/v1" : baseUrl.trim();
        while (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        String endpoint = base + "/audio/transcriptions";

        File file = new File(audioPath);
        if (!file.exists() || file.length() == 0) throw new IOException("音频文件不存在");
        if (file.length() > 25L * 1024 * 1024) {
            throw new IOException("音频超过 25MB，OpenAI 单次转写不支持；请改用必剪转写");
        }
        byte[] audioBytes;
        try (FileInputStream fis = new FileInputStream(file)) {
            audioBytes = HttpClient.readAll(fis);
        }

        // 先按官方推荐 gpt-transcribe + verbose_json 请求；若模型/格式不支持则逐级回退
        String[] models = {"gpt-transcribe", "whisper-1"};
        String[] formats = {"verbose_json", ""};
        HttpClient.Response lastRes = null;
        for (String model : models) {
            for (String fmt : formats) {
                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("Authorization", "Bearer " + key);
                String boundary = "----BiliNoteBoundary" + System.currentTimeMillis();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                headers.put("Content-Type", "multipart/form-data; boundary=" + boundary);
                writeField(bos, boundary, "model", model);
                if (!fmt.isEmpty()) writeField(bos, boundary, "response_format", fmt);
                writeFilePart(bos, boundary, "file", "audio.m4a", "audio/mp4", audioBytes);
                writeBytes(bos, ("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
                HttpClient.Response res = HttpClient.request("POST", endpoint, headers, bos.toByteArray(), 300000);
                lastRes = res;
                if (!res.ok()) {
                    String msg = readErrorMessage(res.body, res.status).toLowerCase(Locale.ROOT);
                    boolean retryable = res.status == 400 || res.status == 404 || msg.contains("model")
                            || msg.contains("response_format") || msg.contains("unsupported");
                    if (retryable) continue;
                    throw new IOException("OpenAI 转写失败：" + readErrorMessage(res.body, res.status));
                }
                JSONObject json = new JSONObject(res.body);
                JSONArray segments = new JSONArray();
                JSONArray rawSegments = json.optJSONArray("segments");
                if (rawSegments != null) {
                    for (int i = 0; i < rawSegments.length(); i++) {
                        JSONObject s = rawSegments.optJSONObject(i);
                        if (s == null) continue;
                        String text = s.optString("text", "").trim();
                        if (text.isEmpty()) continue;
                        JSONObject seg = new JSONObject();
                        seg.put("start", s.optDouble("start", 0));
                        seg.put("end", s.optDouble("end", 0));
                        seg.put("text", text);
                        segments.put(seg);
                    }
                }
                if (segments.length() == 0) {
                    String text = json.optString("text", "").trim();
                    if (!text.isEmpty()) {
                        JSONObject seg = new JSONObject();
                        seg.put("start", 0);
                        seg.put("end", json.optDouble("duration", durationSec));
                        seg.put("text", text);
                        segments.put(seg);
                    }
                }
                String language = json.optString("language", "zh");
                JSONArray languages = json.optJSONArray("languages");
                if (languages != null && languages.length() > 0) {
                    JSONObject first = languages.optJSONObject(0);
                    if (first != null && !first.optString("code", "").isEmpty()) {
                        language = first.optString("code");
                    }
                }
                JSONObject out = buildTranscript(language, segments, "openai:" + model);
                return out;
            }
        }
        String detail = lastRes == null ? "无响应" : readErrorMessage(lastRes.body, lastRes.status);
        throw new IOException("OpenAI 转写失败：" + detail);
    }

    /* ---------------- Groq whisper ---------------- */

    private static JSONObject groq(String audioPath, String apiKey, double durationSec) throws Exception {
        String key = apiKey == null ? "" : apiKey.trim();
        if (key.isEmpty()) throw new IOException("使用 Groq 转写需要填写 Groq API Key");
        File file = new File(audioPath);
        if (!file.exists() || file.length() == 0) throw new IOException("音频文件不存在");
        if (file.length() > 24L * 1024 * 1024) {
            throw new IOException("音频超过 24MB，Groq 单次转写不支持；请改用必剪转写");
        }
        byte[] audioBytes;
        try (FileInputStream fis = new FileInputStream(file)) {
            audioBytes = HttpClient.readAll(fis);
        }
        String boundary = "----BiliNoteBoundary" + System.currentTimeMillis();
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        writeField(bos, boundary, "model", "whisper-large-v3-turbo");
        writeField(bos, boundary, "response_format", "verbose_json");
        writeFilePart(bos, boundary, "file", "audio.m4a", "audio/mp4", audioBytes);
        writeBytes(bos, ("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Authorization", "Bearer " + key);
        headers.put("Content-Type", "multipart/form-data; boundary=" + boundary);
        HttpClient.Response res = HttpClient.request(
                "POST",
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers,
                bos.toByteArray(),
                300000);
        if (!res.ok()) throw new IOException("Groq 转写失败：" + readErrorMessage(res.body, res.status));
        JSONObject json = new JSONObject(res.body);
        JSONArray rawSegments = json.optJSONArray("segments");
        JSONArray segments = new JSONArray();
        if (rawSegments != null) {
            for (int i = 0; i < rawSegments.length(); i++) {
                JSONObject s = rawSegments.optJSONObject(i);
                if (s == null) continue;
                String text = s.optString("text", "").trim();
                if (text.isEmpty()) continue;
                JSONObject seg = new JSONObject();
                seg.put("start", s.optDouble("start", 0));
                seg.put("end", s.optDouble("end", 0));
                seg.put("text", text);
                segments.put(seg);
            }
        }
        if (segments.length() == 0) {
            String text = json.optString("text", "").trim();
            if (!text.isEmpty()) {
                JSONObject seg = new JSONObject();
                seg.put("start", 0);
                seg.put("end", json.optDouble("duration", durationSec));
                seg.put("text", text);
                segments.put(seg);
            }
        }
        return buildTranscript(json.optString("language", "zh"), segments, "groq");
    }

    /* ---------------- multipart 工具 ---------------- */

    private static void writeBytes(ByteArrayOutputStream bos, byte[] data) throws IOException {
        bos.write(data);
    }

    private static void writeField(ByteArrayOutputStream bos, String boundary, String name, String value) throws IOException {
        String head = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n";
        bos.write(head.getBytes(StandardCharsets.UTF_8));
        bos.write(value.getBytes(StandardCharsets.UTF_8));
        bos.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private static void writeFilePart(ByteArrayOutputStream bos, String boundary, String name,
                                      String filename, String mime, byte[] data) throws IOException {
        String head = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + name + "\"; filename=\"" + filename + "\"\r\n"
                + "Content-Type: " + mime + "\r\n\r\n";
        bos.write(head.getBytes(StandardCharsets.UTF_8));
        bos.write(data);
        bos.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }
}
