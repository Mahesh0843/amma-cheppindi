import { NoteError, removeBox, saveBox, speech, takeNotes, transcribe, understand } from "./api.js";
import { linkFor, newBox } from "./box.js";
import { answerNextCall, fixSetup, inPhoneApp, setup, stopAnswering } from "./phone-app.js";
import { RING_SECONDS, STOPS } from "./phone-talk.js";
import { callBacks, FLAGS, LANGUAGES, RULES, speaksNow, wordsToSpeak } from "./rules.js";
import { inLanguage, isSample, loadSamples, sampleSpeech } from "./samples.js";
import { all, put, remove, takeShared } from "./store.js";

const $ = (id) => document.getElementById(id);
const state = { view: "home", people: [], notes: [], progress: new Map(), reading: null };
const player = new Audio();
let playerUrl = "";
let playRun = 0;

/** Builds an element. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const button = (label, className, onclick) => el("button", { type: "button", className, onclick }, label);
const language = () => $("language").value;
const personOf = (note) => state.people.find((p) => p.id === note.personId) ?? { name: "Someone", relation: "", rule: "short", words: [] };
const when = (time) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(time);

/** Saves a note, unless it was deleted while something was still working on it. */
async function save(note) {
  if (state.notes.includes(note)) await put("notes", note);
}

let statusTimer;
function say(message, stay = false) {
  clearTimeout(statusTimer);
  $("status").textContent = message;
  if (message && !stay) statusTimer = setTimeout(() => ($("status").textContent = ""), 5000);
}

// --- Speaking ---------------------------------------------------------------

async function speechFor(note) {
  const wanted = language();
  if (isSample(note)) return sampleSpeech(note, wanted);
  if (note.language !== wanted) {
    // Rewrite the summary in the new language, but never lower a warning already given.
    const { urgency, ...words } = await understand(note.transcript, personOf(note), wanted);
    if (note.urgency === "unknown") note.urgency = urgency;
    Object.assign(note, words, { language: wanted, speech: null });
    await save(note);
    render();
  }
  if (!note.speech) {
    note.speech = await speech(wordsToSpeak(note, wanted), wanted);
    await save(note);
  }
  return note.speech;
}

function playBlob(blob) {
  player.pause();
  URL.revokeObjectURL(playerUrl);
  playerUrl = URL.createObjectURL(blob);
  player.src = playerUrl;
  return new Promise((resolve, reject) => {
    player.onended = () => resolve();
    // A pause event left over from the previous note arrives while this one is already playing.
    player.onpause = () => player.paused && resolve();
    player.onerror = () => reject(new NoteError("unreadable"));
    player.play().catch(reject);
  });
}

/** Reads notes aloud one after another. A new call stops the previous one. */
async function readAloud(notes) {
  const run = ++playRun;
  for (const note of notes) {
    if (run !== playRun) return;
    state.reading = note.id;
    render();
    try {
      say(`Reading ${personOf(note).name}'s note…`, true);
      const blob = await speechFor(note);
      if (run !== playRun) return;
      await playBlob(blob);
      if (run !== playRun) return;
      note.heard = true;
      await save(note);
      say("");
    } catch (error) {
      if (run !== playRun) return;
      say(error?.name === "NotAllowedError" ? "Tap “Read it to me” to hear this note." : error.message);
      break;
    }
  }
  state.reading = null;
  render();
}

function stopReading() {
  playRun++;
  player.pause();
  state.reading = null;
  say("");
  render();
}

// --- Working through a note ---------------------------------------------------

