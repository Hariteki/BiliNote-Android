package com.bilinote.android;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.GZIPInputStream;

/**
 * 内置的本地语音转写：TinyASR（Telegram 开源的端侧语音识别模型，INT4 量化）。
 * 中文包约 37MB（gzip 后），解压后约 50MB，内置在 APK 里，装完就能离线转写、不用下载。
 * 引擎是 Rust 写的静态库，通过 libtinyasr-jni.so 桥接调用（见 src/../../jni/tinyasr_jni.c）。
 * 输出结构和云端转写保持一致：{ language, full_text, segments: [{start,end,text}], raw }。
 */
public class TinyAsr {
    private static final String TAG = "TinyAsr";

    private static final String DIR_NAME = "tinyasr";
    private static final String ASR_FILE = "zh.tzf";
    private static final String VAD_FILE = "silero_vad.onnx";
    private static final String PARA_FILE = "tinypar.tpar";
    private static final String LID_FILE = "tinylid.bin";
    private static final String ASSET_DIR = "bili-asr/tinyasr";

    private static final String ASR_GZ = "zh.tzf.gz";
    private static final String VAD_GZ = "silero_vad.onnx.gz";
    private static final String PARA_GZ = "tinypar.tpar.gz";
    private static final String LID_GZ = "tinylid.bin.gz";

    private static final long ASR_RAW_BYTES = 49852403L;
    private static final long VAD_RAW_BYTES = 2204103L;
    private static final long PARA_RAW_BYTES = 809036L;
    private static final long LID_RAW_BYTES = 4443098L;

    private static final int SAMPLE_RATE = 16000;

    // 同一时间只跑一个转写任务，也保护 native 侧的模型单例
    private static final Object RUN_LOCK = new Object();
    private static boolean libraryTried = false;
    private static boolean libraryOk = false;
    private static boolean modelLoaded = false;
    private static boolean lidLoaded = false;

    // ---------- 模型文件准备 ----------

