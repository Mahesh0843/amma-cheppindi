package app.cheppindi;

import android.os.RemoteException;
import app.cheppindi.line.CallLine;
import app.cheppindi.line.CallTest;

/** Runs in its own process, started by Shizuku as the "shell" user. Only this app can reach it. */
public class CallService extends ICallLine.Stub {
  private static boolean connected;
  private volatile CallLine line;

  @Override public synchronized void answer(int seconds, ICallEvents events) throws RemoteException {
    stop();
    CallLine next = new CallLine(new CallLine.Assistant() {
      @Override public void sound(byte[] pcm) { try { events.sound(pcm); } catch (RemoteException e) { stop(); } }
      @Override public void event(String what) { try { events.event(what); } catch (RemoteException e) { stop(); } }
    });
    // If the app closes, nothing may answer calls any more.
    events.asBinder().linkToDeath(next::stop, 0);
    line = next;
    new Thread(() -> {
      try {
        synchronized (CallService.class) { if (!connected) { CallTest.connect(); connected = true; } }
        next.run(false, seconds);
      } catch (Throwable e) {
        try { events.event("error " + e); events.event("ended"); } catch (RemoteException ignored) { }
      }
    }).start();
  }

  @Override public void play(byte[] pcm) { CallLine l = line; if (l != null) l.play(pcm); }
  @Override public void mark() { CallLine l = line; if (l != null) l.mark(); }
  @Override public void hangUp() { CallLine l = line; if (l != null) l.hangUp(); }
  @Override public void stop() { CallLine l = line; if (l != null) l.stop(); }
  @Override public void destroy() { stop(); System.exit(0); }
}
