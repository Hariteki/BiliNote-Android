package com.bilinote.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** 后台保活：识别时开前台服务 + 唤醒锁 + Wi-Fi 锁，切后台、锁屏也不被系统掐掉；任务结束就停 */
public class KeepAliveService extends Service {
    private static final String CHANNEL_ID = "bilinote_keep_alive";
    private static final String CHANNEL_NAME = "识别保活";
    private static final int NOTIF_ID = 10001;
    private static final String EXTRA_TITLE = "title";
    private static final String EXTRA_HEADING = "heading";
    private static final String ACTION_STOP = "com.bilinote.android.action.KEEP_ALIVE_STOP";

    // 服务现在开着没有（给前端查状态用）
    private static volatile boolean running = false;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private String title = "";
    private String heading = "";

    public static boolean isRunning() {
        return running;
    }

    /** 开保活（或更新通知文字）：title 是视频标题，heading 是通知标题行；拉不起来返回 false，不崩 */
    public static boolean start(Context ctx, String title, String heading) {
        try {
            Intent intent = new Intent(ctx, KeepAliveService.class);
            intent.putExtra(EXTRA_TITLE, title == null ? "" : title);
            intent.putExtra(EXTRA_HEADING, heading == null ? "" : heading);
            ctx.startForegroundService(intent);
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    /** 停保活，通知和锁一起收掉 */
    public static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, KeepAliveService.class));
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        title = intent == null ? "" : intent.getStringExtra(EXTRA_TITLE);
        if (title == null) title = "";
        heading = intent == null ? "" : intent.getStringExtra(EXTRA_HEADING);
        if (heading == null) heading = "";
        try {
            // 安卓 10 起必须带前台服务类型（dataSync：处理数据）
            startForeground(NOTIF_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            running = true;
        } catch (Throwable e) {
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        acquireLocks();
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        // 安卓 15 的 6 小时上限到了，自己收尾
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // 最近任务里划掉了 App，网页都没了，保活一起停
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        releaseLocks();
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {
        }
        // 保活停了，让界面把网页暂停回后台状态
        try {
            MainActivity.onKeepAliveStopped();
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** 保活通知渠道：低优先级，不响不震 */
    private static void ensureChannel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("后台识别时保持 App 运行");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        nm.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        String t = title == null ? "" : title.trim();
        if (t.length() > 30) t = t.substring(0, 30) + "…";
        String text = t.isEmpty() ? "后台处理中，点击返回" : "《" + t + "》正在后台处理，点击返回";
        String h = heading == null ? "" : heading.trim();
        if (h.isEmpty()) h = "哔哩笔记正在识别";

        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_note)
                .setLargeIcon(TaskNotifier.appIcon(this))
                .setColor(0xFFFB5B87)
                .setContentTitle(h)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT >= 31) {
            // 安卓 12+ 默认要等 10 秒才显示，这里让它马上出来
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return builder.build();
    }

    /** 抓 CPU 唤醒锁（锁屏不让 CPU 睡）和 Wi-Fi 锁（锁屏不断网） */
    private void acquireLocks() {
        if (wakeLock == null) {
            try {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BiliNote:keepAlive");
                    wakeLock.setReferenceCounted(false);
                }
            } catch (Throwable ignored) {
                wakeLock = null;
            }
        }
        try {
            if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire();
        } catch (Throwable ignored) {
        }

        if (wifiLock == null) {
            try {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "BiliNote:keepAliveWifi");
                    wifiLock.setReferenceCounted(false);
                }
            } catch (Throwable ignored) {
                wifiLock = null;
            }
        }
        try {
            if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();
        } catch (Throwable ignored) {
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Throwable ignored) {
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Throwable ignored) {
        }
        wakeLock = null;
        wifiLock = null;
    }
}
