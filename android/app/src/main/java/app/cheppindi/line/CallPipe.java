package app.cheppindi.line;

// Connects CallLine to a computer over USB.
//   answer <seconds>   waits for a call, lets it ring that long, then answers it.
//   join               uses the call that is already open. If the computer goes away, that call stays open.
//   echo               sends sound straight back, to check the connection without a call.
// Every message, in both directions, is one line: a letter, then the content as base64.
// Plain bytes would not survive: on Windows, adb changes line ends and stops at byte 26.
//   to the computer:   A = sound of the caller, E = an event
//   from the computer: P = sound to play, D = say when everything so far was played, H = hang up

import android.os.Looper;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

public class CallPipe implements CallLine.Assistant {
  private final PrintStream out = System.out;
  private final CallLine line = new CallLine(this);

  private synchronized void send(char kind, byte[] data) {
    out.print(kind + Base64.getEncoder().encodeToString(data) + "\n");
    out.flush();
    if (out.checkError()) line.stop(); // the computer is gone
  }

  @Override public void sound(byte[] pcm) { send('A', pcm); }
  @Override public void event(String what) { send('E', what.getBytes(StandardCharsets.UTF_8)); }

  /** If the cable comes out or the script stops, nothing may answer calls and an answered call is ended. */
  private void obey(boolean echo) {
    try {
      BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
      for (String text; (text = in.readLine()) != null; ) {
        if (text.isEmpty()) continue;
        char kind = text.charAt(0);
        if (kind == 'P') { byte[] pcm = Base64.getDecoder().decode(text.substring(1)); if (echo) sound(pcm); else line.play(pcm); }
        else if (kind == 'D') { if (echo) { event("played"); break; } line.mark(); }
        else if (kind == 'H') line.hangUp();
      }
    } catch (Throwable ignored) { }
    line.stop();
    CallLine.tidy();
    Runtime.getRuntime().halt(echo ? 0 : 1);
  }

  public static void main(String[] args) {
    CallPipe pipe = new CallPipe();
    System.setOut(System.err); // CallTest's messages must not mix with the sound
    try {
      Looper.prepareMainLooper();
      CallTest.connect();
      if (args[0].equals("echo")) pipe.obey(true);
      Thread boss = new Thread(() -> pipe.obey(false));
      boss.setDaemon(true);
      boss.start();
      pipe.line.run(args[0].equals("join"), args.length > 1 ? Integer.parseInt(args[1]) : 6);
    } catch (Throwable e) { pipe.event("error " + CallTest.why(e)); }
    Runtime.getRuntime().halt(0);
  }
}
