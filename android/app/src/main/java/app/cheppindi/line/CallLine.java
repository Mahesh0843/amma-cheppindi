package app.cheppindi.line;

// Carries the sound of one phone call, so the assistant can listen and talk in it. It saves nothing.
// It must run as Android's "shell" user, because normal apps are not allowed to use call sound.

import android.media.AudioRecord;
import android.media.AudioRecordingConfiguration;
import android.media.AudioTrack;
import android.media.MediaRecorder.AudioSource;
import java.util.concurrent.LinkedBlockingQueue;

public class CallLine {
  /** What the assistant is told. Events: waiting, ringing, live, played, ended, "stop <why>", "error <what>", and
   *  "deaf recording" or "deaf unknown" when the phone gave no sound from the caller. */
  public interface Assistant {
    void sound(byte[] pcm);
    void event(String what);
  }

  static final int VOICE_WAY = 1; // "voice sent to the call line": the first way that worked on the Edge 50 Fusion
  static final int LONGEST_CALL_MS = 6 * 60 * 1000;
  static final short[] DONE = new short[0];

  private final Assistant assistant;
  private final LinkedBlockingQueue<short[]> toPlay = new LinkedBlockingQueue<>();
  private volatile boolean over;
  private volatile boolean heardAny, otherRecorder;

  public CallLine(Assistant assistant) { this.assistant = assistant; }

  /** 16 kHz, one channel, 16 bits. */
  public void play(byte[] pcm) { toPlay.add(samples(pcm)); }
  /** Asks for a "played" event once the caller has heard everything so far. */
  public void mark() { toPlay.add(DONE); }
  public void hangUp() { CallTest.answered = true; over = true; }
  /** Leaves the call. One that the assistant answered is ended; one the owner started stays open. */
  public void stop() { over = true; }

  /** Waits for a call and answers it after `seconds` of ringing, or with `join` uses the call that is already open. Returns when it is over. */
  public void run(boolean join, int seconds) {
    CallTest.answered = false;
    try {
      if (join) {
        if (CallTest.callState() != CallTest.IN_CALL) { assistant.event("stop notincall"); return; }
      } else if (!pickUp(seconds)) return;
      // This phone gives the caller's voice to one listener only, the first that asks. If the Phone app
      // records the call, being first is the only chance, so listening starts before anything else.
      Thread ear = new Thread(this::listen), mouth = new Thread(this::speak);
      ear.start();
      long live = System.currentTimeMillis();
      if (!join) Thread.sleep(700); // the line needs a moment before it carries sound
      CallTest.mute(true); // the caller hears the assistant, not the room around the phone
      assistant.event("live");
      mouth.start();
      long end = System.currentTimeMillis() + LONGEST_CALL_MS;
      while (!over && CallTest.callState() == CallTest.IN_CALL && System.currentTimeMillis() < end) Thread.sleep(500);
      over = true;
      ear.join(1000);
      mouth.join(1000);
      if (!heardAny && System.currentTimeMillis() - live > 5000) assistant.event(otherRecorder ? "deaf recording" : "deaf unknown");
    } catch (Throwable e) {
      assistant.event("error " + CallTest.why(e));
    } finally {
      over = true;
      tidy();
      assistant.event("ended");
    }
  }

  static void tidy() {
    CallTest.mute(false);
    try { CallTest.hangUp(); } catch (Throwable ignored) { }
    CallTest.answered = false;
  }

  private boolean pickUp(int seconds) throws InterruptedException {
    if (CallTest.callState() != CallTest.IDLE) { assistant.event("stop busy"); return false; }
    assistant.event("waiting");
    while (CallTest.callState() != CallTest.RINGING) { if (over) return false; Thread.sleep(700); }
    assistant.event("ringing");
    for (long end = System.currentTimeMillis() + seconds * 1000L; System.currentTimeMillis() < end; Thread.sleep(200)) {
      if (over) return false;
      int state = CallTest.callState();
      if (state == CallTest.IDLE) { assistant.event("stop gaveup"); return false; }
      if (state == CallTest.IN_CALL) { assistant.event("stop pickedup"); return false; }
    }
    CallTest.run("input", "keyevent", "KEYCODE_CALL");
    if (!CallTest.waitFor(CallTest.IN_CALL, 4000)) CallTest.run("input", "keyevent", "KEYCODE_HEADSETHOOK");
    if (!CallTest.waitFor(CallTest.IN_CALL, 3000)) { assistant.event("stop noanswer"); return false; }
    CallTest.answered = true;
    return true;
  }

