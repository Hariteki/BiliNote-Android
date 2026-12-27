package com.bilinote.android;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.util.Log;

import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import com.k2fsa.sherpa.onnx.SileroVadModelConfig;
import com.k2fsa.sherpa.onnx.SpeechSegment;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * 本地语音转文字：用 sherpa-onnx 在手机 CPU 上跑 SenseVoice 小模型，不需要联网、不需要 Key。
 * 骁龙和联发科都是 CPU 推理，哪家芯片都能用；模型放应用私有目录（约 228MB）：普通版联网下载，内置模型版从 APK 里解压。
 * 识别前先用 Silero VAD 把长音频切成一小段一小段（最多 20 秒），再逐段转文字，顺便得到时间戳。
 */
public class LocalAsr {
    private static final String TAG = "LocalAsr";

    private static final String MODEL_FILE = "model.int8.onnx";
    private static final String TOKENS_FILE = "tokens.txt";
    private static final String VAD_FILE = "silero_vad.onnx";
    private static final String VAD_ASSET = "bili-asr/silero_vad.onnx";

    // 内置模型版会在 APK 的 assets 里带一份模型（--with-model 打包），普通版没有
    private static final String BUNDLED_DIR = "bili-asr/model";
    private static final String BUNDLED_MODEL = BUNDLED_DIR + "/" + MODEL_FILE;
    private static final String BUNDLED_TOKENS = BUNDLED_DIR + "/" + TOKENS_FILE;

    // 模型文件的准确大小和 SHA-256：下载完拿来核对，防止下到半截或下错文件
    private static final long MODEL_BYTES = 239233841L;
    private static final long TOKENS_BYTES = 315894L;
    private static final long VAD_BYTES = 643854L;
    private static final long TOTAL_BYTES = MODEL_BYTES + TOKENS_BYTES;
    private static final String MODEL_SHA256 = "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51";
    private static final String TOKENS_SHA256 = "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc";

    // 下载源：先试国内镜像，不行再换下一个
    private static final String[][] SOURCES = {
            {"ModelScope", "https://modelscope.cn/models/poloniumrock/SenseVoiceSmallOnnx/resolve/master/"},
            {"hf-mirror", "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/"},
            {"HuggingFace", "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/"},
    };

    private static final int SAMPLE_RATE = 16000;
    private static final int VAD_WINDOW = 512;

    // 同一时间只允许一个任务在识别，避免两个大模型同时占内存
    private static final Object RUN_LOCK = new Object();

    // 下载进度，给前端轮询用
    private static volatile boolean downloading = false;
    private static volatile long downloadedBytes = 0;
    private static volatile String downloadSource = "";
    private static volatile String downloadStage = "";
    private static volatile String lastError = "";

