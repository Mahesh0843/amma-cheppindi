# అమ్మ చెప్పింది · Amma Cheppindi ("Mom said")

**Too busy to play a voice note? Share it here. You hear the main point, and you know what to talk about when you call back.**

**Try it now: https://amma-cheppindi.mahesh-singuluri53.workers.dev** (no voice note needed, there is a sample family)

Built for the Sarvam Year-End Hackathon, Resolution 06: *Call Family More*.

My mom retired, and she sends voice notes. So do my family and friends. When I'm busy or outside, I can't play them. This app doesn't answer for me. It helps me call.

## What it does

1. **Share a voice note** from your chat app, or pick an audio file.
2. **Say who it's from.** Each person has their own rule: read it right away, show the main point, or keep it for later.
3. **Hear the main point** in Telugu, Hindi or English.
4. **Call back.** Each person gets a card with what to ask about, what they asked you, and a call button.

A note that may be urgent is always read right away with a warning, whatever the rule says. If the check fails, the app says so. It never tells you a note is "not urgent".

## How Sarvam is used

| Step | Product | Job |
|---|---|---|
| Listen | **Saaras v4** | Turns the note into text, helped by names and places you add for each person |
| Decide | **Sarvam Prism** | Gives the chance that the note needs attention now |
| Understand | **Sarvam 105B** | Writes the main point and the call-back list as structured JSON |
| Speak | **Bulbul v4 Flash** | Reads it aloud |

Saaras takes up to 30 seconds per quick request, so the app cuts longer notes at the quietest moment near the limit and joins the text again. Notes can be up to 10 minutes long.

Silent parts are never sent, because speech-to-text can invent a word for pure silence.

**How well does the urgency check work?** On 50 invented notes, all the serious ones were flagged, including people who said "don't worry" ("I fell in the bathroom, but it's fine"), and no everyday note was. The question was written using 24 of those notes, and 16 were new to it. Real families will say things these notes don't cover, so the original is always one tap away.

## Try it without a voice note

Tap **Try it with a sample family**. The people and notes are invented, and their voices are made with Bulbul. The answers were made by the same Sarvam calls the app uses, then saved, so samples work in all three languages without spending credits.

## Spending limit

Every Sarvam call is priced and counted before it is made. `RUPEES_PER_DAY` and `RUPEES_PER_VISITOR` in `wrangler.toml` set how much everyone together, and each visitor, can spend in a day. If the counter fails, nothing is spent. It stores amounts and a scrambled visitor ID that changes daily, never what notes say.

## Privacy

- People and notes are saved only in your browser. The server never stores them.
- The sound and words are sent to Sarvam AI to be understood. Please tell your family.
- The server does not log what notes say.

## Run it

You need Node.js 22 or newer and a [Sarvam API key](https://indus.sarvam.ai/key-management).

```sh
npm install
cp .env.example .env   # then put your key in .env
npm run hello              # one real call, to check the key
npm run dev
```

Open the address it prints. `.env` is ignored by git, so your key stays on your computer.

**Without a key,** you can try the app with invented answers. Run each line in its own terminal:

```sh
node scripts/mock-sarvam.mjs some-speech.mp3
npx wrangler dev --var SARVAM_BASE:http://127.0.0.1:8799 --var SARVAM_API_KEY:mock
```

Run the checks with `npm test` and `npm run typecheck`.

## Status

- [x] The whole flow, tested in Chrome
- [x] Tested with the real Sarvam API, using invented notes in Telugu, Hindi and English
- [ ] Test sharing from WhatsApp on an Android phone
- [x] A daily spending limit
- [x] A sample family that anyone can try
- [x] A public link: https://amma-cheppindi.mahesh-singuluri53.workers.dev

## Limits

- Android and Chrome only for sharing. On other devices, use "Add a voice note".
- A shared file doesn't say who sent it, so you choose the person.
- Summaries can be wrong. The original note is always there to play.
