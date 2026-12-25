// Decides when someone has started and finished speaking, from loudness alone.
const FRAME_SECONDS = 0.05;
const PRE_ROLL = 6; // 0.3 s kept from before the first loud moment
const START_AFTER = 3; // 0.15 s of sound, so a click or tap does not count
const END_AFTER = 26; // 1.3 s of quiet: older people pause in the middle of a thought
const LONGEST = 28 / FRAME_SECONDS;
const GIVE_UP_AFTER = 12 / FRAME_SECONDS;

export class Listener {
  constructor(rate) {
    this.size = Math.round(rate * FRAME_SECONDS);
    this.reset();
  }

  reset() {
    this.frames = [];
    this.recent = [];
    this.loud = 0;
    this.quiet = 0;
    this.waited = 0;
    this.speaking = false;
  }

  /**
   * Takes one frame of `size` samples. Returns null while listening,
   * `{ speech }` when the person has finished, or `{ silence: true }` if
   * nobody has spoken for a while.
   */
  push(frame) {
    let energy = 0;
    for (const s of frame) energy += s * s;
    const level = Math.sqrt(energy / frame.length);
    // The quietest moment lately is the background, such as a fan or traffic.
    this.recent.push(level);
    if (this.recent.length > 40) this.recent.shift();
    const isLoud = level > Math.max(0.01, 3 * Math.min(...this.recent));
    this.frames.push(frame.slice());

    if (!this.speaking) {
      this.loud = isLoud ? this.loud + 1 : 0;
      if (this.loud >= START_AFTER) this.speaking = true;
      else if (this.frames.length > PRE_ROLL + START_AFTER) this.frames.shift();
      if (!this.speaking && ++this.waited >= GIVE_UP_AFTER) return this.finish({ silence: true });
      return null;
    }
    this.quiet = isLoud ? 0 : this.quiet + 1;
    return this.quiet >= END_AFTER || this.frames.length >= LONGEST ? this.finish({ speech: this.join() }) : null;
  }

  /** What was being said when the call ended, or null. */
  unfinished() {
    return this.speaking ? this.join() : null;
  }

  join() {
    const speech = new Float32Array(this.frames.length * this.size);
    this.frames.forEach((frame, i) => speech.set(frame, i * this.size));
    return speech;
  }

  finish(result) {
    this.reset();
    return result;
  }
}
