package app.cheppindi.line;

// One question: can this phone let a program hear a caller and speak to them, without root?
//
// Runs on the phone as Android's "shell" user, started from a computer by phone/test.mjs.
//   check   needs no call. Shows what the phone offers.
//   call    waits for one incoming call, answers it, plays beeps, repeats the caller's voice, hangs up.
//   solo    needs no second phone: uses a call you are already in, such as a customer care menu.
//   tidy    turns the microphone back on, in case a test was cut off.
// The sound is never saved or sent anywhere, and the caller's number is never read.
//
// The idea of using the shell user for call sound was learned from https://github.com/hari7993/bittu (MIT).

import android.annotation.SuppressLint;
import android.app.Application;
import android.app.Instrumentation;
import android.content.AttributionSource;
import android.content.Context;
import android.content.ContextWrapper;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Looper;
import android.os.Process;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.util.ArrayList;
import java.util.List;

// This runs as the shell user, which holds these permissions; an app never could.
@SuppressLint({"MissingPermission", "WrongConstant", "PrivateApi", "DiscouragedPrivateApi", "StaticFieldLeak"})
public class CallTest {
  static final int RATE = 16000;
  static final int FRAME = RATE / 50; // 20 ms
  static final String SHELL = "com.android.shell";
  static final int IDLE = 0, RINGING = 1, IN_CALL = 2;
  static final int CALL_LINE = AudioDeviceInfo.TYPE_TELEPHONY;

  static Context context;
  static AudioManager audio;
  static volatile boolean answered;

  // ---- sound that needs no phone, so it can be checked on a computer ----

  /** Beeps, each a quarter of a second with a quarter of a second of quiet after it. */
  static short[] beeps(int count, int pitch) {
    int half = RATE / 4;
    short[] out = new short[count * half * 2];
    for (int b = 0; b < count; b++)
      for (int i = 0; i < half; i++) {
        double edge = Math.min(1, Math.min(i, half - 1 - i) / 160.0); // soft edges, no clicks
        out[b * half * 2 + i] = (short) (Math.sin(2 * Math.PI * pitch * i / RATE) * 9000 * edge);
      }
    return out;
  }

  static int loudness(short[] s, int n) {
    double sum = 0;
    for (int i = 0; i < n; i++) sum += (double) s[i] * s[i];
    return n == 0 ? 0 : (int) Math.sqrt(sum / n);
  }

  /** How much of the sound is one pure note: 1 for only that note, near 0 for voices and noise. */
  static double noteShare(short[] s, int n, int pitch) {
    double re = 0, im = 0, all = 0;
    for (int i = 0; i < n; i++) {
      double angle = 2 * Math.PI * pitch * i / RATE;
      re += s[i] * Math.cos(angle);
      im += s[i] * Math.sin(angle);
      all += (double) s[i] * s[i];
    }
    return all == 0 ? 0 : 2 * (re * re + im * im) / (n * all);
  }

  /** Gives sound back a fixed time after it went in. */
  static class Delay {
    final short[] kept;
    int at;
    Delay(int samples) { kept = new short[samples]; }
    void pass(short[] frame) {
      for (int i = 0; i < frame.length; i++) {
        short old = kept[at];
        kept[at] = frame[i];
        frame[i] = old;
        at = (at + 1) % kept.length;
      }
    }
  }

  // ---- the phone ----

  static void say(String s) { System.out.println(s); System.out.flush(); }

  static String why(Throwable t) {
    while (t.getCause() != null && (t instanceof InvocationTargetException || t.getMessage() == null)) t = t.getCause();
    return t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
  }