async function work(note) {
  const person = personOf(note);
  const wanted = language();
  const step = (label) => {
    state.progress.set(note.id, label);
    render();
  };
  note.status = "working";
  note.error = "";
  try {
    if (!note.transcript) {
      step("Listening to the note…");
      note.transcript = await transcribe(note.audio, person.words ?? [], (done, total) => {
        if (total > 1) step(`Listening… part ${done} of ${total}`);
      });
      await save(note);
    }
    step("Finding the main point…");
    Object.assign(note, await understand(note.transcript, person, wanted), { language: wanted, speech: null });
    note.status = "ready";
  } catch (error) {
    note.status = "failed";
    note.error = error instanceof NoteError ? error.message : "Something went wrong. Please try again.";
  }
  state.progress.delete(note.id);
  await save(note);
  render();
  if (note.status !== "ready" || !state.notes.includes(note)) return;
  if (speaksNow(person.rule, note.urgency)) await readAloud([note]);
  else say(person.rule === "later" ? `Kept for later: ${person.name}` : `New from ${person.name}`);
}

async function addNote(blob, personId) {
  const note = {
    id: crypto.randomUUID(), personId, audio: blob, createdAt: Date.now(),
    status: "working", transcript: "", spoken: "", ask: [], tell: [], urgency: "unknown", heard: false, called: false,
  };
  await put("notes", note);
  state.notes.unshift(note);
  state.view = "home";
  await work(note);
}

// --- Samples --------------------------------------------------------------------

async function trySamples() {
  say("Getting the sample family…", true);
  try {
    const { people: invented, notes } = await loadSamples(language());
    const people = invented.map((p) => ({ ...p, ...state.people.find((known) => known.id === p.id) }));
    for (const person of people) await put("people", person);
    for (const note of notes) await put("notes", note);
    state.people = [...state.people.filter((p) => !isSample(p)), ...people].sort((a, b) => a.name.localeCompare(b.name));
    state.notes = [...state.notes.filter((n) => !isSample(n)), ...notes].sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    say("The samples could not be loaded. Please check your connection.");
    return;
  }
  say("");
  state.view = "home";
  render();
  scrollTo(0, 0);
  // Do what the app does when a note like this arrives.
  await readAloud(state.notes.filter((n) => isSample(n) && n.urgency === "urgent"));
}

async function removeSamples() {
  for (const note of state.notes.filter(isSample)) await dropNote(note);
  // Keep a sample person who has been given a real note.
  for (const person of state.people.filter((p) => isSample(p) && !state.notes.some((n) => n.personId === p.id))) {
    if (person.box) await removeBox(person.box).catch(() => {});
    await remove("people", person.id);
    state.people = state.people.filter((p) => p !== person);
  }
  render();
}

/** Samples are saved in every language, so they switch at once and cost nothing. */
async function changeLanguage() {
  localStorage.setItem("language", language());
  for (const note of state.notes.filter(isSample)) {
    Object.assign(note, inLanguage(note, language()));
    await save(note);
  }
  render();
}

// --- Calls ----------------------------------------------------------------------

const INVITE = {
  "te-IN": (me) => `నేను ఫోన్ ఎత్తకపోతే, ఇది నొక్కి నా AI అసిస్టెంట్‌తో మాట్లాడండి. మీరు చెప్పింది నాకు వస్తుంది. - ${me}`,
  "hi-IN": (me) => `अगर मैं फ़ोन न उठाऊँ, तो इसे दबाकर मेरी AI असिस्टेंट से बात कीजिए। आपकी बात मुझ तक पहुँच जाएगी। - ${me}`,
  "en-IN": (me) => `If I don't pick up, tap this and talk to my AI assistant. I will get what you say. - ${me}`,
};

const me = () => JSON.parse(localStorage.getItem("me") ?? "null") ?? { name: "", status: "", statusAt: 0 };

const detailsFor = (person) => ({
  me: me().name, status: me().status, statusAt: me().statusAt,
  you: person.name, relation: person.relation, language: person.callLanguage,
});
const shareDetails = (person) => saveBox(person.box, detailsFor(person));

async function savePerson(person) {
  await put("people", person);
  state.people = [...state.people.filter((p) => p.id !== person.id), person].sort((a, b) => a.name.localeCompare(b.name));
}

