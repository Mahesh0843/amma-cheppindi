// Inside the Android app, window.Phone reaches real phone calls. On the website it does not exist.
import { speech } from "./api.js";
import { decode } from "./audio.js";
import { getReady, oneCall, RING_SECONDS } from "./phone-talk.js";

export const inPhoneApp = Boolean(window.Phone);

/** Samples between -1 and 1 as base64 of 16-bit sound, which is how sound crosses into the app. */
export function toBase64(samples) {
  const pcm = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((s, i) => pcm.setInt16(i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  const bytes = new Uint8Array(pcm.buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 30_000) text += String.fromCharCode(...bytes.subarray(i, i + 30_000));
  return btoa(text);
}

export function fromBase64(text) {
  const pcm = new DataView(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);
  return Float32Array.from({ length: pcm.byteLength >> 1 }, (_, i) => pcm.getInt16(i * 2, true) / 0x8000);
}

let call = null;
let onSetup = () => {};
window.fromPhone = (kind, value) => {
  if (kind === "setup") onSetup();
  else if (kind === "sound") call?.sound(fromBase64(value));
  else if (kind === "event") call?.event(value);
};

/** "ready", or the step that is missing. `changed` is called whenever that may be different. */
export function setup(changed) {
  onSetup = changed;
  return window.Phone.setup();
}
export const fixSetup = () => window.Phone.fixSetup();
export const stopAnswering = () => window.Phone.stop();

/** Answers one call. Gives the finished conversation, or null if no call was taken. */
export async function answerNextCall(about, box, tell) {
  const voice = async (text, language) => toBase64(await decode(await speech(text, language)));
  const ready = await getReady(about, voice);
  call = oneCall({ line: window.Phone, box, ready, tell });
  window.Phone.answerNext(RING_SECONDS);
  try {
    return await call.finished;
  } finally {
    call = null;
  }
}
