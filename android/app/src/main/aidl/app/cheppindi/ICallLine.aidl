package app.cheppindi;

import app.cheppindi.ICallEvents;

/** From the app to the call. See CallLine for what each one does. */
interface ICallLine {
    void answer(int seconds, ICallEvents events) = 1;
    void play(in byte[] pcm) = 2;
    void mark() = 3;
    void hangUp() = 4;
    void stop() = 5;
    /** The number that Shizuku uses to end this service. */
    void destroy() = 16777114;
}