/** Notes from calls wait on the server, locked, until this phone collects them. */
let collecting = false;
async function collectCalls() {
  if (collecting || document.hidden) return;
  collecting = true;
  try {
    for (const person of state.people.filter((p) => p.box)) {
      const arrived = await takeNotes(person.box, []).catch(() => []);
      if (arrived.length === 0) continue;
      const fresh = [];
      for (const { id, at, turns } of arrived) {
        if (state.notes.some((n) => n.id === `call-${id}`)) continue;
        const note = {
          id: `call-${id}`, personId: person.id, turns, createdAt: at,
          transcript: turns.filter((t) => t.who === "caller").map((t) => t.text).join("\n"),
          status: "working", spoken: "", ask: [], tell: [], urgency: "unknown", heard: false, called: false,
        };
        await put("notes", note);
        fresh.push(note);
      }
      state.notes = [...fresh, ...state.notes].sort((a, b) => b.createdAt - a.createdAt);
      // Only now that they are saved here may the server delete them.
      await takeNotes(person.box, arrived.map((n) => n.id)).catch(() => {});
      for (const note of fresh) await work(note);
    }
  } finally {
    collecting = false;
  }
}

function callForm(person, then) {
  const mine = me();
  const problem = el("p", { className: "flag", hidden: true });
  const form = el("form", {
    onsubmit: async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const get = (key) => String(data.get(key) ?? "").trim();
      if (!get("me")) return;
      const statusAt = get("status") === mine.status ? mine.statusAt : Date.now();
      localStorage.setItem("me", JSON.stringify({ name: get("me"), status: get("status"), statusAt }));
      try {
        if (person) {
          const next = { ...person, callLanguage: get("callLanguage"), box: person.box ?? newBox() };
          await shareDetails(next);
          await savePerson(next);
        }
        for (const other of state.people.filter((p) => p.box && p.id !== person?.id)) await shareDetails(other);
      } catch (error) {
        problem.textContent = error.message;
        problem.hidden = false;
        return;
      }
      $("dialog").close();
      render();
      if (person) then(state.people.find((p) => p.id === person.id));
      else say("Saved. Callers will hear this.");
    },
  },
    el("h2", {}, person ? `Let ${person.name} talk to your assistant` : "What callers hear"),
    problem,
    el("label", { className: "field" }, "Your name, as they call you", el("input", { name: "me", value: mine.name, required: true, maxLength: 60, autocomplete: "off", placeholder: "Ravi" })),
    el("label", { className: "field" }, "What should callers know? (optional)", el("input", { name: "status", value: mine.status, maxLength: 200, autocomplete: "off", placeholder: "In a meeting until 5. Will call after that." })),
    el("p", { className: "soft" }, "The assistant says only this about you. It is forgotten after 12 hours."),
    person && el("fieldset", {}, el("legend", {}, `Which language does ${person.name} speak?`),
      Object.entries(LANGUAGES).map(([code, name]) => el("label", { className: "choice" },
        el("input", { type: "radio", name: "callLanguage", value: code, checked: code === (person.callLanguage ?? language()) }), name))),
    el("div", { className: "row" }, el("button", { type: "submit", className: "main" }, "Save"), button("Cancel", "plain", () => $("dialog").close())));
  openDialog(form);
}

function showLink(person) {
  const link = linkFor(person.box, location.origin);
  const message = INVITE[person.callLanguage](me().name);
  const copy = () => navigator.clipboard.writeText(`${message}\n${link}`).then(() => say("Copied. Paste it in your chat."), () => say("Could not copy. Hold the link to copy it."));
  openDialog(el("div", { className: "stack" },
    el("h2", {}, `${person.name}'s call link`),
    el("p", {}, `Send this to ${person.name} once. When you can't pick up, they tap it and talk to your assistant. You get the note here.`),
    el("p", { className: "link" }, link),
    navigator.share && button("Send the link", "main big", () => navigator.share({ text: message, url: link }).catch(() => {})),
    button("Copy the message", navigator.share ? "plain" : "main big", copy),
    el("a", { className: "plain", href: link, target: "_blank" }, "Try it yourself"),
    el("p", { className: "soft" }, `Anyone with this link can leave you a note as ${person.name}, so send it only to them.`),
    el("div", { className: "row" },
      button("Change", "plain", () => callForm(person, showLink)),
      button("Turn off this link", "plain danger", () => turnOffLink(person)),
      button("Close", "plain", () => $("dialog").close()))));
}

