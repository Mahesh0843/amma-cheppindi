// Sarvam's quick speech-to-text takes 30 seconds at most, so longer notes are
// cut into pieces at the quietest moment near the limit.
export const RATE = 16000;
export const MAX_PIECE_SECONDS = 28;
export const MAX_NOTE_SECONDS = 10 * 60;
const SEARCH_SECONDS = 8;
const FRAME = RATE / 10;

/**
 * True if any tenth of a second is louder than faint hiss. Speech-to-text can
 * invent a word for pure silence, so silent pieces are never sent.
 */
export function hasSound(samples) {
  const quiet = 0.002 ** 2 * FRAME;
  for (let at = 0; at < samples.length; at += FRAME) {
    let energy = 0;
    for (let i = at; i < Math.min(at + FRAME, samples.length); i++) energy += samples[i] * samples[i];
    if (energy > quiet) return true;
  }
  return false;
}

/** Returns [start, end] sample ranges that cover the whole note with no gaps. */
export function splitPoints(samples, maxSeconds = MAX_PIECE_SECONDS) {
  const max = maxSeconds * RATE;
  const pieces = [];
  let start = 0;
  while (samples.length - start > max) {
    let cut = start + max;
    let quietest = Infinity;
    for (let at = start + max - SEARCH_SECONDS * RATE; at + FRAME <= start + max; at += FRAME) {
      let energy = 0;
      for (let i = at; i < at + FRAME; i++) energy += samples[i] * samples[i];
      if (energy < quietest) {
        quietest = energy;
        cut = at + FRAME / 2;
      }
    }
    pieces.push([start, cut]);
    start = cut;
  }
  if (samples.length > start) pieces.push([start, samples.length]);
  return pieces;
}

export function toWav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const ascii = (offset, word) => [...word].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

/** Opens any audio the browser can play, as 16 kHz mono samples. */
export async function decode(blob) {
  const context = new OfflineAudioContext(1, 1, RATE); // decoding also resamples to RATE
  const audio = await context.decodeAudioData(await blob.arrayBuffer());
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
  }
  return mono;
}
