// Languages the app speaks back in. Each one needs a Bulbul v4 voice and a
// checked warning line, so add a language here only after testing it.
export const SPOKEN = {
  "te-IN": { name: "Telugu", speaker: "sravani_te_companion" },
  "hi-IN": { name: "Hindi", speaker: "roopa_hi_companion" },
  "en-IN": { name: "Indian English", speaker: "shalini_en_companion" },
} as const;

export type SpokenLanguage = keyof typeof SPOKEN;

export function isSpoken(code: unknown): code is SpokenLanguage {
  return typeof code === "string" && Object.hasOwn(SPOKEN, code);
}