async function turnOffLink(person) {
  try {
    await removeBox(person.box);
  } catch (error) {
    if (error.code !== "no_box") return say(error.message);
  }
  const { box, ...rest } = person;
  await savePerson(rest);
  $("dialog").close();
  render();
  say(`${person.name}'s link no longer works.`);
}

const callLink = (person) => (person.box ? showLink(person) : callForm(person, showLink));

/** Lets anyone play the mother, so the whole idea can be tried on one phone. */
async function tryCall() {
  const amma = state.people.find((p) => p.id === "sample-amma") ?? { id: "sample-amma", name: "Amma", relation: "Mother", phone: "", rule: "now", words: [] };
  await savePerson(amma);
  callLink(amma);
}

// --- Real phone calls, only in the Android app ----------------------------------

const SETUP = {
  install: ["To answer real calls, this app needs Shizuku, a free app that gives it access to call sound.", "Get Shizuku"],
  start: ["Shizuku is installed but not running. Open it, choose \"Start via Wireless debugging\" and follow its steps. Then come back here.", "Open Shizuku"],
  allow: ["Shizuku is running. Now let Amma Cheppindi use it.", "Allow"],
};

function answerDialog(person) {
  const missing = setup(() => $("dialog").open && $("dialog").querySelector("#answer-setup") && answerDialog(person));
  const close = button("Close", "plain", () => $("dialog").close());
  if (missing !== "ready") {
    const [text, label] = SETUP[missing];
    return openDialog(el("div", { className: "stack", id: "answer-setup" },
      el("h2", {}, "One thing to set up"), el("p", {}, text), el("div", { className: "row" }, button(label, "main", fixSetup), close)));
  }
  const now = el("p", { role: "status" });
  const talk = el("ol", { className: "lines" });
  const go = button("Answer the next call", "main big", async () => {
    go.hidden = close.hidden = true;
    stop.hidden = false;
    talk.replaceChildren();
    now.textContent = "Getting ready…";
    let last = "";
    let problem = "";
    const run = await answerNextCall(detailsFor(person), person.box, (what, text) => {
      if (what === "caller" || what === "assistant") {
        talk.append(el("li", {}, el("strong", {}, what === "caller" ? `${person.name}: ` : "Assistant: "), text));
        talk.lastChild.scrollIntoView({ block: "nearest" });
      } else if (what === "waiting") now.textContent = "Waiting for a call. You can lock the phone.";
      else if (what === "ringing") now.textContent = `Ringing. The assistant answers in ${RING_SECONDS} seconds, unless you pick up.`;
      else if (what === "live") now.textContent = "The assistant is on the call.";
      else if (what === "stop") last = STOPS[text] ?? text;
      else if (what === "error") problem = text;
    }).catch((error) => {
      problem = error.message;
      return null;
    });
    go.hidden = close.hidden = false;
    stop.hidden = true;
    if (run?.failed) problem ||= run.failed.message;
    if (run?.saved) last = "The call has ended. The note will be in Notes in a moment.";
    else if (run?.deaf) last = run.deaf;
    else if (run) last = run.turns.some((t) => t.who === "caller") ? "The call has ended, but the note could not be sent." : "The call has ended. The caller said nothing, so there is no note.";
    now.textContent = [last || "Stopped. No call will be answered.", problem && `Problem: ${problem}`].filter(Boolean).join(" ");
    if (run?.saved) await collectCalls();
  });
  const stop = button("Stop", "plain danger big", stopAnswering);
  stop.hidden = true;
  openDialog(el("div", { className: "stack" },
    el("h2", {}, `Answer a call from ${person.name}`),
    el("p", {}, `The assistant answers the next call to this phone and speaks to the caller as ${person.name}, whoever it is. It answers one call, then stops.`),
    now, talk, go, stop, close));
}

