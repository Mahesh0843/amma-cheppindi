import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import { toWav } from "../public/js/audio.js";

const SITE = "https://app.example";
const env = { SARVAM_API_KEY: "test", SARVAM_BASE: "https://sarvam.example", ASSETS: { fetch: async () => new Response("page") } };
const post = (path, body, headers = {}) =>
  worker.fetch(new Request(SITE + path, { method: "POST", body, headers: { origin: SITE, ...headers } }), env);
const note = JSON.stringify({ transcript: "నేను బాగున్నాను", from: "Amma", relation: "Mother", language: "te-IN" });
const summary = { spoken: "Amma is well.", ask: ["Her day", " ", 7], tell: [] };
const chat = (content) => Response.json({ choices: [{ message: { content } }] });

let sarvam;
beforeEach(() => vi.stubGlobal("fetch", (sarvam = vi.fn())));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("requests that must be refused before spending credits", () => {
  it.each([
    ["another website", "/api/speak", note, { origin: "https://evil.example" }, 403],
    ["audio that is not WAV", "/api/transcribe", "hello there, not audio", {}, 400],
    ["audio that is too large", "/api/transcribe", new Uint8Array(1_000_001), {}, 413],
    ["a language with no tested voice", "/api/speak", JSON.stringify({ text: "x", language: "xx" }), {}, 400],
    ["a language named like a built-in", "/api/speak", JSON.stringify({ text: "x", language: "toString" }), {}, 400],
    ["an empty note", "/api/understand", JSON.stringify({ transcript: " ", language: "te-IN" }), {}, 400],
    ["broken JSON", "/api/understand", "{", {}, 400],
    ["an unknown address", "/api/nope", "{}", {}, 404],
  ])("%s", async (_name, path, body, headers, status) => {
    expect((await post(path, body, headers)).status).toBe(status);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it("a visitor over the limit", async () => {
    const limited = { ...env, LIMITER: { limit: async () => ({ success: false }) } };
    const res = await worker.fetch(new Request(`${SITE}/api/speak`, { method: "POST", body: note, headers: { origin: SITE } }), limited);
    expect(res.status).toBe(429);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it("everything, when the key is missing", async () => {
    const res = await worker.fetch(new Request(`${SITE}/api/speak`, { method: "POST", body: note, headers: { origin: SITE } }), { ...env, SARVAM_API_KEY: undefined });
    expect(await res.json()).toEqual({ error: "no_key" });
  });
});

it("sends audio to Saaras with the names to listen for", async () => {
  sarvam.mockResolvedValue(Response.json({ transcript: "నమస్తే", language_code: "te-IN" }));
  const res = await post("/api/transcribe", toWav(new Float32Array(1600)), { "x-keyterms": encodeURIComponent('["రవి","Guntur"]') });
  expect(await res.json()).toEqual({ transcript: "నమస్తే", language: "te-IN" });
  const [url, init] = sarvam.mock.calls[0];
  expect(url).toBe("https://sarvam.example/speech-to-text");
  expect(init.body.get("model")).toBe("saaras:v4");
  expect(JSON.parse(init.body.get("keyterms"))).toEqual(["రవి", "Guntur"]);
});

describe("understanding a note", () => {
  const answer = (prism, content) => sarvam.mockImplementation(async (url) => (url.endsWith("/systemone") ? prism() : chat(content)));

  it("combines the summary with the urgency and cleans the lists", async () => {
    answer(() => Response.json({ answers: { urgent: { noul: 0.3 } } }), JSON.stringify(summary));
    expect(await (await post("/api/understand", note)).json()).toEqual({ spoken: "Amma is well.", ask: ["Her day"], tell: [], urgency: "maybe" });
  });

  it("still gives the summary when the urgency check fails, marked unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer(() => new Response("{}", { status: 503 }), JSON.stringify(summary));
    expect((await (await post("/api/understand", note)).json()).urgency).toBe("unknown");
  });

  it.each(["not json", "null", "{}"])("reports a failure when the model returns %s", async (content) => {
    answer(() => Response.json({ answers: { urgent: { noul: 0.1 } } }), content);
    expect((await post("/api/understand", note)).status).toBe(502);
  });
});

it("never logs or returns what Sarvam said about a private note", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  sarvam.mockResolvedValue(Response.json({ error: { code: "bad", message: "secret words" } }, { status: 400 }));
  const res = await post("/api/speak", JSON.stringify({ text: "secret words", language: "te-IN" }));
  expect(res.status).toBe(502);
  expect(await res.text()).not.toContain("secret");
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
});

it("sends a share that missed the service worker back to the app", async () => {
  const res = await post("/share", "x");
  expect([res.status, res.headers.get("location")]).toEqual([303, `${SITE}/?share=retry`]);
});
