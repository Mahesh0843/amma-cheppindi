import { describe, expect, it } from "vitest";
import { hasSound, RATE, splitPoints, toWav } from "../public/js/audio.js";

const noise = (seconds) => new Float32Array(seconds * RATE).fill(0.5);

describe("splitPoints", () => {
  it("keeps a short note whole", () => {
    expect(splitPoints(noise(20))).toEqual([[0, 20 * RATE]]);
  });

  it("covers a long note with no gaps and no piece over 28 seconds", () => {
    const samples = noise(95);
    const pieces = splitPoints(samples);
    expect(pieces[0][0]).toBe(0);
    expect(pieces.at(-1)[1]).toBe(samples.length);
    pieces.forEach(([start, end], i) => {
      expect(end - start).toBeLessThanOrEqual(28 * RATE);
      expect(end).toBeGreaterThan(start);
      if (i > 0) expect(start).toBe(pieces[i - 1][1]);
    });
  });

  it("cuts in a pause instead of through a word", () => {
    const samples = noise(40).fill(0, 24 * RATE, 25 * RATE);
    const [, cut] = splitPoints(samples)[0];
    expect(cut).toBeGreaterThanOrEqual(24 * RATE);
    expect(cut).toBeLessThanOrEqual(25 * RATE);
  });

  it("returns nothing for an empty file", () => {
    expect(splitPoints(new Float32Array(0))).toEqual([]);
  });
});

it("hasSound skips silence and faint hiss, but keeps a quiet voice", () => {
  const seconds = (level) => new Float32Array(3 * RATE).fill(level);
  expect(hasSound(new Float32Array(0))).toBe(false);
  expect(hasSound(seconds(0))).toBe(false);
  expect(hasSound(seconds(0.001))).toBe(false);
  expect(hasSound(seconds(0).fill(0.01, 2 * RATE, 2 * RATE + 3200))).toBe(true);
});

it("toWav writes a 16 kHz mono 16-bit header and clips loud samples", () => {
  const view = new DataView(toWav(new Float32Array([0, 2, -2])));
  expect(view.byteLength).toBe(50);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(16000);
  expect([44, 46, 48].map((o) => view.getInt16(o, true))).toEqual([0, 32767, -32768]);
});
