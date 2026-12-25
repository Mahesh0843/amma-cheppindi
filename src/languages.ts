// Languages the app speaks back in. Each one needs a Bulbul v4 voice, a
// checked warning line and a worked example, so add a language here only
// after testing it with real notes.
export const SPOKEN = {
  "te-IN": {
    name: "Telugu",
    script: "Telugu script",
    letters: /\p{Script=Telugu}/u,
    speaker: "sravani_te_companion",
    example: {
      sender: "అమ్మమ్మ",
      relation: "Grandmother",
      voice_note: "కన్నా, నేను మందులు వేసుకున్నాను. రేపు మార్కెట్‌కి వెళ్తున్నాను. నీ పరీక్ష ఎలా రాశావో నాకు చెప్పు.",
      reply: {
        spoken: "అమ్మమ్మ మందులు వేసుకున్నారు, రేపు మార్కెట్‌కి వెళ్తున్నారు. మీ పరీక్ష ఎలా జరిగిందని అడుగుతున్నారు.",
        ask: ["మార్కెట్‌లో ఏం కొంటున్నారు?"],
        tell: ["పరీక్ష ఎలా జరిగిందో"],
      },
    },
  },
  "hi-IN": {
    name: "Hindi",
    script: "Devanagari script",
    letters: /\p{Script=Devanagari}/u,
    speaker: "roopa_hi_companion",
    example: {
      sender: "नानी",
      relation: "Grandmother",
      voice_note: "बेटा, मैंने दवाई ले ली है। कल मैं बाज़ार जा रही हूँ। तुम्हारी परीक्षा कैसी हुई, मुझे बताना।",
      reply: {
        spoken: "नानी ने दवाई ले ली है और वे कल बाज़ार जा रही हैं। वे पूछ रही हैं कि आपकी परीक्षा कैसी हुई।",
        ask: ["बाज़ार से क्या लाना है?"],
        tell: ["परीक्षा कैसी हुई"],
      },
    },
  },
  "en-IN": {
    name: "Indian English",
    script: "English letters",
    letters: /[a-z]/iu,
    speaker: "shalini_en_companion",
    example: {
      sender: "Grandma",
      relation: "Grandmother",
      voice_note: "Dear, I took my medicines. Tomorrow I am going to the market. Tell me how your exam went.",
      reply: {
        spoken: "Grandma took her medicines and is going to the market tomorrow. She wants to know how your exam went.",
        ask: ["What are you buying at the market?"],
        tell: ["How your exam went"],
      },
    },
  },
} as const;

export type SpokenLanguage = keyof typeof SPOKEN;

/**
 * True if the text is in another language's script, which the voice would
 * read badly. English words are welcome in every language.
 */
export function wrongScript(text: string, language: SpokenLanguage): boolean {
  const { letters } = SPOKEN[language];
  return !letters.test(text) || [...text].some((c) => /\p{L}/u.test(c) && !/\p{Script=Latin}/u.test(c) && !letters.test(c));
}

export function isSpoken(code: unknown): code is SpokenLanguage {
  return typeof code === "string" && Object.hasOwn(SPOKEN, code);
}