// --- Dialogs ------------------------------------------------------------------

function openDialog(...content) {
  $("dialog").replaceChildren(...content);
  if (!$("dialog").open) $("dialog").showModal();
}

function askWho(blob) {
  const choose = (id) => {
    $("dialog").close();
    addNote(blob, id);
  };
  openDialog(el("div", { className: "stack" },
    el("h2", {}, "Who is this from?"),
    state.people.map((p) => button(p.relation ? `${p.name} (${p.relation})` : p.name, "plain big", () => choose(p.id))),
    button("Someone new", "main big", () => editPerson(null, choose)),
    button("Cancel", "plain", () => $("dialog").close()),
  ));
}

function editPerson(person, then) {
  const field = (label, name, value, extra = {}) =>
    el("label", { className: "field" }, label, el("input", { name, value: value ?? "", autocomplete: "off", ...extra }));
  const form = el("form", {
    onsubmit: async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const get = (key) => String(data.get(key) ?? "").trim();
      const saved = {
        ...person,
        id: person?.id ?? crypto.randomUUID(),
        name: get("name"), relation: get("relation"), phone: get("phone"), rule: get("rule"),
        words: get("words").split(",").map((w) => w.trim()).filter(Boolean).slice(0, 50),
      };
      if (!saved.name) return;
      await savePerson(saved);
      if (saved.box) shareDetails(saved).catch(() => say("The call link still has the old details. Save again when you are online."));
      $("dialog").close();
      render();
      then?.(saved.id);
    },
  },
    el("h2", {}, person ? "Edit person" : "Add a person"),
    field("Name", "name", person?.name, { required: true, maxLength: 60, placeholder: "Amma" }),
    field("Who they are to you", "relation", person?.relation, { maxLength: 40, placeholder: "Mother" }),
    field("Phone number, for the call button", "phone", person?.phone, { type: "tel", maxLength: 20 }),
    el("fieldset", {}, el("legend", {}, "When a note comes from them"),
      Object.entries(RULES).map(([key, rule]) => el("label", { className: "choice" },
        el("input", { type: "radio", name: "rule", value: key, checked: key === (person?.rule ?? "now") }), rule.label)),
      el("p", { className: "soft" }, "Notes that may be urgent are always read right away.")),
    field("Names and places they often say (optional)", "words", person?.words?.join(", "), { placeholder: "Ravi, Guntur, Sai Baba temple" }),
    el("div", { className: "row" },
      el("button", { type: "submit", className: "main" }, "Save"),
      button("Cancel", "plain", () => $("dialog").close()),
      person && button("Delete person", "plain danger", () => deletePerson(person))),
  );
  openDialog(form);
}

function confirmDelete(title, detail, action) {
  openDialog(el("div", { className: "stack" }, el("h2", {}, title), el("p", {}, detail),
    el("div", { className: "row" },
      button("Delete", "plain danger", async () => {
        await action();
        $("dialog").close();
        render();
      }),
      button("Keep", "main", () => $("dialog").close()))));
}

async function dropNote(note) {
  // Out of the list first, so nothing still running can save it again.
  state.notes = state.notes.filter((n) => n !== note);
  if (state.reading === note.id) stopReading();
  URL.revokeObjectURL(urls.get(note.id));
  urls.delete(note.id);
  await remove("notes", note.id);
}

function deletePerson(person) {
  confirmDelete(`Delete ${person.name}?`, "Their notes in this app are deleted too. The originals in your chat app stay.", async () => {
    for (const note of state.notes.filter((n) => n.personId === person.id)) await dropNote(note);
    if (person.box) await removeBox(person.box).catch(() => {});
    await remove("people", person.id);
    state.people = state.people.filter((p) => p.id !== person.id);
  });
}

// --- Screens --------------------------------------------------------------------

const talkList = (title, items) => items.length > 0 && el("div", { className: "talk" },
  el("strong", {}, title), el("ul", {}, items.map((item) => el("li", {}, item))));

