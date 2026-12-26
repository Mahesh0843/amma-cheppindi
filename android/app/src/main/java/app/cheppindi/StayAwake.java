package app.cheppindi;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import android.os.PowerManager;

/** Shows that the assistant will answer, and stops Android from pausing the app while it waits or talks. */
public class StayAwake extends Service {
  private PowerManager.WakeLock lock;

  static void start(Context c) { c.startForegroundService(new Intent(c, StayAwake.class)); }
  static void stop(Context c) { c.stopService(new Intent(c, StayAwake.class)); }

  @Override public int onStartCommand(Intent intent, int flags, int id) {
    getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("answer", "Answering calls", NotificationManager.IMPORTANCE_LOW));
    PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
    startForeground(1, new Notification.Builder(this, "answer").setSmallIcon(R.drawable.ic_call).setContentTitle("Your assistant will answer the next call")
        .setContentText("Tap to open the app and stop it.").setContentIntent(open).setOngoing(true).build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
    if (lock == null) {
      lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cheppindi:call");
      lock.acquire(60 * 60 * 1000L); // never longer than an hour
    }
    return START_NOT_STICKY;
  }

  @Override public void onDestroy() { if (lock != null && lock.isHeld()) lock.release(); }
  @Override public IBinder onBind(Intent intent) { return null; }
}
