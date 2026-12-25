import { decode, hasSound, MAX_NOTE_SECONDS, RATE, splitPoints, toWav } from "./audio.js";

const MESSAGES = {
  no_key: "The Sarvam key is not set up on the server yet.",
  bad_key: "Sarvam did not accept the server's key.",
  no_credits: "The Sarvam credits have run out.",
  slow_down: "Too many notes at once. Wait a minute, then try again.",
  daily_limit: "Today's free limit is used up. It starts again at midnight, India time. The sample family still works.",
  offline: "You seem to be offline. Try again when you have a connection.",
  unreadable: "This file could not be opened as audio.",
  too_long: "This note is longer than 10 minutes. Please listen to it yourself.",
  no_words: "No words were heard in this note. Please listen to it yourself.",
};

export class NoteError extends Error {
  constructor(code) {
    super(MESSAGES[code] ?? "Something went wrong. Please try again.");
    this.code = code;
  }
}

async function post(path, body, headers) {
  let res;
  try {
    res = await fetch(path, { method: "POST", body, headers });
  } catch {
    throw new NoteError("offline");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new NoteError(data.error);
  return data;
}

const postJson = (path, body) => post(path, JSON.stringify(body), { "content-type": "application/json" });

export async function transcribe(blob, keyterms, onProgress) {
  let samples;
  try {
    samples = await decode(blob);
  } catch {
    throw new NoteError("unreadable");
  }
  if (samples.length > MAX_NOTE_SECONDS * RATE) throw new NoteError("too_long");
  const pieces = splitPoints(samples).filter(([start, end]) => hasSound(samples.subarray(start, end)));
  const texts = new Array(pieces.length);
  const headers = { "content-type": "audio/wav", "x-keyterms": encodeURIComponent(JSON.stringify(keyterms)) };
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < pieces.length) {
      const i = next++;
      const [start, end] = pieces[i];
      texts[i] = (await post("/api/transcribe", toWav(samples.subarray(start, end)), headers)).transcript.trim();
      onProgress(++done, pieces.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const transcript = texts.filter(Boolean).join(" ");
  if (!transcript) throw new NoteError("no_words");
  return transcript;
}

export const understand = (transcript, person, language) =>
  postJson("/api/understand", { transcript, from: person.name, relation: person.relation, language });

export async function speech(text, language) {
  const { audios } = await postJson("/api/speak", { text, language });
  if (!audios?.length) throw new NoteError();
  const bytes = Uint8Array.from(atob(audios.join("")), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: "audio/mpeg" });
}
