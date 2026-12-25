package com.bilinote.android;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.util.Base64;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/** 手机本地媒体处理：提取音轨、抽帧拼图（替代原后端的 ffmpeg/Pillow） */
public class MediaProc {

    /** 从视频中提取音轨（AAC → m4a），不重新编码 */
    public static File extractAudioFromVideo(String videoPath, File outFile) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        MediaMuxer muxer = null;
        try {
            extractor.setDataSource(videoPath);
            int audioTrack = -1;
            MediaFormat audioFormat = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat fmt = extractor.getTrackFormat(i);
                String mime = fmt.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    audioTrack = i;
                    audioFormat = fmt;
                    break;
                }
            }
            if (audioTrack < 0 || audioFormat == null) throw new IOException("NO_AUDIO_TRACK:该视频没有音轨");
            extractor.selectTrack(audioTrack);

            int bufferSize = 1 << 20;
            try {
                if (audioFormat.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    bufferSize = Math.max(bufferSize, audioFormat.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                }
            } catch (Exception ignored) {
            }
            ByteBuffer buffer = ByteBuffer.allocate(bufferSize);

            File parent = outFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            if (outFile.exists()) outFile.delete();

            muxer = new MediaMuxer(outFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int trackIndex = muxer.addTrack(audioFormat);
            muxer.start();

            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            int samples = 0;
            while (true) {
                int size = extractor.readSampleData(buffer, 0);
                if (size < 0) break;
                long pts = extractor.getSampleTime();
                if (pts < 0) break;
                info.offset = 0;
                info.size = size;
                info.presentationTimeUs = pts;
                info.flags = (extractor.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                        ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                muxer.writeSampleData(trackIndex, buffer, info);
                samples++;
                if (!extractor.advance()) break;
            }
            if (samples == 0) throw new IOException("NO_AUDIO_TRACK:未读取到音轨数据");
            muxer.stop();
            muxer.release();
            muxer = null;
            return outFile;
        } catch (Exception e) {
            if (e instanceof IOException) throw (IOException) e;
            throw new IOException("提取音轨失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
        } finally {
            try {
                extractor.release();
            } catch (Exception ignored) {
            }
            if (muxer != null) {
                try {
                    muxer.release();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private static Bitmap rotateIfNeeded(Bitmap src, int rotation) {
        if (rotation != 90 && rotation != 270) return src;
        Matrix m = new Matrix();
        m.postRotate(rotation);
        Bitmap out = Bitmap.createBitmap(src, 0, 0, src.getWidth(), src.getHeight(), m, true);
        if (out != src) src.recycle();
        return out;
    }

    private static void flushGrid(Bitmap grid, List<String> images) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        grid.compress(Bitmap.CompressFormat.JPEG, 80, baos);
        String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        images.add("data:image/jpeg;base64," + b64);
    }

    /**
     * 按间隔抽帧并按 cols x rows 拼成带时间戳的网格图（JPEG base64 data URL）。
     * 为控制手机内存与模型请求体量，最多采样约 160 帧（长视频会自适应放大取帧间隔）。
     * 取帧用精确帧（失败回退关键帧），并对画面做感知签名去重：
     * 与任一已保留帧几乎相同（16x16 灰度平均绝对差 &lt; 6）的帧会被跳过，避免网格出现大量重复画面。
     */
    public static JSONArray extractFrames(String videoPath, int intervalSec, int cols, int rows) throws IOException {
        intervalSec = Math.max(1, Math.min(60, intervalSec));
        cols = Math.max(1, Math.min(10, cols));
        rows = Math.max(1, Math.min(10, rows));

        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        List<String> images = new ArrayList<>();
        Bitmap grid = null;
        try {
            mmr.setDataSource(videoPath);
            String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            long durationMs = 0;
            try {
                durationMs = Long.parseLong(durStr == null ? "0" : durStr);
            } catch (Exception ignored) {
            }
            if (durationMs <= 0) throw new IOException("无法读取视频时长");
            int rotation = 0;
            try {
                String rot = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
                rotation = Integer.parseInt(rot == null ? "0" : rot);
            } catch (Exception ignored) {
            }

            final int maxFrames = 160;
            long stepMs = intervalSec * 1000L;
            long estimated = durationMs / stepMs + 1;
            if (estimated > maxFrames) {
                stepMs = (long) Math.ceil((double) durationMs / maxFrames);
                stepMs = Math.max(1000L, (stepMs / 1000L) * 1000L + (stepMs % 1000 == 0 ? 0 : 1000L));
            }

            int cellW = 960;
            int cellH = 540;
            while ((long) cols * cellW * rows * cellH > 12_000_000L && cellW > 240) {
                cellW /= 2;
                cellH /= 2;
            }

            Paint bmpPaint = new Paint(Paint.FILTER_BITMAP_FLAG);
            Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            strokePaint.setTextSize(cellW >= 640 ? 44f : 30f);
            strokePaint.setTypeface(Typeface.DEFAULT_BOLD);
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeWidth(5f);
            strokePaint.setColor(Color.BLACK);
            Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            fillPaint.setTextSize(cellW >= 640 ? 44f : 30f);
            fillPaint.setTypeface(Typeface.DEFAULT_BOLD);
            fillPaint.setStyle(Paint.Style.FILL);
            fillPaint.setColor(Color.YELLOW);

            int placed = 0;
            int frames = 0;
            int skippedDup = 0;
            List<byte[]> keptSignatures = new ArrayList<>();
            for (long ts = 0; ts < durationMs && frames < maxFrames; ts += stepMs) {
                Bitmap frame = null;
                try {
                    // 快速取关键帧：GOP 大于采样间隔时同一关键帧会被反复采到，交给下面的签名去重剔除
                    // （不用 OPTION_CLOSEST：实测精确逐帧 seek 比关键帧模式慢 20 倍，9 分钟视频抽帧要 5 分钟）
                    frame = mmr.getFrameAtTime(ts * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (frame == null) frame = mmr.getFrameAtTime(ts * 1000L, MediaMetadataRetriever.OPTION_CLOSEST);
                } catch (Exception ignored) {
                }
                if (frame == null) continue;
                frames++;

                // 画面去重：与任意已保留帧几乎相同则跳过（不占网格位）
                byte[] sig = frameSignature(frame);
                boolean dup = false;
                for (byte[] kept : keptSignatures) {
                    if (meanAbsDiff(sig, kept) < 10) { dup = true; break; }
                }
                if (dup) {
                    skippedDup++;
                    frame.recycle();
                    continue;
                }
                keptSignatures.add(sig);

                frame = rotateIfNeeded(frame, rotation);

                if (grid == null) {
                    grid = Bitmap.createBitmap(cols * cellW, rows * cellH, Bitmap.Config.ARGB_8888);
                    Canvas gc = new Canvas(grid);
                    gc.drawColor(Color.WHITE);
                }

                // 画到单个单元格（保持比例居中黑边）
                Bitmap cell = Bitmap.createBitmap(cellW, cellH, Bitmap.Config.ARGB_8888);
                Canvas cc = new Canvas(cell);
                cc.drawColor(Color.BLACK);
                float scale = Math.min((float) cellW / frame.getWidth(), (float) cellH / frame.getHeight());
                int dw = Math.max(1, (int) (frame.getWidth() * scale));
                int dh = Math.max(1, (int) (frame.getHeight() * scale));
                int dx = (cellW - dw) / 2;
                int dy = (cellH - dh) / 2;
                cc.drawBitmap(frame, null, new Rect(dx, dy, dx + dw, dy + dh), bmpPaint);
                frame.recycle();

                String label = String.format(java.util.Locale.ROOT, "%02d:%02d",
                        (int) (ts / 60000), (int) ((ts / 1000) % 60));
                float textY = cellW >= 640 ? 52f : 36f;
                cc.drawText(label, 14f, textY, strokePaint);
                cc.drawText(label, 14f, textY, fillPaint);

                int idx = placed;
                int gx = (idx % cols) * cellW;
                int gy = (idx / cols) * cellH;
                Canvas gc = new Canvas(grid);
                gc.drawBitmap(cell, gx, gy, null);
                cell.recycle();
                placed++;

                if (placed >= cols * rows) {
                    flushGrid(grid, images);
                    grid.recycle();
                    grid = null;
                    placed = 0;
                }
            }
            if (grid != null && placed > 0) {
                flushGrid(grid, images);
                grid.recycle();
                grid = null;
            }
            android.util.Log.i("MediaProc", "extractFrames sampled=" + frames + " skippedDup=" + skippedDup + " grids=" + images.size());
            if (images.isEmpty()) throw new IOException("视频抽帧失败（未取到有效画面）");
            JSONArray arr = new JSONArray();
            for (String img : images) arr.put(img);
            return arr;
        } catch (Exception e) {
            if (e instanceof IOException) throw (IOException) e;
            throw new IOException("视频抽帧失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
        } finally {
            try {
                mmr.release();
            } catch (Exception ignored) {
            }
            if (grid != null) {
                try {
                    grid.recycle();
                } catch (Exception ignored) {
                }
            }
        }
    }

    /** 帧画面感知签名：裁掉底部 20%（字幕区，避免同画面换字幕被误判为不同），再缩到 16x16 灰度 */
    private static byte[] frameSignature(Bitmap src) {
        int cropH = Math.max(1, (int) (src.getHeight() * 0.8f));
        Bitmap top = Bitmap.createBitmap(src, 0, 0, src.getWidth(), cropH);
        Bitmap small = Bitmap.createScaledBitmap(top, 16, 16, true);
        if (top != src && top != small) top.recycle();
        int[] px = new int[256];
        small.getPixels(px, 0, 16, 0, 0, 16, 16);
        if (small != src) small.recycle();
        byte[] sig = new byte[256];
        for (int i = 0; i < 256; i++) {
            int c = px[i];
            int r = (c >> 16) & 0xFF, g = (c >> 8) & 0xFF, b = c & 0xFF;
            sig[i] = (byte) ((r * 299 + g * 587 + b * 114) / 1000);
        }
        return sig;
    }

    /** 两个灰度签名的平均绝对差（0-255） */
    private static int meanAbsDiff(byte[] a, byte[] b) {
        long sum = 0;
        for (int i = 0; i < a.length; i++) sum += Math.abs((a[i] & 0xFF) - (b[i] & 0xFF));
        return (int) (sum / a.length);
    }

    /** 按时间点截取单帧画面（返回 JPEG base64 data URL），用于「原片截图」格式 */
    public static String extractScreenshot(String videoPath, int timestampSec) throws IOException {
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(videoPath);
            int rotation = 0;
            try {
                String rot = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
                rotation = Integer.parseInt(rot == null ? "0" : rot);
            } catch (Exception ignored) {
            }
            long tsUs = Math.max(0, timestampSec) * 1_000_000L;
            Bitmap frame = null;
            try {
                frame = mmr.getFrameAtTime(tsUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                if (frame == null) frame = mmr.getFrameAtTime(tsUs, MediaMetadataRetriever.OPTION_CLOSEST);
            } catch (Exception ignored) {
            }
            if (frame == null) throw new IOException("无法截取该时间点的画面");
            frame = rotateIfNeeded(frame, rotation);
            int maxWidth = 1280;
            if (frame.getWidth() > maxWidth) {
                int h = Math.max(1, (int) ((float) frame.getHeight() * maxWidth / frame.getWidth()));
                Bitmap scaled = Bitmap.createScaledBitmap(frame, maxWidth, h, true);
                if (scaled != frame) frame.recycle();
                frame = scaled;
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            frame.compress(Bitmap.CompressFormat.JPEG, 82, baos);
            frame.recycle();
            return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            if (e instanceof IOException) throw (IOException) e;
            throw new IOException("截图失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
        } finally {
            try {
                mmr.release();
            } catch (Exception ignored) {
            }
        }
    }
}