    private static File modelDir(Context ctx) {
        File dir = new File(ctx.getFilesDir(), "local-asr");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static Boolean bundledCache = null;

    /** APK 里有没有自带模型（内置模型版才有） */
    private static boolean hasBundledModel(Context ctx) {
        if (bundledCache != null) return bundledCache;
        boolean ok;
        try (InputStream in = ctx.getAssets().open(BUNDLED_MODEL)) {
            ok = true;
        } catch (Exception e) {
            ok = false;
        }
        bundledCache = ok;
        return ok;
    }

    /** 模型和词表都在、大小也对，就算装好了 */
    public static boolean isInstalled(Context ctx) {
        File dir = modelDir(ctx);
        File model = new File(dir, MODEL_FILE);
        File tokens = new File(dir, TOKENS_FILE);
        return model.exists() && model.length() == MODEL_BYTES
                && tokens.exists() && tokens.length() == TOKENS_BYTES;
    }

    public static JSONObject status(Context ctx) throws Exception {
        File dir = modelDir(ctx);
        boolean installed = isInstalled(ctx);
        long total = TOTAL_BYTES;
        long done = installed ? TOTAL_BYTES : downloadedBytes;
        JSONObject out = new JSONObject();
        out.put("installed", installed);
        out.put("downloading", downloading);
        out.put("downloadedBytes", Math.max(0, Math.min(done, total)));
        out.put("totalBytes", total);
        out.put("percent", installed ? 100 : (int) Math.max(0, Math.min(100, done * 100 / total)));
        out.put("stage", downloadStage);
        out.put("source", downloadSource);
        out.put("error", lastError);
        out.put("bundled", hasBundledModel(ctx));
        out.put("engine", "sherpa-onnx");
        out.put("model", "SenseVoice-Small int8");
        out.put("sizeMB", 228);
        return out;
    }

    /** 内置模型版：App 启动就在后台把包里的模型解压出来，用户不用下载 */
    public static void prepareBundled(Context ctx) {
        try {
            if (isInstalled(ctx) || !hasBundledModel(ctx)) return;
            startDownload(ctx);
        } catch (Exception ignored) {
        }
    }

    /** 开始准备模型：内置模型版直接解压包里的，普通版才联网下载（都在后台线程跑，前端轮询 status 看进度） */
    public static JSONObject startDownload(Context ctx) throws Exception {
        synchronized (LocalAsr.class) {
            if (isInstalled(ctx) || downloading) return status(ctx);
            downloading = true;
            downloadedBytes = 0;
            lastError = "";
            final boolean bundled = hasBundledModel(ctx);
            downloadSource = bundled ? "内置模型" : "";
            downloadStage = bundled ? "extracting" : "downloading";
            final Context app = ctx.getApplicationContext();
            Thread th = new Thread(() -> {
                if (bundled) {
                    try {
                        extractFromAssets(app);
                    } catch (Exception e) {
                        lastError = "内置模型解压失败：" + (e.getMessage() == null ? e.toString() : e.getMessage());
                        deleteQuietly(new File(modelDir(app), MODEL_FILE + ".part"));
                        deleteQuietly(new File(modelDir(app), TOKENS_FILE + ".part"));
                    } finally {
                        downloadedBytes = isInstalled(app) ? TOTAL_BYTES : 0;
                        downloading = false;
                        downloadStage = "";
                    }
                    if (isInstalled(app)) Log.i(TAG, "bundled model ready");
                } else {
                    doDownload(app);
                }
            }, bundled ? "local-asr-bundled" : "local-asr-download");
            th.setDaemon(true);
            th.start();
            return status(ctx);
        }
    }

    // 同一时间只让一个线程解压
    private static final Object INSTALL_LOCK = new Object();

    /** 把 APK 里自带的模型复制到私有目录（先写 .part，复制完核对大小再改名） */
    private static void extractFromAssets(Context ctx) throws IOException {
        synchronized (INSTALL_LOCK) {
            if (isInstalled(ctx)) return;
            File dir = modelDir(ctx);
            copyAsset(ctx, BUNDLED_MODEL, new File(dir, MODEL_FILE), MODEL_BYTES, 0);
            copyAsset(ctx, BUNDLED_TOKENS, new File(dir, TOKENS_FILE), TOKENS_BYTES, MODEL_BYTES);
            ensureVad(ctx);
        }
    }

    private static void copyAsset(Context ctx, String asset, File target, long expectedSize, long baseOffset) throws IOException {
        File part = new File(target.getParentFile(), target.getName() + ".part");
        try (InputStream in = ctx.getAssets().open(asset);
             OutputStream out = new FileOutputStream(part, false)) {
            byte[] buf = new byte[128 * 1024];
            long have = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                have += n;
                downloadedBytes = baseOffset + have;
            }
        }
        if (part.length() != expectedSize) {
            throw new IOException("文件大小不对（" + part.length() + "/" + expectedSize + "）");
        }
        if (target.exists() && !target.delete()) throw new IOException("删除旧文件失败");
        if (!part.renameTo(target)) throw new IOException("保存文件失败");
        downloadedBytes = baseOffset + expectedSize;
    }

