package com.bilinote.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Build;

/**
 * 后台识别完成时弹系统通知：应用在后台时，每完成一个任务（成功或失败）发一条通知，点通知回到 App。
 * 应用在前台时不发，不打扰正在看屏幕的用户。
 */
public class TaskNotifier {
    private static final String CHANNEL_ID = "bilinote_task_done";
    private static final String CHANNEL_NAME = "识别任务通知";

    /** 创建通知渠道（Android 8+ 必须先建渠道才能发通知） */
    public static void ensureChannel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("后台识别任务完成或失败时通知");
        channel.enableVibration(true);
        nm.createNotificationChannel(channel);
    }

    /** 通知里显示的应用图标（粉色小电视），系统通知栏右侧会显示它；拿不到就返回 null，不影响通知本身 */
    public static Bitmap appIcon(Context ctx) {
        try {
            Drawable icon = ctx.getPackageManager().getApplicationIcon(ctx.getPackageName());
            int size = Math.max(96, Math.round(64 * ctx.getResources().getDisplayMetrics().density));
            Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            icon.setBounds(0, 0, size, size);
            icon.draw(canvas);
            return bitmap;
        } catch (Exception e) {
            return null;
        }
    }

    /** 发一条任务完成通知；返回 true 表示真的弹出来了（前台或没权限时返回 false） */
    public static boolean notifyFinished(Context ctx, String taskId, String title, boolean success, String message) {
        // 应用在前台就不发：用户正在看屏幕，自己能看见进度
        if (MainActivity.isAppForeground()) return false;
        if (Build.VERSION.SDK_INT >= 33
                && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return false;
        ensureChannel(ctx);

        String videoTitle = title == null ? "" : title.trim();
        if (videoTitle.length() > 40) videoTitle = videoTitle.substring(0, 40) + "…";
        String head = success ? "识别完成" : "识别失败";
        String body;
        if (success) {
            body = videoTitle.isEmpty() ? "笔记已生成，点击查看" : "《" + videoTitle + "》笔记已生成，点击查看";
        } else {
            String reason = message == null ? "" : message.trim();
            if (reason.length() > 80) reason = reason.substring(0, 80) + "…";
            body = (videoTitle.isEmpty() ? "" : "《" + videoTitle + "》：") + (reason.isEmpty() ? "生成失败" : reason);
        }

        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int requestCode = taskId == null || taskId.isEmpty() ? 0 : taskId.hashCode();
        PendingIntent pi = PendingIntent.getActivity(
                ctx, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder = new Notification.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_note)
                .setLargeIcon(appIcon(ctx))
                .setColor(0xFFFB5B87)
                .setContentTitle(head)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setCategory(Notification.CATEGORY_STATUS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true);

        // 每个任务用不同的通知 id，多项完成时每条都能单独显示
        int noteId = taskId == null || taskId.isEmpty()
                ? (int) (System.currentTimeMillis() & 0x7fffffff)
                : (("bilinote-task:" + taskId).hashCode() & 0x7fffffff);
        try {
            nm.notify(noteId, builder.build());
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
