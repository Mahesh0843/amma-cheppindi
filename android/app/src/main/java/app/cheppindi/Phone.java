package app.cheppindi;

import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.IBinder;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.ByteArrayOutputStream;
import org.json.JSONObject;
import rikka.shizuku.Shizuku;

/** What the pages can ask of the phone, as window.Phone. Answers arrive at window.fromPhone(kind, value). */
public class Phone {
  private static final String SHIZUKU = "moe.shizuku.privileged.api";
  private static final int SEND_BYTES = 3200; // a tenth of a second at a time

  private final MainActivity app;
  private final Shizuku.UserServiceArgs helper;
  private volatile ICallLine line;
  private volatile boolean busy;
  private int wantedSeconds;

  Phone(MainActivity app) {
    this.app = app;
    helper = new Shizuku.UserServiceArgs(new ComponentName(app, CallService.class)).daemon(false).processNameSuffix("call").version(2);
    Shizuku.addRequestPermissionResultListener((code, result) -> tell("setup", ""));
    Shizuku.addBinderReceivedListenerSticky(() -> tell("setup", ""));
    Shizuku.addBinderDeadListener(() -> tell("setup", ""));
  }

  private void tell(String kind, String value) {
    if (kind.equals("event") && value.equals("ended")) { busy = false; app.later(() -> { if (!busy) StayAwake.stop(app); }, 20_000); } // time to send the note
    app.run("window.fromPhone?.(" + JSONObject.quote(kind) + "," + JSONObject.quote(value) + ")");
  }

  private void fail(String why) {
    if (!busy) return;
    tell("event", "error " + why);
    tell("event", "ended");
  }

  private final ICallEvents events = new ICallEvents.Stub() {
    private final ByteArrayOutputStream heard = new ByteArrayOutputStream();
    @Override public synchronized void sound(byte[] pcm) {
      heard.write(pcm, 0, pcm.length);
      if (heard.size() < SEND_BYTES) return;
      tell("sound", Base64.encodeToString(heard.toByteArray(), Base64.NO_WRAP));
      heard.reset();
    }
    @Override public void event(String what) { tell("event", what); }
  };

  private final ServiceConnection connection = new ServiceConnection() {
    @Override public void onServiceConnected(ComponentName name, IBinder binder) {
      line = ICallLine.Stub.asInterface(binder);
      if (busy) begin();
    }
    @Override public void onServiceDisconnected(ComponentName name) { line = null; fail("The phone helper stopped."); }
  };

  private void begin() {
    try { line.answer(wantedSeconds, events); } catch (Exception e) { fail("The phone helper did not start."); }
  }

  /** "ready", or what is missing: "install", "start" or "allow". */
  @JavascriptInterface public String setup() {
    if (Shizuku.pingBinder()) return Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED ? "ready" : "allow";
    try { app.getPackageManager().getPackageInfo(SHIZUKU, 0); return "start"; } catch (PackageManager.NameNotFoundException e) { return "install"; }
  }

  /** Takes the owner to the next step of the setup. */
  @JavascriptInterface public void fixSetup() {
    app.runOnUiThread(() -> {
      String missing = setup();
      if (missing.equals("allow")) { Shizuku.requestPermission(1); return; }
      Intent open = missing.equals("start") ? app.getPackageManager().getLaunchIntentForPackage(SHIZUKU)
          : new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + SHIZUKU));
      if (open != null) app.open(open);
    });
  }

  /** Answers one call, whoever it is, after it has rung for `seconds`. */
  @JavascriptInterface public void answerNext(int seconds) {
    app.runOnUiThread(() -> {
      if (busy) return;
      busy = true;
      wantedSeconds = seconds;
      try {
        if (!setup().equals("ready")) { fail("Shizuku is not ready."); return; }
        StayAwake.start(app);
        if (line != null && line.asBinder().pingBinder()) begin(); else Shizuku.bindUserService(helper, connection);
      } catch (RuntimeException e) { fail(String.valueOf(e.getMessage())); }
    });
  }

  @JavascriptInterface public void play(String base64) {
    try {
      byte[] pcm = Base64.decode(base64, Base64.DEFAULT);
      ICallLine l = line;
      for (int at = 0; at < pcm.length; at += 32000) l.play(java.util.Arrays.copyOfRange(pcm, at, Math.min(pcm.length, at + 32000)));
      l.mark();
    } catch (Exception e) { fail("The voice did not reach the call."); }
  }

  @JavascriptInterface public void hangUp() { try { if (line != null) line.hangUp(); } catch (Exception ignored) { } }
  @JavascriptInterface public void stop() { try { if (line != null) line.stop(); else fail("Stopped."); } catch (Exception ignored) { } }

  void close() {
    stop();
    StayAwake.stop(app);
    try { if (line != null) Shizuku.unbindUserService(helper, connection, true); } catch (RuntimeException ignored) { }
  }
}
