import { describe, expect, it } from "vitest";
import { fromLink, linkFor, lock, newBox, unlock } from "../public/js/box.js";
import { WORDS } from "../public/js/call-words.js";
import { Listener } from "../public/js/listener.js";
import { LANGUAGES } from "../public/js/rules.js";
import { wrongScript } from "../src/languages.ts";

describe("the call link", () => {
  it("carries the key after the #, and never the owner's secret", () => {
    const box = newBox();
    const url = new URL(linkFor(box, "https://app.example"));
    expect(url.pathname + url.search).toBe("/call");
    expect(fromLink(url.hash)).toEqual({ id: box.id, key: box.key });
    expect(url.href).not.toContain(box.owner);
    expect(fromLink("#broken")).toBe(null);
  });

  it("locks notes of any length, and only the right key opens them", async () => {
    const box = newBox();
    for (const text of ["అమ్మ", "నేను బాగున్నాను. ".repeat(600)]) {
      const sealed = await lock(box, { text });
      expect(sealed).toMatch(/^[\w-]+$/);
      expect(await unlock(box, sealed)).toEqual({ text });
    }
    await expect(unlock(newBox(), await lock(box, { text: "x" }))).rejects.toThrow();
  });
});

describe("listening for the end of speech", () => {
  const listener = () => new Listener(16000);
  const frames = (l, seconds, level) => {
    for (let i = 0; i < Math.round(seconds / 0.05); i++) {
      const got = l.push(Float32Array.from({ length: l.size }, (_, k) => level * Math.sin(k / 3)));
      if (got) return got;
    }
    return null;
  };

  it("waits through a pause, then returns everything said", () => {
    const l = listener();
    expect(frames(l, 1, 0.001)).toBe(null);
    expect(frames(l, 2, 0.2)).toBe(null);
    expect(frames(l, 1, 0.001)).toBe(null);
    expect(frames(l, 1, 0.2)).toBe(null);
    const { speech } = frames(l, 3, 0.001);
    expect(speech.length / 16000).toBeGreaterThan(5);
    expect(speech.length / 16000).toBeLessThan(6);
  });

  it("does not take a tap or a steady fan for speech", () => {
    const l = listener();
    frames(l, 1, 0.001);
    frames(l, 0.1, 0.5);
    expect(l.unfinished()).toBe(null);
    const fan = listener();
    expect(frames(fan, 13, 0.05)).toEqual({ silence: true });
  });

  it("never returns more than Saaras accepts, and keeps words cut off by hanging up", () => {
    const l = listener();
    frames(l, 0.5, 0.001);
    for (let i = 0; i < 20; i++) { const got = frames(l, 1.8, 0.2) ?? frames(l, 0.2, 0.001); if (got) { expect(got.speech.length / 16000).toBeLessThan(28.1); break; } }
    const cut = listener();
    frames(cut, 0.5, 0.001);
    frames(cut, 1, 0.2);
    expect(cut.unfinished().length / 16000).toBeGreaterThan(1);
  });
});

it.each(Object.keys(LANGUAGES))("the call page has every line in %s", (language) => {
  expect(Object.keys(WORDS[language]).sort()).toEqual(Object.keys(WORDS["en-IN"]).sort());
  for (const line of Object.values(WORDS[language])) expect(wrongScript(typeof line === "function" ? line("Mahesh", "Amma") : line, language)).toBe(false);
});
