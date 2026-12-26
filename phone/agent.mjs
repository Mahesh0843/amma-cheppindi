// The assistant answers a real phone call on a phone connected by USB.
//   npm run phone:agent            answers the next call
//   npm run phone:agent -- --join  talks in the call that is already open
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readBox } from '../public/js/api.js'
import { RATE } from '../public/js/audio.js'
import { fromLink } from '../public/js/box.js'
import { getReady, oneCall, RING_SECONDS, STOPS } from '../public/js/phone-talk.js'
import { ask, prepare, start, Stop, tidy } from './adb.mjs'
import { PhoneCall } from './pipe.mjs'

/** The app's own code calls "/api/...", as a page does. Here there is no page, so the address is added. */
function useServer(origin) {
  const plain = globalThis.fetch
  globalThis.fetch = (path, options = {}) => plain(new URL(path, origin), { ...options, headers: { ...options.headers, origin }, signal: AbortSignal.timeout(20_000) })
}

/** Bulbul's MP3 as the plain sound a phone call needs. */
function toPcm(mp3) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ar', String(RATE), '-ac', '1', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] })
    const pieces = []
    ffmpeg.stdout.on('data', (d) => pieces.push(d))
    ffmpeg.on('error', () => reject(new Stop('ffmpeg was not found. Install it, then run this again.')))
    ffmpeg.on('close', () => { const pcm = Buffer.concat(pieces); pcm.length ? resolve(pcm) : reject(new Error('The voice could not be opened.')) })
    ffmpeg.stdin.on('error', () => {})
    ffmpeg.stdin.end(mp3)
  })
}

async function voice(text, language) {
  const res = await fetch('/api/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, language }) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.audios?.length) throw new Error(`The voice could not be made (${data.error ?? res.status}).`)
  return toPcm(Buffer.from(data.audios.join(''), 'base64'))
}

async function main() {
  const join = process.argv.includes('--join')
  const lines = createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]()
  const link = process.env.CALL_LINK || await ask(lines, 'Paste the call link of the person who will be on the phone (in the app: People, Call link): ')
  let url
  try { url = new URL(link) } catch { throw new Stop('That is not a call link.') }
  const box = fromLink(url.hash)
  if (!box) throw new Stop('That call link is not complete. Copy it again from the app.')
  useServer(url.origin)

  const about = await readBox(box)
  prepare()
  process.on('SIGINT', () => { tidy(); process.exit(130) })
  try {
    const ready = await getReady(about, voice)
    const go = await ask(lines, join
      ? `\nStart a call with ${about.you} on this phone and tell them an AI will talk now.\nThen press Enter: `
      : `\nThe assistant will answer the next call to this phone as if it is ${about.you}, whoever it is.\nPress Enter when you are ready: `)
    if (go === undefined) return console.log('\nNobody pressed Enter, so no call will be answered.')
    const line = new PhoneCall(start('CallPipe', join ? 'join' : `answer ${RING_SECONDS}`))
    const call = oneCall({ line, box, ready, tell: (what, text, seconds) => show(what, text, seconds, about) })
    line.on('sound', call.sound).on('event', call.event).on('closed', call.closed)
    report(await call.finished)
  } finally { tidy() }
}

function show(what, text, seconds, about) {
  if (what === 'waiting') console.log('\nWaiting for a call. Press Ctrl+C to stop.')
  else if (what === 'ringing') console.log(`Ringing. The assistant answers in ${RING_SECONDS} seconds. Pick up yourself to keep it out.`)
  else if (what === 'live') console.log('The assistant is on the call.\n')
  else if (what === 'caller') console.log(`${about.you}: ${text}`)
  else if (what === 'assistant') console.log(`AI: ${text}${seconds ? `   (${seconds.toFixed(1)} s to answer)` : ''}`)
  else if (what === 'stop') console.log(STOPS[text] ?? text)
  else if (what === 'error') console.log(`Problem on the phone: ${text}`)
}

function report(run) {
  if (!run) return
  console.log('\nThe call has ended.')
  if (run.failed) console.log(`Something went wrong during the call: ${run.failed.message}`)
  if (run.saved) console.log('The note is waiting in your app. Open the app to see it.')
  else if (run.deaf) console.log(run.deaf)
  else console.log(run.turns.some((t) => t.who === 'caller') ? 'The note could not be sent.' : 'The caller said nothing, so there is no note.')
}

main().then(() => process.exit(), (e) => {
  console.error(`\n${e instanceof Stop || e.code ? e.message : `Something went wrong: ${e.stderr || e.message}`}`)
  process.exit(1)
})
