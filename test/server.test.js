import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Budget, cost, indiaDay } from "../src/budget.ts";
import worker from "../src/index.ts";
import { wrongScript } from "../src/languages.ts";
import { toWav } from "../public/js/audio.js";

const SITE = "https://app.example";
const memory = () => {
  const data = new Map();
  return {
    get: async (key) => data.get(key),
    put: async (key, value) => (typeof key === "object" ? Object.entries(key).forEach(([k, v]) => data.set(k, v)) : data.set(key, value)),
    deleteAll: async () => data.clear(),
  };
};
const counter = () => {
  const budget = new Budget({ storage: memory() }, {});
  return { idFromName: (name) => name, get: () => budget };
};
const env = { RUPEES_PER_DAY: "25", RUPEES_PER_VISITOR: "6", BUDGET: counter(), SARVAM_API_KEY: "test", SARVAM_BASE: "https://sarvam.example", ASSETS: { fetch: async () => new Response("page") } };
const post = (path, body, headers = {}) =>
  worker.fetch(new Request(SITE + path, { method: "POST", body, headers: { origin: SITE, ...headers } }), env);
const note = JSON.stringify({ transcript: "నేను బాగున్నాను", from: "Amma", relation: "Mother", language: "te-IN" });
const summary = { spoken: "Amma is well.", ask: ["Her day", " ", 7], tell: [] };
const chat = (content) => Response.json({ choices: [{ message: { content } }] });

let sarvam;
beforeEach(() => (env.BUDGET = counter()));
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

describe("the daily limit", () => {
  const limits = { everyone: 100, visitor: 60 };
  const fresh = () => new Budget({ storage: memory() }, {});

  it("stops one visitor, then everyone, and starts again the next day", async () => {
    const budget = fresh();
    expect(await budget.spend("d1", "a", 60, limits)).toBe(true);
    expect(await budget.spend("d1", "a", 1, limits)).toBe(false);
    expect(await budget.spend("d1", "b", 40, limits)).toBe(true);
    expect(await budget.spend("d1", "c", 1, limits)).toBe(false);
    expect(await budget.spend("d2", "a", 60, limits)).toBe(true);
  });

  it("changes day at midnight in India", () => {
    expect(indiaDay(Date.parse("2026-12-25T18:29:59Z"))).toBe("2026-12-25");
    expect(indiaDay(Date.parse("2026-12-25T18:30:00Z"))).toBe("2026-12-26");
  });

  it("prices a 30 second piece and 300 spoken characters under a rupee", () => {
    expect(cost.transcribe(960_000)).toBe(25);
    expect(cost.speak(300)).toBe(60);
  });

  it("refuses without calling Sarvam once the limit is reached", async () => {
    env.BUDGET = { idFromName: String, get: () => ({ spend: async () => false }) };
    const res = await post("/api/understand", note);
    expect([res.status, await res.json()]).toEqual([429, { error: "daily_limit" }]);
    expect(sarvam).not.toHaveBeenCalled();
  });

  it("spends nothing when the counter is broken", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    env.BUDGET = { idFromName: String, get: () => ({ spend: async () => { throw new Error("down"); } }) };
    expect((await post("/api/understand", note)).status).toBe(500);
    expect(sarvam).not.toHaveBeenCalled();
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
    expect(await (await post("/api/understand", note.replace("te-IN", "en-IN"))).json()).toEqual({ spoken: "Amma is well.", ask: ["Her day"], tell: [], urgency: "maybe" });
  });

  it("still gives the summary when the urgency check fails, marked unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer(() => new Response("{}", { status: 503 }), JSON.stringify(summary));
    expect((await (await post("/api/understand", note)).json()).urgency).toBe("unknown");
  });

  it("asks once more when the answer is in the wrong script", async () => {
    const replies = [{ ...summary, spoken: "అమ్మ బాగున్నారు." }, summary];
    sarvam.mockImplementation(async (url) => (url.endsWith("/systemone") ? Response.json({ answers: { urgent: { noul: 0.1 } } }) : chat(JSON.stringify(replies.shift()))));
    const res = await post("/api/understand", JSON.stringify({ ...JSON.parse(note), language: "en-IN" }));
    expect((await res.json()).spoken).toBe("Amma is well.");
    expect(replies).toEqual([]);
  });

  it("drops hints that are still in the wrong script", async () => {
    answer(() => Response.json({ answers: { urgent: { noul: 0.1 } } }), JSON.stringify({ ...summary, spoken: "అమ్మ బాగున్నారు.", ask: ["कुట్టుपनि?", "ఎలా ఉన్నారు?"] }));
    expect((await (await post("/api/understand", note)).json()).ask).toEqual(["ఎలా ఉన్నారు?"]);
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

it("knows when text is in the wrong script, and allows English words", () => {
  expect(wrongScript("అమ్మ party కి వెళ్ళారు, 7 గంటలకు.", "te-IN")).toBe(false);
  expect(wrongScript("नेहाకు ప్రమోషన్ వచ్చింది", "te-IN")).toBe(true);
  expect(wrongScript("అమ్మ బాగున్నారు", "hi-IN")).toBe(true);
  expect(wrongScript("अम्मा ठीक हैं।", "hi-IN")).toBe(false);
  expect(wrongScript("Amma is well.", "en-IN")).toBe(false);
  expect(wrongScript("Amma is well.", "te-IN")).toBe(true);
});
