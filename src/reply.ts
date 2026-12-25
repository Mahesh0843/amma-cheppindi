import { SPOKEN, type SpokenLanguage, wrongScript } from "./languages";
import { chat, type SarvamEnv, SarvamError, urgentProbability } from "./sarvam";
import { urgencyFrom } from "./urgency";

export interface Turn {
  who: "caller" | "assistant";
  text: string;
}

export interface Call {
  owner: string;
  caller: string;
  relation: string;
  /** What the owner wants callers to know, such as "in a meeting until 5". */
  status: string;
  language: SpokenLanguage;
  turns: Turn[];
  /** The time in India, so an old "until 5" is not repeated at 6. */
  now: string;
}

export interface Reply {
  say: string;
  end: boolean;
  /** True if something the caller said may be urgent. */
  worry: boolean;
}

/** After this many things said by the caller, the assistant says goodbye. */
export const MAX_CALLER_TURNS = 8;

const SCHEMA = {
  type: "object",
  properties: { say: { type: "string" }, end: { type: "boolean" } },
  required: ["say", "end"],
  additionalProperties: false,
};

/** Sarvam 105B: what the assistant says next to the person who called. */
export async function reply(env: SarvamEnv, call: Call): Promise<Reply> {
  // People play down bad news, so Prism checks their words before the assistant answers.
  // If the check fails, the assistant still has its own instructions about danger.
  const said = call.turns.filter((t) => t.who === "caller").map((t) => t.text);
  const latest = urgencyFrom(await urgentProbability(env, said.at(-1) ?? "").catch(() => null)) === "urgent";
  const first = await writeReply(env, call, latest);
  const answer = wrongScript(first.say, call.language) ? await writeReply(env, call, latest) : first;
  if (wrongScript(answer.say, call.language)) throw new SarvamError(502, "reply");
  return { say: answer.say, end: answer.end || said.length >= MAX_CALLER_TURNS, worry: latest };
}

async function writeReply(env: SarvamEnv, call: Call, worry: boolean): Promise<{ say: string; end: boolean }> {
  const { name, script } = SPOKEN[call.language];
  const { owner, caller } = call;
  const heard = call.turns.filter((t) => t.who === "caller").length;
  const content = await chat(env, "reply", {
    temperature: 0.3,
    max_tokens: 400,
    response_format: { type: "json_schema", json_schema: { name: "call_reply", strict: true, schema: SCHEMA } },
    messages: [
      {
        role: "system",
        content: [
          `You are the AI assistant of ${owner}. ${caller}${call.relation ? ` (${owner}'s ${call.relation})` : ""} called, but ${owner} cannot talk now. You are talking with ${caller} on the call. After the call, ${owner} gets a note of what ${caller} said.`,
          call.status ? `What ${owner} wants callers to know: "${call.status}". It is now ${call.now}. If that makes it out of date, say only that ${owner} cannot talk now.` : `You do not know why ${owner} is busy or when ${owner} will be free.`,
          "",
          `say: your next words, in simple, warm, respectful everyday spoken ${name}, in ${script}. Common English words are fine.`,
          "- 1 or 2 short sentences, 25 words at most. They are read aloud, so no lists, symbols or emoji.",
          `- First respond to what ${caller} just said, kindly and in your own words. Then ask one short question about a detail ${caller} just mentioned, only if the answer would help ${owner}. If there is no such detail, ask if there is anything else to pass on. Never ask how ${caller}'s health is unless ${caller} brought it up. Never ask ${caller} about ${owner}, and do not ask whether it is urgent.`,
          `- Call ${caller} "${caller}". Speak of ${owner} in polite forms, without guessing whether ${owner} is a man or a woman. Your own voice is a woman's, so use feminine forms for yourself where the language has them.`,
          call.status ? `- In your first reply, also tell ${caller} this in your own words.` : `- Do not mention that you have no information unless ${caller} asks.`,
          `- If ${caller} asks something only ${owner} can answer, say you will pass the question to ${owner}. Never answer, agree or promise for ${owner}, and never say when ${owner} will call unless it is given above.`,
          `- You are an AI, not ${owner} and not a person. Say so if asked. Never say you ate, slept, feel or remember things.`,
          `- If anyone may be ill, hurt or in danger: say you are marking the note urgent, ask ${caller} to phone ${owner} again right now or get someone nearby, and to call 112 if it is serious. Give no medical advice.`,
          `- If ${caller} asks you to hide something from ${owner}, say kindly and honestly that ${owner} will get everything said on this call.`,
          "- Never ask for or repeat an OTP, PIN, password or card number.",
          `- Never say ${owner} has already heard or read the message.`,
          "",
          `end: true only when ${caller} says goodbye or says there is nothing more. Then say a short goodbye and that you will pass on the message. Otherwise false.`,
          worry ? `IMPORTANT: what ${caller} just said may be serious, even if ${caller} plays it down. Say only these things, in at most 3 short sentences: you are sorry to hear it and are marking the note urgent; ${caller} should phone ${owner} again now or call someone nearby; if it is serious, call 112. Ask no question.` : "",
          heard >= MAX_CALLER_TURNS ? "This is your last reply. Ask nothing. Say you will pass on the message, say goodbye, and set end to true." : "",
        ].join("\n"),
      },
      ...call.turns.map((t) => ({ role: t.who === "caller" ? "user" : "assistant", content: t.who === "caller" ? t.text : JSON.stringify({ say: t.text, end: false }) })),
    ],
  });
  let parsed: { say?: unknown; end?: unknown } | null;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new SarvamError(502, "reply");
  }
  const say = typeof parsed?.say === "string" ? parsed.say.trim().slice(0, 500) : "";
  if (!say) throw new SarvamError(502, "reply");
  return { say, end: parsed?.end === true };
}
