// A stand-in for Sarvam, for testing without a key or credits.
// It rejects requests that do not match the documented format.
// Run: node scripts/mock-sarvam.mjs   (listens on 8799)
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const voice = process.argv[2] ? readFileSync(process.argv[2]).toString("base64") : "";
const LINES = [
  "నాన్నా, నేను గుడికి వెళ్ళి వచ్చాను. మోకాలు కొంచెం నొప్పిగా ఉంది.",
  "నువ్వు ఊరికి ఎప్పుడు వస్తున్నావు? రవి కూడా అడిగాడు.",
  "వీలైనప్పుడు ఫోన్ చెయ్యి.",
];
let part = 0;
const only = (value, keys) => Object.keys(value).every((k) => keys.includes(k));

const routes = {
  async "/speech-to-text"(req) {
    const form = await req.formData();
    const wav = Buffer.from(await form.get("file").arrayBuffer());
    const seconds = (wav.length - 44) / 32000;
    if (form.get("model") !== "saaras:v4" || form.get("mode") !== "transcribe") return [400];
    if (form.has("keyterms") && !Array.isArray(JSON.parse(form.get("keyterms")))) return [400];
    if (wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(22) !== 1 || seconds > 30) return [400];
    console.log(`  audio ${seconds.toFixed(1)}s keyterms=${form.get("keyterms") ?? "none"}`);
    return [200, { request_id: "mock", transcript: LINES[part++ % LINES.length], language_code: "te-IN" }];
  },
  async "/v2/systemone"(req) {
    const b = await req.json();
    const q = b.questions?.urgent;
    if (b.model !== "sarvam-prism" || !only(b, ["model", "state", "questions"]) || !only(q, ["type", "instructions", "criteria"])) return [422];
    const urgent = Number(process.env.URGENT ?? 0.05);
    return [200, { model: b.model, answers: { urgent: { type: "noul", noul: urgent } }, usage: { input_tokens: 90, output_tokens: 0 } }];
  },
  async "/v2/chat/completions"(req) {
    const b = await req.json();
    if (b.model !== "sarvam-105b-conversations" || !b.response_format?.json_schema?.strict || !b.max_tokens) return [400];
    if (b.response_format.json_schema.name === "call_reply") {
      const last = b.messages.at(-1).content;
      const content = JSON.stringify({ say: "సరే అమ్మా, చెప్తాను. ఇంకేమైనా ఉందా?", end: last.includes("వీలైనప్పుడు") });
      return [200, { choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }];
    }
    const content = JSON.stringify({
      spoken: "అమ్మ చెప్పింది: గుడికి వెళ్ళి వచ్చింది, మోకాలు కొంచెం నొప్పిగా ఉంది. ఊరికి ఎప్పుడు వస్తావని అడుగుతోంది.",
      ask: ["మోకాలి నొప్పి ఎలా ఉంది?"],
      tell: ["ఊరికి ఎప్పుడు వస్తున్నావో చెప్పు"],
    });
    return [200, { choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }];
  },
  async "/text-to-speech"(req) {
    const b = await req.json();
    if (b.model !== "bulbul:v4-flash" || !b.speaker?.includes("_") || b.output_audio_codec !== "mp3" || b.text.length > 2500) return [400];
    console.log(`  speaks ${b.language_code} ${b.speaker}: ${b.text.length} characters`);
    return [200, { request_id: "mock", audios: [voice] }];
  },
};

createServer(async (req, res) => {
  if (req.method !== "POST") return res.writeHead(405).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://mock${req.url}`, { method: req.method, headers: req.headers, body: Buffer.concat(chunks) });
  let [status, body] = [404];
  if (!req.headers["api-subscription-key"]) status = 403;
  else if (routes[req.url]) [status, body] = await routes[req.url](request).catch((e) => (console.log(e.message), [422]));
  console.log(req.url, status);
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body ?? { error: { code: "mock_rejected" } }));
}).listen(8799, "127.0.0.1", () => console.log("mock Sarvam on 8799"));
