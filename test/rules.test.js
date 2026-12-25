import { describe, expect, it } from "vitest";
import { callBacks, FLAGS, speaksNow, wordsToSpeak } from "../public/js/rules.js";
import { urgencyFrom } from "../src/urgency.ts";

describe("urgency", () => {
  it("uses low bars, and never treats a failed check as normal", () => {
    expect([0.95, 0.6, 0.45, 0.25, 0.18].map(urgencyFrom)).toEqual(["urgent", "urgent", "maybe", "maybe", "normal"]);
    expect(urgencyFrom(null)).toBe("unknown");
    expect(urgencyFrom(NaN)).toBe("unknown");
    expect(FLAGS.unknown).toContain("Please listen");
  });

  it("speaks a possibly urgent note even when the person is set to later", () => {
    expect(speaksNow("later", "urgent")).toBe(true);
    expect(speaksNow("later", "maybe")).toBe(true);
    expect(speaksNow("later", "normal")).toBe(false);
    expect(speaksNow("short", "normal")).toBe(false);
    expect(speaksNow("now", "normal")).toBe(true);
  });

  it("warns first, only when the note was flagged", () => {
    expect(wordsToSpeak({ urgency: "maybe", spoken: "Hi." }, "en-IN")).toBe("This might be urgent. Please listen. Hi.");
    expect(wordsToSpeak({ urgency: "normal", spoken: "Hi." }, "en-IN")).toBe("Hi.");
  });
});

describe("callBacks", () => {
  const people = [{ id: "a", name: "Amma" }, { id: "r", name: "Ravi" }, { id: "s", name: "Sita" }];
  const note = (personId, createdAt, more = {}) => ({
    id: personId + createdAt, personId, createdAt, status: "ready", called: false, urgency: "normal", ask: ["knee"], tell: [], ...more,
  });

  it("groups by person without repeats, urgent people first", () => {
    const list = callBacks(people, [note("a", 1), note("a", 2), note("r", 9), note("s", 1, { urgency: "urgent" })]);
    expect(list.map((c) => c.person.name)).toEqual(["Sita", "Ravi", "Amma"]);
    expect(list[2].ask).toEqual(["knee"]);
    expect(list[2].noteIds).toHaveLength(2);
  });

  it("drops people you already called and unfinished notes", () => {
    expect(callBacks(people, [note("a", 1, { called: true }), note("r", 1, { status: "failed" })])).toEqual([]);
  });
});