    private static void doDownload(Context ctx) {
        File dir = modelDir(ctx);
        String lastErr = "";
        boolean ok = false;
        try {
            for (String[] src : SOURCES) {
                downloadSource = src[0];
                downloadStage = "downloading";
                lastError = "";
                try {
                    String base = src[1];
                    downloadOne(base + MODEL_FILE, new File(dir, MODEL_FILE), MODEL_BYTES, 0);
                    downloadOne(base + TOKENS_FILE, new File(dir, TOKENS_FILE), TOKENS_BYTES, MODEL_BYTES);
                    downloadStage = "verifying";
                    if (!sha256(new File(dir, MODEL_FILE)).equals(MODEL_SHA256)
                            || !sha256(new File(dir, TOKENS_FILE)).equals(TOKENS_SHA256)) {
                        throw new IOException("文件校验没通过");
                    }
                    ensureVad(ctx);
                    ok = true;
                    break;
                } catch (Exception e) {
                    lastErr = e.getMessage() == null ? e.toString() : e.getMessage();
                    downloadedBytes = 0;
                    deleteQuietly(new File(dir, MODEL_FILE));
                    deleteQuietly(new File(dir, TOKENS_FILE));
                    deleteQuietly(new File(dir, MODEL_FILE + ".part"));
                    deleteQuietly(new File(dir, TOKENS_FILE + ".part"));
                }
            }
            if (!ok) {
                lastError = "下载失败：" + (lastErr.isEmpty() ? "网络错误" : lastErr);
            } else {
                Log.i(TAG, "model download done from " + downloadSource);
            }
        } finally {
            downloadedBytes = isInstalled(ctx) ? TOTAL_BYTES : 0;
            downloading = false;
            downloadStage = "";
        }
    }

