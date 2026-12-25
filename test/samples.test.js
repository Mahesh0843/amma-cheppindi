import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { LANGUAGES, RULES } from "../public/js/rules.js";
import { inLanguage, isSample } from "../public/js/samples.js";
import { wrongScript } from "../src/languages.ts";

const { people, notes } = JSON.parse(readFileSync("public/samples/samples.json", "utf8"));

it("every sample person has a rule and an id the app can remove", () => {
  for (const person of people) {
    expect(isSample(person)).toBe(true);
    expect(RULES).toHaveProperty(person.rule);
  }
});

it.each(notes)("sample $id has its audio and words in every language", (note) => {
  expect(people.map((p) => p.id)).toContain(note.personId);
  expect(existsSync(`public/samples/${note.id}.mp3`)).toBe(true);
  for (const language of Object.keys(LANGUAGES)) {
    expect(existsSync(`public/samples/${note.id}.${language}.mp3`)).toBe(true);
    const { spoken, ask, tell } = inLanguage(note, language);
    for (const line of [spoken, ...ask, ...tell]) expect(wrongScript(line, language), line).toBe(false);
  }
});
