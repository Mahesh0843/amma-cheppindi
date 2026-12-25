export const RULES = {
  now: { label: "Read it to me right away", short: "Reads right away" },
  short: { label: "Show me the main point", short: "Shows the main point" },
  later: { label: "Keep it for later", short: "Keeps for later" },
};

export const LANGUAGES = { "te-IN": "తెలుగు", "hi-IN": "हिन्दी", "en-IN": "English" };

const WARNING = {
  "te-IN": "ఇది అత్యవసరం కావచ్చు. దయచేసి వినండి.",
  "hi-IN": "यह ज़रूरी हो सकता है। कृपया सुनिए।",
  "en-IN": "This might be urgent. Please listen.",
};

/** A note that may be urgent is spoken whatever the person's rule says. */
export function speaksNow(rule, urgency) {
  return rule === "now" || urgency === "urgent" || urgency === "maybe";
}

export function wordsToSpeak(note, language) {
  const flagged = note.urgency === "urgent" || note.urgency === "maybe";
  return flagged ? `${WARNING[language]} ${note.spoken}` : note.spoken;
}

// The app never claims a note is "not urgent": it can only say what it noticed.
export const FLAGS = {
  urgent: "Sounds urgent. Please listen now.",
  maybe: "Might be urgent. Please listen.",
  unknown: "Couldn't check if this is urgent. Please listen.",
  normal: "",
};

/** One "call back" entry per person who has open notes, urgent people first. */
export function callBacks(people, notes) {
  const weight = { urgent: 3, maybe: 2, unknown: 1, normal: 0 };
  return people
    .map((person) => {
      const open = notes
        .filter((n) => n.personId === person.id && n.status === "ready" && !n.called)
        .sort((a, b) => b.createdAt - a.createdAt);
      const pick = (key) => [...new Set(open.flatMap((n) => n[key]))].slice(0, 4);
      return {
        person,
        ask: pick("ask"),
        tell: pick("tell"),
        noteIds: open.map((n) => n.id),
        latest: open[0]?.createdAt ?? 0,
        weight: Math.max(0, ...open.map((n) => weight[n.urgency] ?? 0)),
      };
    })
    .filter((c) => c.noteIds.length > 0)
    .sort((a, b) => b.weight - a.weight || b.latest - a.latest);
}