function callCard({ person, ask, tell, noteIds }) {
  const phone = (person.phone ?? "").replace(/[^\d+]/g, "");
  return el("article", { className: "card" },
    el("div", { className: "who" }, el("h3", {}, `Call ${person.name}`),
      el("span", { className: "soft" }, noteIds.length === 1 ? "1 note" : `${noteIds.length} notes`)),
    talkList("Ask about", ask),
    talkList("They asked you", tell),
    el("div", { className: "row" },
      phone ? el("a", { className: "main", href: `tel:${phone}` }, `Call ${person.name}`)
        : button("Add phone number", "plain", () => editPerson(person)),
      button("I called", "plain", async () => {
        for (const note of state.notes.filter((n) => noteIds.includes(n.id))) {
          note.called = note.heard = true;
          await put("notes", note);
        }
        say(`Done. ${person.name} will be happy you called.`);
        render();
      })));
}

function noteCard(note) {
  const person = personOf(note);
  const flag = note.status === "ready" ? FLAGS[note.urgency] : "";
  return el("article", { className: flag ? "card flagged" : "card" },
    el("div", { className: "who" }, el("h3", {}, person.name), el("span", { className: "soft" }, `${isSample(note) ? "Sample · " : note.turns ? "Call · " : ""}${when(note.createdAt)}`)),
    flag && el("p", { className: "flag" }, flag),
    note.status === "working" && el("p", { role: "status" }, state.progress.get(note.id) ?? "Working…"),
    note.status === "failed" && el("p", { className: "flag" }, note.error),
    note.status === "ready" && el("p", { className: "gist" }, note.spoken),
    note.status === "ready" && (state.reading === note.id
      ? button("Stop", "plain", stopReading)
      : button("Read it to me", "main", () => readAloud([note]))),
    note.status === "failed" && button("Try again", "main", () => work(note)),
    note.status !== "working" && el("details", {}, el("summary", {}, note.turns ? "The whole call" : "Original note"),
      note.audio && originalAudio(note),
      note.turns ? el("ol", { className: "lines" }, note.turns.map(({ who, text }) =>
        el("li", { className: who }, el("strong", {}, who === "caller" ? person.name : "Your assistant"), text)))
        : note.transcript && el("p", { className: "gist" }, note.transcript),
      button("Delete this note", "plain danger", () =>
        confirmDelete("Delete this note?", note.turns ? "This is the only copy of the call." : "It is removed from this app. The original in your chat app stays.", () => dropNote(note)))));
}

const urls = new Map();
function originalAudio(note) {
  if (!urls.has(note.id)) urls.set(note.id, URL.createObjectURL(note.audio));
  return el("audio", { controls: true, preload: "none", src: urls.get(note.id) });
}

const statusNow = () => (Date.now() - me().statusAt < 12 * 3_600_000 ? me().status : "");

function homeView() {
  if (state.notes.length === 0 && !state.people.some((p) => p.box)) {
    return [el("section", { className: "card empty" },
      el("h2", {}, "Can't pick up? I'll talk to them for you."),
      el("p", {}, "Your family taps a link and talks to me in their language. I tell you the main point aloud, warn you if it may be urgent, and list what to say when you call back."),
      button("Talk to it as Amma", "main big", tryCall),
      button("See a sample family", "plain big", trySamples),
      el("p", { className: "soft" }, "To use it for real, open People, add someone and send them their call link."),
      el("p", {}, "It listens to voice notes too:"),
      el("ol", {},
        el("li", {}, "Install this app from your browser menu."),
        el("li", {}, "In your chat app, hold a voice note and tap Share."),
        el("li", {}, "Choose Amma Cheppindi, then say who it's from.")),
      el("p", { className: "soft" }, "Notes are saved only on this phone. To understand them, the sound and words are sent to Sarvam AI. Please let your family know."))];
  }
  const waiting = state.notes.filter((n) => n.status === "ready" && !n.heard);
  const calls = callBacks(state.people, state.notes);
  const rest = state.notes.filter((n) => !waiting.includes(n));
  return [
    state.people.some((p) => p.box) && el("section", { className: "card" },
      el("div", { className: "who" }, el("h2", {}, "Callers hear"), button("Change", "plain", () => callForm(null))),
      el("p", {}, statusNow() || `${me().name} can't talk right now.`)),
    state.notes.some(isSample) && el("section", { className: "card" },
      el("p", {}, "This is a sample family. The people and their notes are invented."),
      el("div", { className: "row" }, button("Remove the samples", "plain", removeSamples))),
    state.notes.length === 0 && el("p", { className: "soft" }, "No notes yet. When someone uses their call link, the note appears here."),
    waiting.length > 0 && el("section", {},
      el("h2", {}, waiting.length === 1 ? "1 note waiting for you" : `${waiting.length} notes waiting for you`),
      waiting.length > 1 && button("Read them all to me", "main big", () => readAloud([...waiting].reverse())),
      waiting.map(noteCard)),
    calls.length > 0 && el("section", {}, el("h2", {}, "Call back"), calls.map(callCard)),
    rest.length > 0 && el("section", {}, el("h2", {}, waiting.length ? "Other notes" : "Notes"), rest.map(noteCard)),
  ];
}