  private void speak() {
    AudioTrack t = null;
    try {
      t = CallTest.speaker(VOICE_WAY);
      t.play();
      short[] quiet = new short[CallTest.FRAME];
      while (!over) {
        short[] next = toPlay.poll();
        if (next == DONE) {
          // What was written last is still on its way to the caller.
          long left = t.getBufferSizeInFrames() * 1000L / CallTest.RATE;
          for (long end = System.currentTimeMillis() + left; System.currentTimeMillis() < end && !over; ) CallTest.play(t, quiet);
          assistant.event("played");
        } else if (!CallTest.play(t, next == null ? quiet : next)) throw new IllegalStateException("the call stopped taking sound");
      }
    } catch (Throwable e) { fail("cannot speak: ", e); }
    finally { if (t != null) CallTest.close(t); }
  }

  private void listen() {
    AudioRecord r = null;
    try {
      short[] piece = new short[CallTest.FRAME];
      int way = 0, silent = 0;
      while (!over) {
        if (r == null) { r = open(way); silent = 0; }
        int n = r.read(piece, 0, piece.length, AudioRecord.READ_NON_BLOCKING);
        if (n < 0) throw new IllegalStateException("listening stopped, code " + n);
        if (n == 0) { Thread.sleep(5); continue; }
        if (!heardAny) {
          for (int i = 0; i < n && !heardAny; i++) heardAny = piece[i] != 0;
          silent += n;
          // A real line is never perfectly silent for long. This one gives us nothing, so ask again in another way.
          if (!heardAny && silent > 3 * CallTest.RATE) {
            otherRecorder |= someoneElseRecords(r.getAudioSessionId());
            CallTest.close(r);
            r = null;
            way = (way + 1) % CallTest.HEAR.length;
            continue;
          }
        }
        assistant.sound(bytes(piece, n));
      }
    } catch (Throwable e) { fail("cannot hear: ", e); }
    finally { if (r != null) CallTest.close(r); }
  }

  /** The first way of listening that starts, beginning with `way`. */
  private static AudioRecord open(int way) throws Throwable {
    Throwable last = null;
    for (int i = 0; i < CallTest.HEAR.length; i++) {
      AudioRecord r = null;
      try {
        r = CallTest.listener((way + i) % CallTest.HEAR.length);
        r.startRecording();
        if (r.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) return r;
        throw new IllegalStateException("not allowed to listen");
      } catch (Throwable e) { last = e; if (r != null) CallTest.close(r); }
    }
    throw last;
  }

  /** Whether another app, usually the Phone app, is recording this call. */
  private static boolean someoneElseRecords(int ours) {
    for (AudioRecordingConfiguration c : CallTest.audio.getActiveRecordingConfigurations())
      if (c.getClientAudioSessionId() != ours && c.getClientAudioSource() >= AudioSource.VOICE_UPLINK && c.getClientAudioSource() <= AudioSource.VOICE_CALL) return true;
    return false;
  }

  /** The end of a call also breaks its sound, so that is not reported as a problem. */
  private void fail(String what, Throwable e) {
    if (!over && CallTest.callState() == CallTest.IN_CALL) assistant.event("error " + what + CallTest.why(e));
    over = true;
  }

  static short[] samples(byte[] b) {
    short[] s = new short[b.length / 2];
    for (int i = 0; i < s.length; i++) s[i] = (short) ((b[2 * i] & 0xff) | (b[2 * i + 1] << 8));
    return s;
  }

  static byte[] bytes(short[] s, int n) {
    byte[] b = new byte[n * 2];
    for (int i = 0; i < n; i++) { b[2 * i] = (byte) s[i]; b[2 * i + 1] = (byte) (s[i] >> 8); }
    return b;
  }
}
