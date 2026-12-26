package app.cheppindi;

/** From the call to the app. */
oneway interface ICallEvents {
    void sound(in byte[] pcm);
    void event(String what);
}