    private static File modelDir(Context ctx) {
        File dir = new File(ctx.getFilesDir(), DIR_NAME);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static boolean fileOk(File f, long expected) {
        return f.exists() && f.length() == expected;
    }

    /** 模型文件是否都已解压就绪（含语种识别模型 tinylid） */
    public static boolean isInstalled(Context ctx) {
        File dir = modelDir(ctx);
        return fileOk(new File(dir, ASR_FILE), ASR_RAW_BYTES)
                && fileOk(new File(dir, VAD_FILE), VAD_RAW_BYTES)
                && fileOk(new File(dir, PARA_FILE), PARA_RAW_BYTES)
                && fileOk(new File(dir, LID_FILE), LID_RAW_BYTES);
    }

    private static boolean assetExists(Context ctx, String name) {
        try (InputStream in = ctx.getAssets().open(ASSET_DIR + "/" + name)) {
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** APK 里有没有带模型（内置版才有） */
    public static boolean hasBundled(Context ctx) {
        return assetExists(ctx, ASR_GZ);
    }

    /**
     * 把 assets 里的 .gz 解压到私有目录（先写 .part 再改名）。
     * 大文件要花几秒，调用方应放在后台线程。
     */
    public static void ensureExtracted(Context ctx) throws IOException {
        if (isInstalled(ctx)) return;
        synchronized (RUN_LOCK) {
            if (!hasBundled(ctx)) {
                throw new IOException("这个安装包没有内置语音模型，请安装完整版");
            }
            File dir = modelDir(ctx);
            extractGz(ctx, ASR_GZ, new File(dir, ASR_FILE), ASR_RAW_BYTES);
            extractGz(ctx, VAD_GZ, new File(dir, VAD_FILE), VAD_RAW_BYTES);
            extractGz(ctx, PARA_GZ, new File(dir, PARA_FILE), PARA_RAW_BYTES);
            extractGz(ctx, LID_GZ, new File(dir, LID_FILE), LID_RAW_BYTES);
        }
    }

    private static void extractGz(Context ctx, String assetName, File target, long expectedSize) throws IOException {
        if (fileOk(target, expectedSize)) return;
        File part = new File(target.getParentFile(), target.getName() + ".part");
        if (part.exists()) part.delete();
        try (InputStream raw = ctx.getAssets().open(ASSET_DIR + "/" + assetName);
             InputStream in = new GZIPInputStream(raw, 128 * 1024);
             OutputStream out = new FileOutputStream(part)) {
            byte[] buf = new byte[128 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        if (part.length() != expectedSize) {
            long got = part.length();
            part.delete();
            throw new IOException("解压 " + target.getName() + " 大小不对（" + got + "/" + expectedSize + "）");
        }
        if (target.exists() && !target.delete()) throw new IOException("删除旧模型失败");
        if (!part.renameTo(target)) throw new IOException("保存模型失败");
    }

    // ---------- native 库 ----------

    private static synchronized boolean ensureLibrary() {
        if (libraryTried) return libraryOk;
        libraryTried = true;
        try {
            System.loadLibrary("tinyasr-jni");
            libraryOk = true;
        } catch (Throwable e) {
            Log.e(TAG, "load tinyasr-jni failed", e);
            libraryOk = false;
        }
        return libraryOk;
    }

    private static boolean ensureLoaded(Context ctx) throws IOException {
        if (!ensureLibrary()) throw new IOException("语音引擎加载失败（libtinyasr-jni.so）");
        if (modelLoaded) return true;
        ensureExtracted(ctx);
        File dir = modelDir(ctx);
        int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
        boolean ok = TinyAsr.jniLoad(
                new File(dir, ASR_FILE).getAbsolutePath(),
                new File(dir, VAD_FILE).getAbsolutePath(),
                new File(dir, PARA_FILE).getAbsolutePath(),
                threads);
        if (!ok) {
            throw new IOException("语音模型加载失败：" + TinyAsr.jniLastError());
        }
        modelLoaded = true;
        Log.i(TAG, "tinyasr loaded threads=" + threads);
        return true;
    }

    private static boolean ensureLidLoaded(Context ctx) {
        if (lidLoaded) return true;
        if (!ensureLibrary()) return false;
        File dir = modelDir(ctx);
        File lid = new File(dir, LID_FILE);
        if (!fileOk(lid, LID_RAW_BYTES)) return false;
        int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
        boolean ok = TinyAsr.jniLidLoad(
                lid.getAbsolutePath(),
                new File(dir, VAD_FILE).getAbsolutePath(),
                threads);
        if (ok) {
            lidLoaded = true;
            Log.i(TAG, "tinylid loaded threads=" + threads);
        } else {
            Log.w(TAG, "tinylid load failed: " + TinyAsr.jniLastError());
        }
        return ok;
    }

    /**
     * 语种预判：看前 30 秒说话内容判断是什么语言（中文/英文/日语/韩语/粤语…）。
     * 返回 {lang, prob}；没检测到语音返回 NO_SPEECH；模型不可用或出错返回 null。
     */
    private static final String[] NO_SPEECH = new String[]{"", "0"};

    private static String[] detectLanguage(Context ctx, float[] pcm) {
        if (!ensureLidLoaded(ctx)) return null;
        int cap = Math.min(pcm.length, 30 * SAMPLE_RATE);
        if (cap < SAMPLE_RATE) return null; // 不到 1 秒，不用猜
        float[] head = cap == pcm.length ? pcm : Arrays.copyOf(pcm, cap);
        try {
            String res = TinyAsr.jniLidDetect(head, cap, null);
            if (res == null) return null;
            if (res.isEmpty()) return NO_SPEECH;
            if (!res.contains(",")) return null;
            String[] parts = res.split(",");
            return new String[]{parts[0], parts[1]};
        } catch (Throwable e) {
            Log.w(TAG, "tinylid detect failed", e);
            return null;
        }
    }

    /** 语种代码归一：tinyasr 里 zh-Hans/zh-Hant 都算中文，yue 是粤语 */
    private static boolean isChinese(String lang) {
        return "zh".equals(lang) || "zh-Hans".equals(lang) || "zh-Hant".equals(lang);
    }

    /** SenseVoice 支持的 5 种语言（可回退的语种） */
    private static boolean senseVoiceSupports(String lang) {
        return isChinese(lang) || "en".equals(lang) || "ja".equals(lang) || "ko".equals(lang) || "yue".equals(lang);
    }

    /** 中文包能不能认：中英文（含共享词块）、粤语 */
    private static boolean zhPackSupports(String lang) {
        return isChinese(lang) || "en".equals(lang) || "yue".equals(lang);
    }

    /** 语种代码 → 给用户看的中文名 */
    private static String langDisplayName(String lang) {
        if (lang == null) return "";
        switch (lang) {
            case "zh": case "zh-Hans": case "zh-Hant": return "中文";
            case "yue": return "粤语";
            case "en": return "英文";
            case "ja": return "日语";
            case "ko": return "韩语";
            case "ru": return "俄语";
            case "fr": return "法语";
            case "de": return "德语";
            case "es": return "西班牙语";
            case "pt": return "葡萄牙语";
            case "it": return "意大利语";
            case "ar": return "阿拉伯语";
            case "vi": return "越南语";
            case "th": return "泰语";
            case "id": return "印尼语";
            case "tr": return "土耳其语";
            case "hi": return "印地语";
            default: return "「" + lang + "」";
        }
    }

    // ---------- 状态（前端面板轮询用） ----------

    public static JSONObject status(Context ctx) throws Exception {
        JSONObject out = new JSONObject();
        boolean installed = isInstalled(ctx);
        boolean bundled = hasBundled(ctx);
        out.put("installed", installed);
        out.put("bundled", bundled);
        out.put("downloading", false);
        out.put("percent", installed ? 100 : 0);
        out.put("stage", "");
        out.put("engine", "tinyasr");
        out.put("model", "TinyASR 中文包（INT4）");
        out.put("sizeMB", 42);
        out.put("error", "");
        return out;
    }

    /** 启动时调用：后台把 APK 里的模型解压出来，让第一次转写不用等 */
    public static void prepareBundled(Context ctx) {
        try {
            if (isInstalled(ctx) || !hasBundled(ctx)) return;
            Thread th = new Thread(() -> {
                try {
                    // 解压和转写共用 RUN_LOCK，解压期间来转写请求会排队等它完成
                    ensureExtracted(ctx);
                    Log.i(TAG, "bundled model extracted");
                } catch (Exception e) {
                    Log.e(TAG, "extract bundled model failed", e);
                }
            }, "tinyasr-extract");
            th.setDaemon(true);
            th.start();
        } catch (Throwable ignored) {
        }
    }

    /**
     * 转写音频文件（m4a/mp4 等，走系统 MediaExtractor + MediaCodec 解码）。
     * 返回和 CloudAsr 同结构的 JSON：{ language, full_text, segments, raw }
     */
    public static JSONObject transcribe(Context ctx, String audioPath) throws Exception {
        if (audioPath == null || audioPath.trim().isEmpty()) throw new IOException("音频文件不存在");
        File audioFile = new File(audioPath);
        if (!audioFile.exists() || audioFile.length() == 0) throw new IOException("音频文件不存在");

        synchronized (RUN_LOCK) {
            long t0 = System.currentTimeMillis();
            ensureLoaded(ctx);
            AudioDecoder decoder = null;
            long fileSession = 0;
            try {
                // 先解出全部 PCM（16k 单声道 float）。TinyASR 文件模式自带 VAD 和分句，
                // 静音段会被它自己忽略，所以这里不需要再切段。
                decoder = new AudioDecoder(audioFile.getAbsolutePath());
                float[] chunk = new float[16000];
                ByteArrayOutputStream baos = new ByteArrayOutputStream(1 << 20);
                int n;
                long totalSamples = 0;
                while ((n = decoder.read(chunk, chunk.length)) > 0) {
                    for (int i = 0; i < n; i++) {
                        int bits = Float.floatToIntBits(chunk[i]);
                        baos.write(bits & 0xFF);
                        baos.write((bits >> 8) & 0xFF);
                        baos.write((bits >> 16) & 0xFF);
                        baos.write((bits >> 24) & 0xFF);
                    }
                    totalSamples += n;
                }
                byte[] raw = baos.toByteArray();
                float[] pcm = new float[(int) totalSamples];
                ByteBuffer bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
                bb.asFloatBuffer().get(pcm);

                // 语种预判：中文包只认中文和英文（含共享英文词块），先听听是什么语言。
                // 认不出来的语种（日语/韩语/俄语…）如果装了 SenseVoice 就自动回退过去，
                // 没装就明确报错，别让用户对着一堆乱码或者空白发呆。
                long lidStart = System.currentTimeMillis();
                String lidLang = "";
                double lidProb = 0;
                boolean noSpeech = false;
                String[] lid = detectLanguage(ctx, pcm);
                if (lid != null) {
                    if (lid == NO_SPEECH) {
                        noSpeech = true;
                    } else {
                        lidLang = lid[0];
                        try {
                            lidProb = Double.parseDouble(lid[1]);
                        } catch (Exception ignored) {
                        }
                    }
                }
                long lidElapsed = System.currentTimeMillis() - lidStart;
                if (noSpeech) {
                    // 整段都没检测到人声（纯音乐 / 静音 / 纯环境音）：不用再跑识别，直接按「没说话」返回，
                    // 前端会照现有逻辑改走纯画面识别
                    Log.i(TAG, "no speech detected, skip transcription");
                    JSONObject empty = new JSONObject();
                    JSONObject rawOut = new JSONObject();
                    rawOut.put("engine", "local-tinyasr");
                    rawOut.put("model", "TinyASR-zh-INT4");
                    rawOut.put("no_speech", true);
                    rawOut.put("lid_ms", lidElapsed);
                    empty.put("language", "zh");
                    empty.put("full_text", "");
                    empty.put("segments", new JSONArray());
                    empty.put("raw", rawOut);
                    return empty;
                }
                if (!lidLang.isEmpty() && lidProb >= 0.5 && !zhPackSupports(lidLang)) {
                    if (senseVoiceSupports(lidLang) && LocalAsr.isInstalled(ctx)) {
                        Log.i(TAG, "lang " + lidLang + "(p=" + lidProb + ") -> fallback to SenseVoice");
                        JSONObject sv = LocalAsr.transcribe(ctx, audioPath);
                        JSONObject rawOut = sv.optJSONObject("raw");
                        if (rawOut == null) rawOut = new JSONObject();
                        rawOut.put("via", "tinyasr-lang-fallback");
                        rawOut.put("lang_detected", lidLang);
                        rawOut.put("lang_prob", Math.round(lidProb * 1000) / 1000.0);
                        sv.put("raw", rawOut);
                        return sv;
                    }
                    throw new IOException("识别到这段音频是" + langDisplayName(lidLang)
                            + "，内置模型只支持中文和英文；请到「设置 → 音频转写」切到「本地转写（SenseVoice，需下载）」并先下载模型后再试");
                }

                // 走 native 文件会话：分块 push，收集所有 piece 的词
                fileSession = TinyAsr.jniFileNew("zh-Hans");
                if (fileSession == 0) throw new IOException("创建识别会话失败：" + TinyAsr.jniLastError());
                List<JSONObject> words = new ArrayList<>();
                int CH = 16000;
                for (int off = 0; off < pcm.length; off += CH) {
                    int cnt = Math.min(CH, pcm.length - off);
                    TinyAsr.jniFilePush(fileSession, pcm, off, cnt);
                    drainPieces(fileSession, words);
                }
                TinyAsr.jniFileFinish(fileSession);
                drainPieces(fileSession, words);
                TinyAsr.jniFileFree(fileSession);
                fileSession = 0;

                // 词 -> 句子 segments + full_text
                JSONArray segments = new JSONArray();
                StringBuilder full = new StringBuilder();
                StringBuilder cur = new StringBuilder();
                double segStart = -1, segEnd = -1;
                for (JSONObject w : words) {
                    String text = w.optString("text", "");
                    if (text.isEmpty()) continue;
                    boolean join = w.optBoolean("join", false);
                    double ws = w.optDouble("start", 0);
                    double we = w.optDouble("end", 0);
                    // 句末标点或时间间隔超过 0.8s 就收一段
                    boolean gap = segEnd >= 0 && ws - segEnd > 0.8;
                    boolean punct = text.endsWith("。") || text.endsWith("！") || text.endsWith("？")
                            || text.endsWith(".") || text.endsWith("!") || text.endsWith("?")
                            || text.endsWith("\n");
                    if (cur.length() == 0) {
                        segStart = ws;
                    } else if (gap) {
                        // 时间断档明显（中间停了很久），结束上一段
                        flushSegment(segments, full, cur, segStart, segEnd);
                        segStart = ws;
                        cur.setLength(0);
                    }
                    if (cur.length() > 0 && !join) cur.append(' ');
                    cur.append(text);
                    segEnd = we;
                    if (punct) {
                        flushSegment(segments, full, cur, segStart, segEnd);
                        segStart = -1;
                    }
                }
                if (cur.length() > 0) flushSegment(segments, full, cur, segStart, segEnd);

                double audioSec = totalSamples / (double) SAMPLE_RATE;
                long elapsed = System.currentTimeMillis() - t0;
                Log.i(TAG, String.format("done: audio=%.1fs words=%d segs=%d time=%.1fs",
                        audioSec, words.size(), segments.length(), elapsed / 1000.0));

                JSONObject rawOut = new JSONObject();
                rawOut.put("engine", "local-tinyasr");
                rawOut.put("model", "TinyASR-zh-INT4");
                rawOut.put("audio_sec", Math.round(audioSec * 10) / 10.0);
                rawOut.put("elapsed_ms", elapsed);
                if (!lidLang.isEmpty()) {
                    rawOut.put("lang_detected", lidLang);
                    rawOut.put("lang_prob", Math.round(lidProb * 1000) / 1000.0);
                    rawOut.put("lid_ms", lidElapsed);
                }

                JSONObject out = new JSONObject();
                out.put("language", "zh");
                out.put("full_text", full.toString().trim());
                out.put("segments", segments);
                out.put("raw", rawOut);
                return out;
            } catch (IOException e) {
                throw e;
            } catch (Exception e) {
                throw new IOException("TinyASR 转写失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()), e);
            } finally {
                if (fileSession != 0) {
                    try {
                        TinyAsr.jniFileFree(fileSession);
                    } catch (Throwable ignored) {
                    }
                }
                if (decoder != null) decoder.release();
            }
        }
    }

    private static void flushSegment(JSONArray segments, StringBuilder full, StringBuilder cur, double start, double end) throws Exception {
        String text = cur.toString().trim();
        cur.setLength(0);
        if (text.isEmpty()) return;
        JSONObject seg = new JSONObject();
        seg.put("start", Math.max(0, Math.round(start * 100) / 100.0));
        seg.put("end", Math.max(0, Math.round(end * 100) / 100.0));
        seg.put("text", text);
        segments.put(seg);
        if (full.length() > 0) full.append(' ');
        full.append(text);
    }

    /** 把一次 next 返回的 JSON 词数组合并进 words（tinyasr 的 piece JSON 是数组） */
    private static void drainPieces(long session, List<JSONObject> words) {
        String js;
        while ((js = TinyAsr.jniFileNext(session)) != null) {
            try {
                JSONArray arr = new JSONArray(js);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject w = arr.optJSONObject(i);
                    if (w != null) words.add(w);
                }
            } catch (Exception e) {
                Log.w(TAG, "bad piece json: " + js, e);
            }
        }
    }

    // ---------- native 声明 ----------

    private static native int jniVersion();
    private static native boolean jniLoad(String asrPath, String vadPath, String paraPath, int threads);
    private static native void jniUnload();
    private static native String jniLastError();
    private static native int jniLangCount();
    private static native String jniLangAt(int i);
    private static native long jniFileNew(String lang);
    private static native void jniFilePush(long session, float[] pcm, int offset, int count);
    private static native String jniFileNext(long session);
    private static native void jniFileFinish(long session);
    private static native void jniFileFree(long session);
    private static native boolean jniLidLoad(String lidPath, String vadPath, int threads);
    private static native void jniLidUnload();
    private static native String jniLidDetect(float[] pcm, int count, String candidates);

    /**
     * 音频解码器（和 LocalAsr 里那套同源）：MediaExtractor + MediaCodec 把音轨解成 16k 单声道 float PCM。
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

        private double step = 1.0;
        private double frac = 0;
        private float prev = 0;
        private boolean rsStarted = false;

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
            step = srcRate / (double) SAMPLE_RATE;
        }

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
                    step = srcRate / (double) SAMPLE_RATE;
                    frac = 0;
                    rsStarted = false;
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