    /** 下载单个文件：先写 .part 临时文件，支持断点续传，下完核对大小再改成正式文件名 */
    private static void downloadOne(String url, File target, long expectedSize, long baseOffset) throws IOException {
        File part = new File(target.getParentFile(), target.getName() + ".part");
        long have = part.exists() ? part.length() : 0;
        if (have == expectedSize) {
            if (target.exists() && !target.delete()) throw new IOException("删除旧文件失败");
            if (!part.renameTo(target)) throw new IOException("保存文件失败");
            downloadedBytes = baseOffset + expectedSize;
            return;
        }
        if (have > expectedSize) {
            deleteQuietly(part);
            have = 0;
        }

        HttpURLConnection conn = openFollowingRedirects(url, have);
        int code = conn.getResponseCode();
        if (code != 200 && code != 206) {
            conn.disconnect();
            throw new IOException("服务器返回 " + code);
        }
        if (code == 200) have = 0;

        downloadedBytes = baseOffset + have;
        byte[] buf = new byte[64 * 1024];
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             OutputStream out = new FileOutputStream(part, have > 0)) {
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                have += n;
                downloadedBytes = baseOffset + have;
            }
        } finally {
            conn.disconnect();
        }
        if (part.length() != expectedSize) {
            throw new IOException("文件不完整（" + part.length() + "/" + expectedSize + "）");
        }
        if (target.exists() && !target.delete()) throw new IOException("删除旧文件失败");
        if (!part.renameTo(target)) throw new IOException("保存文件失败");
        downloadedBytes = baseOffset + expectedSize;
    }

    private static HttpURLConnection openFollowingRedirects(String url, long rangeStart) throws IOException {
        String cur = url;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(cur).openConnection();
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("User-Agent", "BiliNote-Android");
            if (rangeStart > 0) conn.setRequestProperty("Range", "bytes=" + rangeStart + "-");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("跳转地址为空");
                cur = new URL(new URL(cur), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("重定向次数太多");
    }

    /** VAD 模型很小，打包在 App 里，第一次用的时候复制到私有目录 */
    private static void ensureVad(Context ctx) throws IOException {
        File vad = new File(modelDir(ctx), VAD_FILE);
        if (vad.exists() && vad.length() == VAD_BYTES) return;
        try (InputStream in = ctx.getAssets().open(VAD_ASSET);
             OutputStream out = new FileOutputStream(vad)) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        if (vad.length() != VAD_BYTES) throw new IOException("VAD 模型复制失败");
    }

    public static JSONObject deleteModel(Context ctx) throws Exception {
        synchronized (LocalAsr.class) {
            if (downloading) throw new IOException("正在下载模型，等下载完再删");
            File dir = modelDir(ctx);
            deleteQuietly(new File(dir, MODEL_FILE));
            deleteQuietly(new File(dir, TOKENS_FILE));
            deleteQuietly(new File(dir, MODEL_FILE + ".part"));
            deleteQuietly(new File(dir, TOKENS_FILE + ".part"));
            deleteQuietly(new File(dir, VAD_FILE));
            downloadedBytes = 0;
            lastError = "";
            return status(ctx);
        }
    }

    /**
     * 把音频文件（m4a/mp4 等）转成文字。
     * 返回结构和云端转写一样：{ language, full_text, segments: [{start,end,text}], raw }
     */
    public static JSONObject transcribe(Context ctx, String audioPath) throws Exception {
        if (audioPath == null || audioPath.trim().isEmpty()) throw new IOException("音频文件不存在");
        File audioFile = new File(audioPath);
        if (!audioFile.exists() || audioFile.length() == 0) throw new IOException("音频文件不存在");
        if (!isInstalled(ctx)) {
            if (!hasBundledModel(ctx)) {
                throw new IOException("本地转写模型还没下载，请到「设置 → 音频转写 → 本地转写」下载模型（约 228MB）");
            }
            // 内置模型还没解压完（比如刚装好 App 就点了识别）：等它弄完，最多等 2 分钟
            try {
                startDownload(ctx);
            } catch (Exception ignored) {
            }
            long deadline = System.currentTimeMillis() + 120_000L;
            while (!isInstalled(ctx) && downloading && System.currentTimeMillis() < deadline) {
                try {
                    Thread.sleep(200);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
            if (!isInstalled(ctx)) {
                throw new IOException("内置模型准备失败：" + (lastError.isEmpty() ? "请重试" : lastError));
            }
        }
        ensureVad(ctx);
        File dir = modelDir(ctx);

        synchronized (RUN_LOCK) {
            long t0 = System.currentTimeMillis();
            int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
            OfflineRecognizer recognizer = null;
            Vad vad = null;
            AudioDecoder decoder = null;
            try {
                OfflineSenseVoiceModelConfig sv = OfflineSenseVoiceModelConfig.builder()
                        .setModel(new File(dir, MODEL_FILE).getAbsolutePath())
                        .setLanguage("auto")
                        .setInverseTextNormalization(true)
                        .build();
                OfflineModelConfig modelConfig = OfflineModelConfig.builder()
                        .setSenseVoice(sv)
                        .setTokens(new File(dir, TOKENS_FILE).getAbsolutePath())
                        .setNumThreads(threads)
                        .setProvider("cpu")
                        .setDebug(false)
                        .build();
                OfflineRecognizerConfig recognizerConfig = OfflineRecognizerConfig.builder()
                        .setFeatureConfig(FeatureConfig.builder().setSampleRate(SAMPLE_RATE).setFeatureDim(80).build())
                        .setOfflineModelConfig(modelConfig)
                        .setDecodingMethod("greedy_search")
                        .build();
                recognizer = new OfflineRecognizer(recognizerConfig);

                SileroVadModelConfig vadModel = SileroVadModelConfig.builder()
                        .setModel(new File(dir, VAD_FILE).getAbsolutePath())
                        .setThreshold(0.5f)
                        .setMinSilenceDuration(0.35f)
                        .setMinSpeechDuration(0.25f)
                        .setWindowSize(VAD_WINDOW)
                        .setMaxSpeechDuration(20.0f)
                        .build();
                VadModelConfig vadConfig = VadModelConfig.builder()
                        .setSileroVadModelConfig(vadModel)
                        .setSampleRate(SAMPLE_RATE)
                        .setNumThreads(1)
                        .setProvider("cpu")
                        .setDebug(false)
                        .build();
                vad = new Vad(vadConfig);

                JSONArray segments = new JSONArray();
                String[] langHolder = new String[]{""};
                decoder = new AudioDecoder(audioFile.getAbsolutePath());
                long totalSamples = 0;
                float[] chunk = new float[VAD_WINDOW];
                while (true) {
                    int n = decoder.read(chunk, chunk.length);
                    if (n <= 0) break;
                    totalSamples += n;
                    vad.acceptWaveform(n == chunk.length ? chunk : Arrays.copyOf(chunk, n));
                    drainVad(vad, recognizer, segments, langHolder);
                }
                vad.flush();
                drainVad(vad, recognizer, segments, langHolder);

                StringBuilder full = new StringBuilder();
                for (int i = 0; i < segments.length(); i++) {
                    if (full.length() > 0) full.append('\n');
                    full.append(segments.optJSONObject(i).optString("text", ""));
                }
                double audioSec = totalSamples / (double) SAMPLE_RATE;
                long elapsed = System.currentTimeMillis() - t0;
                Log.i(TAG, String.format("done: audio=%.1fs segments=%d time=%.1fs rtf=%.2f threads=%d",
                        audioSec, segments.length(), elapsed / 1000.0,
                        audioSec > 0 ? (elapsed / 1000.0) / audioSec : 0, threads));

                JSONObject raw = new JSONObject();
                raw.put("engine", "local-sensevoice");
                raw.put("model", "SenseVoice-Small-int8");
                raw.put("threads", threads);
                raw.put("audio_sec", Math.round(audioSec * 10) / 10.0);
                raw.put("elapsed_ms", elapsed);

                JSONObject out = new JSONObject();
                String lang = langHolder[0];
                out.put("language", lang.isEmpty() ? "zh" : lang);
                out.put("full_text", full.toString().trim());
                out.put("segments", segments);
                out.put("raw", raw);
                return out;
            } catch (IOException e) {
                throw e;
            } catch (Exception e) {
                throw new IOException("本地转写失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()), e);
            } finally {
                if (decoder != null) decoder.release();
                if (vad != null) vad.release();
                if (recognizer != null) recognizer.release();
            }
        }
    }

    private static void drainVad(Vad vad, OfflineRecognizer recognizer, JSONArray segments, String[] langHolder) throws Exception {
        while (!vad.empty()) {
            SpeechSegment seg = vad.front();
            vad.pop();
            if (seg == null) continue;
            float[] samples = seg.getSamples();
            if (samples == null || samples.length < 800) continue; // 太短的片段（<0.05 秒）直接跳过
            OfflineStream stream = recognizer.createStream();
            try {
                stream.acceptWaveform(samples, SAMPLE_RATE);
                recognizer.decode(stream);
                OfflineRecognizerResult result = recognizer.getResult(stream);
                String text = result.getText() == null ? "" : result.getText().trim();
                if (text.isEmpty()) continue;
                // 识别出的语种有时带 <|en|> 这种标记，去掉尖括号只留 en / zh 这类
                String lang = result.getLang();
                if (lang != null) lang = lang.replace("<|", "").replace("|>", "").trim().toLowerCase();
                if (langHolder[0].isEmpty() && lang != null && !lang.isEmpty()) {
                    langHolder[0] = lang;
                }
                double start = seg.getStart() / (double) SAMPLE_RATE;
                double end = start + samples.length / (double) SAMPLE_RATE;
                JSONObject item = new JSONObject();
                item.put("start", Math.round(start * 100) / 100.0);
                item.put("end", Math.round(end * 100) / 100.0);
                item.put("text", text);
                segments.put(item);
            } finally {
                stream.release();
            }
        }
    }

    private static String sha256(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new java.io.FileInputStream(file))) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder();
        for (byte b : digest) sb.append(String.format("%02x", b));
        return sb.toString().toLowerCase();
    }

    private static void deleteQuietly(File f) {
        try {
            if (f != null && f.exists()) f.delete();
        } catch (Exception ignored) {
        }
    }

    /**
     * 音频解码器：用系统的 MediaExtractor + MediaCodec 把 m4a/mp4 里的音轨解成 16kHz 单声道浮点 PCM，
     * 每次 read() 吐出最多 512 个采样，边解边喂给 VAD，不用把整首歌都放进内存。
     */
    private static class AudioDecoder {
        private final MediaExtractor extractor;
        private final MediaCodec codec;
        private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

        private int srcRate = 0;
        private int channels = 1;
        private boolean pcmFloat = false;
        private boolean inputDone = false;
        private boolean outputDone = false;
        private boolean finished = false;

        // 重采样状态（线性插值）
        private double step = 1.0;
        private double frac = 0;
        private float prev = 0;
        private boolean rsStarted = false;

        // 重采样后的待取采样缓存
        private float[] pending = new float[8192];
        private int pendingLen = 0;

        AudioDecoder(String path) throws IOException {
            extractor = new MediaExtractor();
            try {
                extractor.setDataSource(path);
            } catch (IOException e) {
                extractor.release();
                throw new IOException("音频文件打不开", e);
            }
            int track = -1;
            MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    track = i;
                    format = f;
                    break;
                }
            }
            if (track < 0 || format == null) {
                extractor.release();
                throw new IOException("NO_AUDIO_TRACK: 音频文件里没有音轨");
            }
            extractor.selectTrack(track);
            srcRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            channels = Math.max(1, format.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
            if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                pcmFloat = format.getInteger(MediaFormat.KEY_PCM_ENCODING) == 4;
            }
            String mime = format.getString(MediaFormat.KEY_MIME);
            codec = MediaCodec.createDecoderByType(mime);
            codec.configure(format, null, null, 0);
            codec.start();
            syncResampler();
        }

        private void syncResampler() {
            step = srcRate / (double) SAMPLE_RATE;
            frac = 0;
            rsStarted = false;
        }

        /** 读最多 outLen 个 16kHz 单声道采样；返回 -1 表示音频读完了 */
        int read(float[] out, int outLen) throws IOException {
            while (pendingLen < outLen && !finished) {
                pumpOnce();
            }
            if (pendingLen == 0) return finished ? -1 : 0;
            int n = Math.min(pendingLen, outLen);
            System.arraycopy(pending, 0, out, 0, n);
            System.arraycopy(pending, n, pending, 0, pendingLen - n);
            pendingLen -= n;
            return n;
        }

        private void pumpOnce() throws IOException {
            boolean didSomething = false;
            if (!inputDone) {
                int inIdx = codec.dequeueInputBuffer(10000);
                if (inIdx >= 0) {
                    ByteBuffer ib = codec.getInputBuffer(inIdx);
                    int size = extractor.readSampleData(ib, 0);
                    if (size < 0) {
                        codec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        inputDone = true;
                    } else {
                        codec.queueInputBuffer(inIdx, 0, size, extractor.getSampleTime(), 0);
                        extractor.advance();
                    }
                    didSomething = true;
                }
            }
            if (!outputDone) {
                int outIdx = codec.dequeueOutputBuffer(info, 10000);
                if (outIdx >= 0) {
                    if (info.size > 0) {
                        ByteBuffer ob = codec.getOutputBuffer(outIdx);
                        if (ob != null) decodeOutput(ob);
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true;
                        finished = true;
                    }
                    didSomething = true;
                } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = codec.getOutputFormat();
                    srcRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    channels = Math.max(1, of.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
                    if (of.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                        pcmFloat = of.getInteger(MediaFormat.KEY_PCM_ENCODING) == 4;
                    }
                    syncResampler();
                    didSomething = true;
                }
            }
            if (!didSomething) {
                try {
                    Thread.sleep(2);
                } catch (InterruptedException ignored) {
                }
            }
        }

        private void decodeOutput(ByteBuffer ob) {
            ob.position(info.offset);
            ob.limit(info.offset + info.size);
            ob.order(ByteOrder.LITTLE_ENDIAN);
            if (pcmFloat) {
                int frames = info.size / (4 * channels);
                float[] mono = new float[frames];
                for (int i = 0; i < frames; i++) {
                    float sum = 0;
                    for (int c = 0; c < channels; c++) sum += ob.getFloat();
                    mono[i] = sum / channels;
                }
                appendSource(mono, frames);
            } else {
                int frames = info.size / (2 * channels);
                float[] mono = new float[frames];
                for (int i = 0; i < frames; i++) {
                    float sum = 0;
                    for (int c = 0; c < channels; c++) sum += ob.getShort() / 32768.0f;
                    mono[i] = sum / channels;
                }
                appendSource(mono, frames);
            }
        }

        /** 把原始采样率的数据重采样成 16kHz，追加到 pending 缓存 */
        private void appendSource(float[] src, int n) {
            if (srcRate == SAMPLE_RATE) {
                ensurePending(n);
                System.arraycopy(src, 0, pending, pendingLen, n);
                pendingLen += n;
                return;
            }
            ensurePending((int) (n / step) + 8);
            for (int i = 0; i < n; i++) {
                float cur = src[i];
                if (!rsStarted) {
                    rsStarted = true;
                    prev = cur;
                    frac = 0;
                }
                while (frac < 1.0) {
                    pending[pendingLen++] = (float) (prev + (cur - prev) * frac);
                    frac += step;
                }
                frac -= 1.0;
                prev = cur;
            }
        }

        private void ensurePending(int extra) {
            if (pendingLen + extra <= pending.length) return;
            int cap = Math.max(pending.length * 2, pendingLen + extra + 1024);
            pending = Arrays.copyOf(pending, cap);
        }

        void release() {
            try {
                codec.stop();
            } catch (Exception ignored) {
            }
            try {
                codec.release();
            } catch (Exception ignored) {
            }
            try {
                extractor.release();
            } catch (Exception ignored) {
            }
        }
    }
}
