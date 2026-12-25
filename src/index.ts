import { type Budget, cost, indiaDay } from "./budget";
import { isSpoken } from "./languages";
import { gist, SarvamError, type SarvamEnv, speak, transcribe, urgentProbability } from "./sarvam";
import { urgencyFrom } from "./urgency";

export { Budget } from "./budget";

export interface Env extends SarvamEnv {
  ASSETS: Fetcher;
  LIMITER?: RateLimit;
  BUDGET: DurableObjectNamespace<Budget>;
  RUPEES_PER_DAY: string;
  RUPEES_PER_VISITOR: string;
}

// 30 seconds of 16 kHz mono 16-bit audio is about 960 KB.
const MAX_AUDIO_BYTES = 1_000_000;
const MAX_JSON_BYTES = 60_000;
const MAX_TRANSCRIPT = 12_000;
const MAX_SPOKEN = 1_500;

class BadRequest extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

async function readBody(request: Request, max: number): Promise<ArrayBuffer> {
  if (Number(request.headers.get("content-length") ?? 0) > max) throw new BadRequest("too_large", 413);
  const body = await request.arrayBuffer();
  if (body.byteLength > max) throw new BadRequest("too_large", 413);
  return body;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(await readBody(request, MAX_JSON_BYTES)));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof BadRequest) throw error;
  }
  throw new BadRequest("bad_json");
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

// Names go in a header, not the URL, so they stay out of request logs.
function readKeyterms(request: Request): string[] {
  try {
    const value: unknown = JSON.parse(decodeURIComponent(request.headers.get("x-keyterms") ?? "[]"));
    if (Array.isArray(value)) return value.map((v) => text(v, 50)).filter(Boolean).slice(0, 50);
  } catch {
    // Bad hints are not worth failing a voice note over.
  }
  return [];
}

/** Counts the cost before each Sarvam call. If the counter is broken, nothing is spent. */
async function charge(request: Request, env: Env, paise: number): Promise<void> {
  // An IPv6 visitor owns a whole /64, so only the first half identifies them.
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const address = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
  const day = indiaDay();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day} ${address}`));
  const visitor = [...new Uint8Array(hash, 0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const limits = { everyone: Number(env.RUPEES_PER_DAY) * 100, visitor: Number(env.RUPEES_PER_VISITOR) * 100 };
  const allowed = await env.BUDGET.get(env.BUDGET.idFromName("all")).spend(day, visitor, paise, limits);
  if (!allowed) throw new BadRequest("daily_limit", 429);
}

async function handleTranscribe(request: Request, env: Env): Promise<Response> {
  const wav = await readBody(request, MAX_AUDIO_BYTES);
  const head = new TextDecoder("latin1").decode(wav.slice(0, 12));
  if (!head.startsWith("RIFF") || !head.endsWith("WAVE")) throw new BadRequest("not_wav");
  await charge(request, env, cost.transcribe(wav.byteLength));
  return json(await transcribe(env, wav, readKeyterms(request)));
}

async function handleUnderstand(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const transcript = text(body.transcript, MAX_TRANSCRIPT);
  if (!transcript) throw new BadRequest("empty_transcript");
  if (!isSpoken(body.language)) throw new BadRequest("bad_language");
  await charge(request, env, cost.understand(transcript.length));
  const [probability, summary] = await Promise.all([
    // A failed check becomes "unknown", which the app shows as "please listen".
    urgentProbability(env, transcript).catch(() => null),
    gist(env, {
      transcript,
      from: text(body.from, 60) || "Someone",
      relation: text(body.relation, 40),
      language: body.language,
    }),
  ]);
  return json({ ...summary, urgency: urgencyFrom(probability) });
}

async function handleSpeak(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const words = text(body.text, MAX_SPOKEN);
  if (!words) throw new BadRequest("empty_text");
  if (!isSpoken(body.language)) throw new BadRequest("bad_language");
  await charge(request, env, cost.speak(words.length));
  const res = await speak(env, words, body.language);
  return new Response(res.body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const ROUTES: Record<string, (request: Request, env: Env) => Promise<Response>> = {
  "/api/transcribe": handleTranscribe,
  "/api/understand": handleUnderstand,
  "/api/speak": handleSpeak,
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // The service worker normally catches shares. One arrives here only if the
    // app was not ready yet, so ask the user to share it again.
    if (url.pathname === "/share") return Response.redirect(`${url.origin}/?share=retry`, 303);

    const route = ROUTES[url.pathname];
    if (!route) return url.pathname.startsWith("/api/") ? json({ error: "not_found" }, 404) : env.ASSETS.fetch(request);
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (request.headers.get("origin") !== url.origin) return json({ error: "wrong_origin" }, 403);
    if (!env.SARVAM_API_KEY) return json({ error: "no_key" }, 503);

    const visitor = request.headers.get("cf-connecting-ip") ?? "local";
    if (env.LIMITER && !(await env.LIMITER.limit({ key: visitor })).success) return json({ error: "slow_down" }, 429);

    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof BadRequest) return json({ error: error.message }, error.status);
      if (error instanceof SarvamError) {
        if (error.status === 429) return json({ error: "slow_down" }, 429);
        if (error.status === 402) return json({ error: "no_credits" }, 503);
        if (error.status === 401 || error.status === 403) return json({ error: "bad_key" }, 503);
        return json({ error: "sarvam_failed", step: error.step }, 502);
      }
      console.error("unexpected", error instanceof Error ? error.name : "error");
      return json({ error: "server_error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
