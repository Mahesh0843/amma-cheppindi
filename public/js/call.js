import { answer, leaveNote, readBox, speech, transcribeSpeech } from "./api.js";
import { hasSound, RATE } from "./audio.js";
import { fromLink } from "./box.js";
import { WORDS } from "./call-words.js";
import { Listener } from "./listener.js";
import { all } from "./store.js";

const $ = (id) => document.getElementById(id);
const player = new Audio();
const STATUS_LASTS = 12 * 3_600_000; // "Busy until 5" must not be told to someone tomorrow.
const box = fromLink(location.hash);
let about; // who is busy, who is calling, and in which language
let words;
let call = null;

const show = (text) => ($("state").textContent = text);

function addLine(who, text) {
  const line = document.createElement("li");
  line.className = who;
  const name = document.createElement("strong");
  name.textContent = who === "caller" ? words.you : words.assistant;
  line.append(name, text);
  $("talk").append(line);
  line.scrollIntoView({ block: "nearest" });
}

async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const context = new AudioContext({ sampleRate: RATE });
  const listener = new Listener(RATE);
  await context.audioWorklet.addModule("/js/mic-worklet.js");
  const node = new AudioWorkletNode(context, "mic", { numberOfOutputs: 0, processorOptions: { size: listener.size } });
  context.createMediaStreamSource(stream).connect(node);
  let heard = null;
  node.port.onmessage = ({ data }) => {
    if (!heard) return; // The assistant is speaking or thinking.
    const result = listener.push(data);
    if (result) stopListening(result);
  };
  const stopListening = (result) => {
    const done = heard;
    heard = null;
    listener.reset();
    done?.(result);
  };
  return {
    listen: () => new Promise((resolve) => (heard = resolve)),
    close() {
      if (context.state === "closed") return;
      stopListening({ speech: listener.unfinished() });
      stream.getTracks().forEach((track) => track.stop());
      context.close();
    },
  };
}

async function say(run, text) {
  run.turns.push({ who: "assistant", text });
  const blob = await speech(text, about.language);
  if (run.over) return;
  show(words.speaking);
  addLine("assistant", text);
  const url = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      run.stopVoice = resolve;
      player.onended = resolve;
      player.onerror = () => reject(new Error("voice"));
      player.src = url;
      player.play().catch(reject);
    });
  } finally {
    player.pause();
    URL.revokeObjectURL(url);
  }
}

/** Saves after everything the caller says, so a dropped call still leaves a note. */
async function save(run, done) {
  if (!run.turns.some((t) => t.who === "caller")) return;
  try {
    await leaveNote(box, run.id, { at: run.at, turns: run.turns }, done);
    run.saved = true;
  } catch {
    run.saved = false;
  }
}

async function talk(run) {
  await say(run, words.greeting(about.me, about.you));
  let missed = 0;
  while (!run.over) {
    show(words.listening);
    const heard = await run.mic.listen();
    show(words.thinking);
    const text = heard.speech && hasSound(heard.speech) ? await transcribeSpeech(heard.speech, [about.me, about.you]) : "";
    if (run.over && !text) return;
    if (!text) {
      if (++missed >= 2) return await say(run, words.goodbye(about.me));
      await say(run, words.unheard);
      continue;
    }
    missed = 0;
    run.turns.push({ who: "caller", text });
    addLine("caller", text);
    if (run.over) return; // They hung up right after saying this. It is still saved.
    const [next] = await Promise.all([answer(about, run.turns), save(run, false)]);
    if (run.over) return;
    await say(run, next.say);
    if (next.end) return;
  }
}

async function start() {
  // Play something inside the tap, or the phone may block the assistant's voice.
  player.play().catch(() => {});
  $("talk").replaceChildren();
  $("see").hidden = true;
  $("call").disabled = true;
  show(words.connecting);
  const run = { id: crypto.randomUUID(), at: Date.now(), turns: [], over: false, saved: false };
  try {
    run.mic = await openMic();
  } catch {
    show(words.noMic);
    $("call").disabled = false;
    return;
  }
  const awake = await navigator.wakeLock?.request("screen").catch(() => null);
  call = run;
  $("call").disabled = false;
  $("call").textContent = words.hangUp;
  $("call").classList.add("end");
  let failed = false;
  await talk(run).catch(() => (failed = true));
  call = null;
  run.over = true;
  run.mic.close();
  awake?.release();
  $("call").disabled = true;
  await save(run, true);
  const spoke = run.turns.some((t) => t.who === "caller");
  if (spoke) show(run.saved ? words.sent(about.me) : words.unsent(about.me));
  else show(failed ? words.broken(about.me) : words.nothing);
  $("see").hidden = !(run.saved && await isMine());
  $("call").textContent = words.again;
  $("call").classList.remove("end");
  $("call").disabled = false;
}

function hangUp(run) {
  run.over = true;
  run.stopVoice?.();
  run.mic.close();
}

/** True on the owner's own phone, when they are trying their own link. */
const isMine = () => all("people").then((people) => people.some((p) => p.box?.id === box.id), () => false);

async function open() {
  if (!box) return show("This link is not complete. Please ask for it again.");
  try {
    about = await readBox(box);
    if (Date.now() - about.statusAt > STATUS_LASTS) about.status = "";
  } catch (error) {
    return show(error.code === "offline" ? error.message : "This link no longer works. Please phone instead, or ask for a new link.");
  }
  words = WORDS[about.language] ?? WORDS["en-IN"];
  document.documentElement.lang = about.language;
  document.title = words.title(about.me);
  $("title").textContent = words.title(about.me);
  $("intro").textContent = words.intro(about.me);
  $("privacy").textContent = words.privacy;
  $("emergency").textContent = words.emergency;
  $("call").textContent = words.call;
  $("call").hidden = false;
  show("");
  $("call").addEventListener("click", () => (call ? hangUp(call) : start()));
}

open();
