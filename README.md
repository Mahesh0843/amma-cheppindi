# అమ్మ చెప్పింది · Amma Cheppindi ("Mom said")

**Can't pick up when mom calls? She taps a link and talks to your AI assistant in her language. You hear the main point, and you know what to say when you call back.**

**Try it now: https://amma-cheppindi.mahesh-singuluri53.workers.dev** (play mom yourself, or open the sample family)

Built for the Sarvam Year-End Hackathon, Resolution 06: *Call Family More*.

My mom is retired. When she or my family and friends call, I'm sometimes busy or outside. This assistant listens to them, replies kindly, and tells me what they said. It never pretends to be me, and it never promises anything for me. It helps me call back.

## Talking to the assistant

1. **Add a person** and send them their own call link once, in your chat app.
2. **Say what callers should know**, such as "In a meeting until 5". It is forgotten after 12 hours.
3. **They tap the link and talk**, in Telugu, Hindi or English. The assistant says it is an AI, answers, and asks a short question when it helps you.
4. **You get a note:** the main point read aloud, a warning if it may be urgent, the whole call, and what to say when you call back.

If someone says "I fell, but don't tell him", the assistant asks them to phone you again or get help nearby, gives the emergency number 112, and tells them honestly that you will get the note.

This is a call in the browser, not on the phone network, so it needs no phone number and has no call charges. It uses internet data.

## Voice notes too

1. **Share a voice note** from your chat app, or pick an audio file.
2. **Say who it's from.** Each person has their own rule: read it right away, show the main point, or keep it for later.
3. **Hear the main point** in Telugu, Hindi or English.
4. **Call back.** Each person gets a card with what to ask about, what they asked you, and a call button.

A note that may be urgent is always read right away with a warning, whatever the rule says. If the check fails, the app says so. It never tells you a note is "not urgent".

## How Sarvam is used

| Step | Product | Job |
|---|---|---|
| Listen | **Saaras v4** | Turns calls and notes into text, helped by names and places you add for each person |
| Decide | **Sarvam Prism** | Checks everything a caller says, and every note, for signs that someone needs help today |
| Understand | **Sarvam 105B** | Talks with the caller, then writes the main point and the call-back list as structured JSON |
| Speak | **Bulbul v4 Flash** | Is the voice of the assistant, and reads notes aloud |

Saaras takes up to 30 seconds per quick request, so the app cuts longer notes at the quietest moment near the limit and joins the text again. Notes can be up to 10 minutes long.

Silent parts are never sent, because speech-to-text can invent a word for pure silence.

**How well does the urgency check work?** On 50 invented notes, all the serious ones were flagged, including people who said "don't worry" ("I fell in the bathroom, but it's fine"), and no everyday note was. The question was written using 24 of those notes, and 16 were new to it. Real families will say things these notes don't cover, so the original is always one tap away.

## Try it without a voice note

Tap **Try it with a sample family**. The people and notes are invented, and their voices are made with Bulbul. The answers were made by the same Sarvam calls the app uses, then saved, so samples work in all three languages without spending credits.

## Spending limit

Every Sarvam call is priced and counted before it is made. `RUPEES_PER_DAY` and `RUPEES_PER_VISITOR` in `wrangler.toml` set how much everyone together, and each visitor, can spend in a day. If the counter fails, nothing is spent. It stores amounts and a scrambled visitor ID that changes daily, never what notes say.

## Privacy

- People and notes are saved only in your browser.
- A call note waits on the server until your app collects it, then it is deleted. It is locked in the caller's browser first, with a key that is only in the link after the `#`. Browsers never send that part, so the server cannot open the stored note.
- Anyone who has a call link can leave a note with it. You can turn a link off at any time.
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
- [x] Talking to the assistant, tested in Chrome with the real Sarvam API and a made-up mother with an AI voice
- [ ] Test a call on a real phone with a real voice
- [ ] Answer real phone calls, with a rented number
- [x] A public link: https://amma-cheppindi.mahesh-singuluri53.workers.dev

## Limits

- The app must be open to collect a call note. There are no notifications yet.
- The assistant can misunderstand. The whole call is always there to read.
- Android and Chrome only for sharing. On other devices, use "Add a voice note".
- A shared file doesn't say who sent it, so you choose the person.
- Summaries can be wrong. The original note is always there to play.