  static String run(String... command) {
    StringBuilder out = new StringBuilder();
    try {
      java.lang.Process p = new ProcessBuilder(command).redirectErrorStream(true).start();
      BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()));
      for (String line; (line = r.readLine()) != null; ) out.append(line).append('\n');
      p.waitFor();
    } catch (Exception e) { say("  could not run " + command[0] + ": " + why(e)); }
    return out.toString();
  }

  /** Only the call state is kept from Android's answer; the number in it is thrown away. With two SIMs the busiest wins. */
  static int callState() {
    int state = -1;
    java.util.regex.Matcher m = java.util.regex.Pattern.compile("mCallState=(\\d)").matcher(run("dumpsys", "telephony.registry"));
    while (m.find()) state = Math.max(state, Integer.parseInt(m.group(1)));
    return state;
  }

  static boolean waitFor(int state, int ms) throws InterruptedException {
    for (long end = System.currentTimeMillis() + ms; System.currentTimeMillis() < end; Thread.sleep(250)) if (callState() == state) return true;
    return false;
  }

  /** Android checks that sound requests come from an app owned by the same user. For the shell user that is the shell app. */
  static class ShellContext extends ContextWrapper {
    ShellContext(Context base) { super(base); }
    @Override public String getPackageName() { return SHELL; }
    @Override public String getOpPackageName() { return SHELL; }
    @Override public Context getApplicationContext() { return this; }
    @Override public AttributionSource getAttributionSource() {
      return new AttributionSource.Builder(Process.myUid()).setPackageName(SHELL).build();
    }
  }

  public static void connect() throws Exception {
    Class<?> type = Class.forName("android.app.ActivityThread");
    Object thread = type.getMethod("currentActivityThread").invoke(null); // already there when Shizuku started us
    if (thread == null) thread = type.getMethod("systemMain").invoke(null);
    Context system = (Context) type.getMethod("getSystemContext").invoke(thread);
    context = new ShellContext(system.createPackageContext(SHELL, 0));
    try {
      Field app = type.getDeclaredField("mInitialApplication");
      app.setAccessible(true);
      app.set(thread, Instrumentation.newApplication(Application.class, context));
    } catch (Throwable e) { say("  note: " + why(e)); }
    audio = AudioManager.class.getConstructor(Context.class).newInstance(context);
  }

  static AudioFormat format(int channel) {
    return new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(channel).build();
  }

  // ---- three ways to speak into the call ----

  static final String[] SPEAK = { "Android's call assistant", "voice sent to the call line", "media sent to the call line" };

  static AudioTrack speaker(int way) throws Throwable {
    AudioTrack t;
    if (way == 0) {
      t = (AudioTrack) AudioManager.class.getMethod("getCallUplinkInjectionAudioTrack", AudioFormat.class).invoke(audio, format(AudioFormat.CHANNEL_OUT_MONO));
    } else {
      AudioTrack.Builder b = new AudioTrack.Builder()
          .setAudioAttributes(new AudioAttributes.Builder()
              .setUsage(way == 1 ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
          .setAudioFormat(format(AudioFormat.CHANNEL_OUT_MONO))
          .setBufferSizeInBytes(Math.max(AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), RATE / 5 * 2));
      if (Build.VERSION.SDK_INT >= 34) b.setContext(context);
      t = b.build();
    }
    if (t == null || t.getState() != AudioTrack.STATE_INITIALIZED) throw new IllegalStateException("the player did not start");
    for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (d.getType() == CALL_LINE) t.setPreferredDevice(d);
    return t;
  }

  static int goesTo(AudioTrack t) { AudioDeviceInfo d = t.getRoutedDevice(); return d == null ? -1 : d.getType(); }

  static String place(int type) {
    return type == CALL_LINE ? "the call" : type == 1 ? "the earpiece" : type == 2 ? "the loudspeaker" : type == -1 ? "unknown" : "device type " + type;
  }

  /** Writes without ever getting stuck, giving up if the phone stops taking sound. */
  static boolean play(AudioTrack t, short[] sound) throws InterruptedException {
    long stuckAt = System.currentTimeMillis() + 2000;
    for (int at = 0; at < sound.length; ) {
      int n = t.write(sound, at, Math.min(FRAME, sound.length - at), AudioTrack.WRITE_NON_BLOCKING);
      if (n < 0) return false;
      if (n > 0) { at += n; stuckAt = System.currentTimeMillis() + 2000; continue; }
      if (System.currentTimeMillis() > stuckAt) return false;
      Thread.sleep(10);
    }
    return true;
  }

  static void close(AudioTrack t) { try { t.stop(); } catch (Throwable ignored) { } try { t.release(); } catch (Throwable ignored) { } }
  static void close(AudioRecord r) { try { r.stop(); } catch (Throwable ignored) { } try { r.release(); } catch (Throwable ignored) { } }

  /** One beep for the first way, two for the second, three for the third. Returns the first way that reaches the call, or -1. */
  static int beepRound(String name, int pitch) throws InterruptedException {
    int best = -1;
    for (int way = 0; way < SPEAK.length && callState() == IN_CALL; way++) {
      AudioTrack t = null;
      try {
        t = speaker(way);
        t.play();
        boolean sent = play(t, beeps(way + 1, pitch));
        int to = goesTo(t);
        Thread.sleep(500); // let the last beep leave
        say("SPEAK " + name + " " + (way + 1) + " " + (!sent ? "stuck" : to == CALL_LINE ? "call" : "elsewhere") + " | " + SPEAK[way] + " went to " + place(to));
        if (sent && to == CALL_LINE && best < 0) best = way;
      } catch (Throwable e) {
        say("SPEAK " + name + " " + (way + 1) + " refused | " + SPEAK[way] + ": " + why(e));
      } finally { if (t != null) close(t); }
      Thread.sleep(700);
    }
    return best;
  }

  // ---- three ways to hear the caller ----

  static final String[] HEAR = { "Android's call assistant", "the caller's side of the call", "both sides of the call" };

  static AudioRecord listener(int way) throws Throwable {
    AudioRecord r = way == 0
        ? (AudioRecord) AudioManager.class.getMethod("getCallDownlinkExtractionAudioRecord", AudioFormat.class).invoke(audio, format(AudioFormat.CHANNEL_IN_MONO))
        : new AudioRecord.Builder().setContext(context).setAudioSource(way == 1 ? MediaRecorder.AudioSource.VOICE_DOWNLINK : MediaRecorder.AudioSource.VOICE_CALL)
            .setAudioFormat(format(AudioFormat.CHANNEL_IN_MONO)).setBufferSizeInBytes(RATE / 5 * 2).build();
    if (r == null || r.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("the listener did not start");
    return r;
  }

  /** Repeats the caller's voice about a second later. Returns true once a real voice was heard. */
  static boolean repeat(int way, int speakWay, int seconds) {
    AudioRecord r = null;
    AudioTrack t = null;
    try {
      r = listener(way);
      r.startRecording();
      if (r.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException("the phone did not let it listen");
      if (speakWay >= 0) { t = speaker(speakWay); t.play(); }
      Delay delay = new Delay(RATE);
      short[] in = new short[FRAME];
      long samples = 0;
      int peak = 0, voiced = 0;
      long start = System.currentTimeMillis(), checkCall = start + 1000;
      while (System.currentTimeMillis() - start < seconds * 1000L) {
        int n = r.read(in, 0, FRAME, AudioRecord.READ_NON_BLOCKING);
        if (n < 0) throw new IllegalStateException("listening stopped, code " + n);
        if (n > 0) {
          samples += n;
          short[] piece = java.util.Arrays.copyOf(in, n);
          int level = loudness(piece, n);
          peak = Math.max(peak, level);
          if (level > 300) voiced += n;
          delay.pass(piece);
          if (t != null) t.write(piece, 0, n, AudioTrack.WRITE_NON_BLOCKING);
        } else Thread.sleep(5);
        long now = System.currentTimeMillis();
        if (now > checkCall) { if (callState() != IN_CALL) break; checkCall = now + 1000; }
        if (now - start > 6000 && voiced < RATE / 2) break; // nothing useful this way, try the next one
      }
      boolean heard = voiced >= RATE / 2; // half a second of voice in all
      say("HEAR " + (way + 1) + " " + (heard ? "voice" : samples == 0 ? "nothing" : "silence") + " | " + HEAR[way] + ": loudest " + peak + ", voice for " + voiced * 10 / RATE / 10.0 + " s");
      return heard;
    } catch (Throwable e) {
      say("HEAR " + (way + 1) + " refused | " + HEAR[way] + ": " + why(e));
      return false;
    } finally { if (r != null) close(r); if (t != null) close(t); }
  }

  // ---- without a second phone ----

  /** Counts the 20 ms pieces of the outgoing side of the call that hold our note. */
  static int notePieces(AudioRecord r, int pitch, int ms) throws InterruptedException {
    short[] piece = new short[FRAME];
    int got = 0, found = 0;
    for (long end = System.currentTimeMillis() + ms; System.currentTimeMillis() < end; ) {
      int n = r.read(piece, got, FRAME - got, AudioRecord.READ_NON_BLOCKING);
      if (n < 0) throw new IllegalStateException("listening stopped, code " + n);
      if (n == 0) { Thread.sleep(5); continue; }
      got += n;
      if (got < FRAME) continue;
      if (loudness(piece, FRAME) > 50 && noteShare(piece, FRAME, pitch) > 0.5) found++;
      got = 0;
    }
    return found;
  }

  /** Plays four beeps and looks for them in what the phone sends out. */
  static void sendCheck(int way) {
    AudioRecord out = null;
    AudioTrack t = null;
    int to = -1;
    try {
      t = speaker(way);
      out = new AudioRecord.Builder().setContext(context).setAudioSource(MediaRecorder.AudioSource.VOICE_UPLINK)
          .setAudioFormat(format(AudioFormat.CHANNEL_IN_MONO)).setBufferSizeInBytes(RATE * 2).build();
      out.startRecording();
      if (out.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException("the phone did not let it check the outgoing side");
      int before = notePieces(out, 440, 1000);
      final AudioTrack track = t;
      track.play();
      Thread beeper = new Thread(() -> { try { play(track, beeps(4, 440)); } catch (Exception ignored) { } });
      beeper.start();
      int during = notePieces(out, 440, 3000);
      beeper.join(1000);
      to = goesTo(t);
      // Four beeps are 50 pieces. A menu's own tone would already show up before ours.
      say("SENT " + (way + 1) + " " + (during >= 20 && before < 5 ? "seen" : "unseen") + " | " + SPEAK[way] + " went to " + place(to) + ", beeps found in " + during + " pieces, " + before + " before");
    } catch (Throwable e) {
      say("SENT " + (way + 1) + " refused | " + SPEAK[way] + ": " + why(e));
    } finally { if (out != null) close(out); if (t != null) close(t); }
  }

  /** Uses the call you are in and leaves it open. It never answers, dials or hangs up. */
  static void solo() throws Exception {
    if (callState() != IN_CALL) { say("STOP notincall"); return; }
    Thread guard = new Thread(() -> {
      try { Thread.sleep(60000); } catch (InterruptedException e) { return; }
      say("STOP toolong");
      mute(false);
      Runtime.getRuntime().halt(1);
    });
    guard.setDaemon(true);
    guard.start();
    try {
      mute(true);
      say("PART listen");
      for (int way = 0; way < HEAR.length && callState() == IN_CALL; way++) if (repeat(way, -1, 8)) break;
      say("PART send");
      for (int way = 0; way < SPEAK.length && callState() == IN_CALL; way++) sendCheck(way);
      say(callState() == IN_CALL ? "FINISHED" : "STOP ended");
    } finally {
      mute(false);
      guard.interrupt();
    }
  }

  // ---- the test ----

  static void mute(boolean on) { try { audio.setMicrophoneMute(on); } catch (Throwable e) { say("  microphone: " + why(e)); } }

  static void hangUp() throws InterruptedException {
    if (!answered || callState() != IN_CALL) return;
    run("input", "keyevent", "KEYCODE_ENDCALL");
    if (!waitFor(IDLE, 4000)) say("NOTE please hang up yourself");
  }

  /** The computer keeps a line open while the test runs. If it closes (cable out, script stopped), nothing may answer calls any more. */
  static void stopWithComputer() {
    Thread t = new Thread(() -> {
      try { while (System.in.read() >= 0) { } } catch (Exception ignored) { }
      try { mute(false); hangUp(); } catch (Throwable ignored) { }
      Runtime.getRuntime().halt(1);
    });
    t.setDaemon(true);
    t.start();
  }

  static void check() {
    try { say("OFFERS " + AudioManager.class.getMethod("isPstnCallAudioInterceptable").invoke(audio)); }
    catch (Throwable e) { say("OFFERS unknown | " + why(e)); }
    boolean in = false, out = false;
    for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_ALL)) if (d.getType() == CALL_LINE) { if (d.isSource()) in = true; else out = true; }
    say("LINE hear=" + in + " speak=" + out);
    say("STATE " + callState());
  }

  static void call() throws Exception {
    if (callState() != IDLE) { say("STOP busy"); return; }
    say("WAITING");
    if (!waitFor(RINGING, 180000)) { say("STOP nocall"); return; }
    say("RINGING");
    Thread.sleep(4000); // time to pick up yourself if it is someone else
    if (callState() == IDLE) { say("STOP gaveup"); return; }
    if (callState() == IN_CALL) { say("STOP pickedup"); return; }
    run("input", "keyevent", "KEYCODE_CALL");
    if (!waitFor(IN_CALL, 4000)) run("input", "keyevent", "KEYCODE_HEADSETHOOK");
    if (!waitFor(IN_CALL, 3000)) {
      say("ANSWER byhand");
      if (!waitFor(IN_CALL, 20000)) { say("STOP noanswer"); return; }
    } else say("ANSWER itself");
    answered = true;

    // Whatever goes wrong, the call does not stay open.
    Thread guard = new Thread(() -> {
      try { Thread.sleep(75000); say("STOP toolong"); mute(false); hangUp(); } catch (InterruptedException e) { return; }
      System.exit(1);
    });
    guard.setDaemon(true);
    guard.start();

    try {
      Thread.sleep(1500);
      // With the microphone off, a beep the caller hears can only have come through the call itself.
      mute(true);
      say("PART low");
      int best = beepRound("low", 440);
      say("PART voice");
      for (int way = 0; way < HEAR.length && callState() == IN_CALL; way++) if (repeat(way, best < 0 ? 0 : best, 14)) break;
      // Some phones silence everything when the microphone is off, so the beeps run again with it on.
      mute(false);
      say("PART high");
      beepRound("high", 880);
      say("FINISHED");
    } finally {
      mute(false);
      hangUp();
      guard.interrupt();
    }
  }

  public static void main(String[] args) {
    String mode = args.length > 0 ? args[0] : "check";
    int code = 0;
    try {
      if (mode.equals("check")) say("PHONE Android " + Build.VERSION.RELEASE + ", " + Build.MANUFACTURER + " " + Build.MODEL);
      if (Build.VERSION.SDK_INT < 31) { say("STOP old"); System.exit(1); }
      Looper.prepareMainLooper();
      connect();
      if (mode.equals("call")) { stopWithComputer(); call(); } else if (mode.equals("solo")) { stopWithComputer(); solo(); } else if (mode.equals("tidy")) mute(false); else check();
    } catch (Throwable e) { say("STOP error | " + why(e)); code = 1; }
    System.exit(code); // Android's own threads would keep the program alive
  }
}
