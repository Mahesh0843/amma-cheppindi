// An invented family, so anyone can try the app without a voice note of their
// own. The answers and voices were made with Sarvam once and saved as files.
export const isSample = (item) => item.id.startsWith("sample-");

/** What a sample note says in the chosen language. */
export const inLanguage = (note, language) => ({ ...note.versions[language], language });

async function file(name) {
  const res = await fetch(`/samples/${name}`);
  if (!res.ok) throw new Error("sample missing");
  return res;
}

export const sampleSpeech = async (note, language) => (await file(`${note.file}.${language}.mp3`)).blob();

export async function loadSamples(language, now = Date.now()) {
  const { people, notes } = await (await file("samples.json")).json();
  return {
    people: people.map((person) => ({ phone: "", words: [], ...person })),
    notes: await Promise.all(notes.map(async ({ id, personId, minutesAgo, transcript, urgency, versions }) => ({
      id: `sample-${id}`, file: id, personId, transcript, urgency, versions,
      audio: await (await file(`${id}.mp3`)).blob(),
      createdAt: now - minutesAgo * 60_000, status: "ready", heard: false, called: false,
      ...inLanguage({ versions }, language),
    }))),
  };
}
