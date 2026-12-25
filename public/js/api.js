import { lock, unlock } from "./box.js";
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
  no_box: "This call link no longer works.",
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

/** One thing said on a call. It is never longer than Saaras allows. */
export async function transcribeSpeech(samples, keyterms) {
  const headers = { "content-type": "audio/wav", "x-keyterms": encodeURIComponent(JSON.stringify(keyterms)) };
  return (await post("/api/transcribe", toWav(samples), headers)).transcript.trim();
}

export const answer = (about, turns) =>
  postJson("/api/reply", { owner: about.me, caller: about.you, relation: about.relation, status: about.status, language: about.language, turns });

const mailbox = (box, action, more) => postJson("/api/box", { box: box.id, action, ...more });

export const saveBox = async (box, about) => mailbox(box, "save", { owner: box.owner, data: await lock(box, about) });
export const readBox = async (box) => unlock(box, (await mailbox(box, "read")).data);
export const removeBox = (box) => mailbox(box, "remove", { owner: box.owner });
export const leaveNote = async (box, note, value, done) => mailbox(box, "leave", { note, data: await lock(box, value), done });

/** Deletes the notes already saved on this phone, then returns new ones. */
export async function takeNotes(box, saved) {
  const { notes } = await mailbox(box, "take", { owner: box.owner, saved });
  return Promise.all(notes.map(async ({ id, data }) => ({ id, ...(await unlock(box, data)) })));
}

export const understand = (transcript, person, language) =>
  postJson("/api/understand", { transcript, from: person.name, relation: person.relation, language });

export async function speech(text, language) {
  const { audios } = await postJson("/api/speak", { text, language });
  if (!audios?.length) throw new NoteError();
  const bytes = Uint8Array.from(atob(audios.join("")), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: "audio/mpeg" });
}
