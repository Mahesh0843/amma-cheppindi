import { NoteError, speech, transcribe, understand } from "./api.js";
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
    const { people, notes } = await loadSamples(language());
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
        id: person?.id ?? crypto.randomUUID(),
        name: get("name"), relation: get("relation"), phone: get("phone"), rule: get("rule"),
        words: get("words").split(",").map((w) => w.trim()).filter(Boolean).slice(0, 50),
      };
      if (!saved.name) return;
      await put("people", saved);
      state.people = [...state.people.filter((p) => p.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name));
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
    el("div", { className: "who" }, el("h3", {}, person.name), el("span", { className: "soft" }, `${isSample(note) ? "Sample · " : ""}${when(note.createdAt)}`)),
    flag && el("p", { className: "flag" }, flag),
    note.status === "working" && el("p", { role: "status" }, state.progress.get(note.id) ?? "Working…"),
    note.status === "failed" && el("p", { className: "flag" }, note.error),
    note.status === "ready" && el("p", { className: "gist" }, note.spoken),
    note.status === "ready" && (state.reading === note.id
      ? button("Stop", "plain", stopReading)
      : button("Read it to me", "main", () => readAloud([note]))),
    note.status === "failed" && button("Try again", "main", () => work(note)),
    note.status !== "working" && el("details", {}, el("summary", {}, "Original note"),
      originalAudio(note),
      note.transcript && el("p", { className: "gist" }, note.transcript),
      button("Delete this note", "plain danger", () =>
        confirmDelete("Delete this note?", "It is removed from this app. The original in your chat app stays.", () => dropNote(note)))));
}

const urls = new Map();
function originalAudio(note) {
  if (!urls.has(note.id)) urls.set(note.id, URL.createObjectURL(note.audio));
  return el("audio", { controls: true, preload: "none", src: urls.get(note.id) });
}

function homeView() {
  if (state.notes.length === 0) {
    return [el("section", { className: "card empty" },
      el("h2", {}, "Too busy to listen? I'll listen for you."),
      el("p", {}, "Give me a voice note. I'll tell you the main point aloud, and what to talk about when you call back."),
      button("Try it with a sample family", "main big", trySamples),
      el("p", {}, "Or use your own voice notes:"),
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
    state.notes.some(isSample) && el("section", { className: "card" },
      el("p", {}, "This is a sample family. The people and their notes are invented."),
      el("div", { className: "row" }, button("Remove the samples", "plain", removeSamples))),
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
      el("div", { className: "row" }, button("Edit", "plain", () => editPerson(p))))))];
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
  if ("serviceWorker" in navigator) await navigator.serviceWorker.register("/sw.js");
  await navigator.storage?.persist?.();
}

start().catch(() => say("This browser can't save notes. Try Chrome, outside a private window.", true));