function peopleView() {
  return [el("section", {},
    el("div", { className: "head" }, el("h2", {}, "People"), button("Add a person", "main", () => editPerson(null))),
    state.people.length === 0 && el("p", { className: "soft" }, "Add the people who send you voice notes, and choose what happens for each."),
    state.people.map((p) => el("article", { className: "card" },
      el("div", { className: "who" }, el("h3", {}, p.name), el("span", { className: "soft" }, p.relation)),
      el("p", {}, RULES[p.rule].short),
      el("div", { className: "row" },
        inPhoneApp && button("Answer my phone", "main", () => (p.box ? answerDialog(p) : callForm(p, answerDialog))),
        button(p.box ? "Call link" : "Make a call link", p.box || inPhoneApp ? "plain" : "main", () => callLink(p)), button("Edit", "plain", () => editPerson(p))))))];
}

function render() {
  const views = { home: homeView, people: peopleView };
  $("main").replaceChildren(...views[state.view]().filter(Boolean));
  for (const view of Object.keys(views)) {
    if (view === state.view) $(`tab-${view}`).setAttribute("aria-current", "page");
    else $(`tab-${view}`).removeAttribute("aria-current");
  }
}

// --- Start ------------------------------------------------------------------------

async function start() {
  // Load first: a note added before this would not find its person.
  state.people = (await all("people")).sort((a, b) => a.name.localeCompare(b.name));
  state.notes = (await all("notes")).sort((a, b) => b.createdAt - a.createdAt);

  const saved = localStorage.getItem("language");
  $("language").append(...Object.entries(LANGUAGES).map(([code, name]) => el("option", { value: code, selected: code === saved }, name)));
  $("language").addEventListener("change", changeLanguage);
  for (const view of ["home", "people"]) {
    $(`tab-${view}`).addEventListener("click", () => {
      state.view = view;
      render();
    });
  }
  $("add-note").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", () => {
    const [file] = $("file").files;
    $("file").value = "";
    if (file) askWho(file);
  });

  for (const note of state.notes.filter((n) => n.status === "working")) {
    note.status = "failed";
    note.error = "The app closed before this note was finished.";
  }
  render();

  const share = new URLSearchParams(location.search).get("share");
  if (share) history.replaceState(null, "", "/");
  if (share === "ready") {
    const blob = await takeShared();
    if (blob) askWho(blob);
  } else if (share) {
    say("The voice note didn't arrive. Please share it again.");
  }
  // The Android app has the pages inside it, so it needs no saved copy.
  if ("serviceWorker" in navigator && !inPhoneApp) await navigator.serviceWorker.register("/sw.js");
  await navigator.storage?.persist?.();
  document.addEventListener("visibilitychange", collectCalls);
  setInterval(collectCalls, 30_000);
  await collectCalls();
}

start().catch(() => say("This browser can't save notes. Try Chrome, outside a private window.", true));
