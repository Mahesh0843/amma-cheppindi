// The conversation on a real phone call. Listening, replying and the note work as on the call link page.
// Used by the Android app, and by phone/agent.mjs with a phone connected to a computer.
import { answer, leaveNote, transcribeSpeech } from "./api.js";
import { hasSound, RATE } from "./audio.js";
import { WORDS } from "./call-words.js";
import { Listener } from "./listener.js";

export const RING_SECONDS = 6;
const STATUS_LASTS = 12 * 3_600_000; // "Busy until 5" must not be told to someone tomorrow.
const SORRY = {
  "te-IN": (me) => `క్షమించండి, ఇప్పుడు నేను సరిగ్గా వినలేకపోతున్నాను. దయచేసి ${me}కి మళ్ళీ ఫోన్ చేయండి.`,
  "hi-IN": (me) => `माफ़ कीजिए, अभी मैं ठीक से सुन नहीं पा रही हूँ। कृपया ${me} को फिर से फ़ोन कीजिए।`,
  "en-IN": (me) => `Sorry, I can't hear you properly right now. Please phone ${me} again.`,
};
/** Why the assistant did not take a call. */
export const STOPS = {
  busy: "The phone is already in a call.",
  notincall: "The phone is not in a call. Start the call first.",
  gaveup: "The caller hung up before the assistant answered.",
  pickedup: "You picked up the call, so the assistant stayed out of it.",
  noanswer: "The phone did not let the assistant answer.",
};

/** Why the assistant answered but heard nothing at all. */
export const DEAF = {
  recording: "The assistant could not hear the caller, because the Phone app was recording the call and this phone gives the sound to one app only. In the Phone app, open Settings, Call recording, and turn off automatic recording. Then try again.",
  unknown: "The phone gave the assistant no sound from the caller.",
};

/** Gives the listener frames of the size it wants, whatever size the phone sends. */
export class Ear {
  #listener;
  #left = new Float32Array(0);
  #waiting = null;
  constructor(rate) { this.#listener = new Listener(rate) }

  hear(samples) {
    if (!this.#waiting) return; // The assistant is speaking or thinking.
    const all = new Float32Array(this.#left.length + samples.length);
    all.set(this.#left);
    all.set(samples, this.#left.length);
    let at = 0;
    for (; at + this.#listener.size <= all.length; at += this.#listener.size) {
      const result = this.#listener.push(all.slice(at, at + this.#listener.size));
      if (result) return this.#finish(result);
    }
    this.#left = all.slice(at);
  }

  listen() { return new Promise((resolve) => (this.#waiting = resolve)); }
  /** The call ended: what was being said is still used. */
  close() { this.#finish({ speech: this.#listener.unfinished() }); }

  #finish(result) {
    const done = this.#waiting;
    this.#waiting = null;
    this.#left = new Float32Array(0);
    this.#listener.reset();
    done?.(result);
  }
}

/**
 * `run` holds the turns and whether the call is over. `tools` does the work:
 * say(text), listen(), transcribe(samples), answer(turns), save(turns, done).
 */
export async function talk(run, words, about, tools) {
  const say = async (text) => {
    run.turns.push({ who: "assistant", text });
    await tools.say(text);
  };
  const save = (done) => run.turns.some((t) => t.who === "caller")
    ? tools.save(run.turns, done).then(() => (run.saved = true), () => (run.saved = false))
    : undefined;
  try {
    await say(words.greeting(about.me, about.you));
    let missed = 0;
    while (!run.over) {
      const { speech } = await tools.listen();
      const text = speech && hasSound(speech) ? await tools.transcribe(speech) : "";
      if (run.over && !text) return;
      if (!text) {
        if (++missed >= 2) {
          // Saying "I will pass it on" would be untrue if nothing was heard.
          const heard = run.turns.some((t) => t.who === "caller");
          return await (heard || !tools.sorry ? say(words.goodbye(about.me)) : tools.sorry());
        }
        await say(words.unheard);
        continue;
      }
      missed = 0;
      run.turns.push({ who: "caller", text });
      tools.heard?.(text);
      if (run.over) return; // They hung up right after saying this. It is still saved.
      const [next] = await Promise.all([tools.answer(run.turns), save(false)]);
      if (run.over) return;
      await say(next.say);
      if (next.end) return;
    }
  } catch (error) {
    run.failed = error;
    if (!run.over) await tools.sorry?.();
  } finally {
    await save(true);
  }
}

/**
 * Made before the call, so the assistant speaks at once and can still say sorry if the internet fails.
 * `voice(text, language)` gives sound in the form that the line plays.
 */
export async function getReady(about, voice) {
  if (Date.now() - about.statusAt > STATUS_LASTS) about = { ...about, status: "" };
  const words = WORDS[about.language] ?? WORDS["en-IN"];
  const greeting = words.greeting(about.me, about.you);
  const sorryText = (SORRY[about.language] ?? SORRY["en-IN"])(about.me);
  const [hello, sorry] = await Promise.all([greeting, sorryText].map((text) => voice(text, about.language)));
  return { about, words, voice, greeting, hello, sorry, sorryText };
}

/**
 * Talks in one call. `line` has play(sound), which is followed by the event "played", and hangUp().
 * Give everything that comes from the phone to `sound` and `event`, and call `closed` if the phone goes away.
 * `tell(what, more)` hears what is happening. `finished` gives the run, or null if no call was taken.
 */
export function oneCall({ line, box, ready, tell }) {
  const { about, words, voice, greeting, hello, sorry, sorryText } = ready;
  const run = { id: crypto.randomUUID(), at: Date.now(), turns: [], over: false, saved: false };
  const ear = new Ear(RATE);
  let talking = null;
  let played = () => {};
  let heardAt = 0;
  let done;
  const finished = new Promise((resolve) => (done = resolve));
  const playAll = (sound) => run.over ? undefined : new Promise((resolve) => {
    played = resolve;
    line.play(sound);
  });
  const tools = {
    listen: () => ear.listen(),
    transcribe: (speech) => {
      heardAt = Date.now();
      return transcribeSpeech(speech, [about.me, about.you]);
    },
    heard: (text) => tell("caller", text),
    answer: (turns) => answer(about, turns),
    save: (turns, last) => leaveNote(box, run.id, { at: run.at, turns }, last),
    sorry: () => {
      tell("assistant", sorryText);
      return playAll(sorry);
    },
    async say(text) {
      const sound = text === greeting ? hello : await voice(text, about.language);
      tell("assistant", text, heardAt && (Date.now() - heardAt) / 1000);
      heardAt = 0;
      await playAll(sound);
    },
  };
  const end = () => {
    run.over = true;
    played();
    ear.close();
  };
  const closed = async () => {
    end();
    await talking;
    done(talking ? run : null);
  };
  return {
    finished,
    closed,
    sound: (samples) => ear.hear(samples),
    event(event) {
      const [what, ...rest] = event.split(" ");
      if (what === "played") return played();
      if (what === "live" && !talking) {
        run.at = Date.now();
        talking = talk(run, words, about, tools).finally(() => line.hangUp());
      }
      if (what === "deaf") run.deaf = DEAF[rest[0]] ?? DEAF.unknown;
      if (what === "error") end();
      tell(what, rest.join(" "));
      if (what === "ended") closed();
    },
  };
}
