// Runs CallTest on a phone connected by USB. Nothing is installed: the test is copied over, run, and deleted.
//   npm run phone:test    with a second phone
//   npm run phone:solo    with only this phone, during a call to an automated number
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const windows = process.platform === 'win32'
const ON_PHONE = '/data/local/tmp/call-test.jar'

class Stop extends Error {}

const sdk = [process.env.ANDROID_HOME, join(homedir(), 'android-sdk'), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk')]
  .find((p) => p && existsSync(join(p, 'platform-tools')))
const adbPath = process.env.ADB || (sdk && join(sdk, 'platform-tools', windows ? 'adb.exe' : 'adb'))
// A stand-in phone for checking this script: ADB can point at a .mjs file.
const adbArgs = (args) => adbPath.endsWith('.mjs') ? [process.execPath, [adbPath, ...args]] : [adbPath, args]
const adb = (...args) => { const [file, rest] = adbArgs(args); return execFileSync(file, rest, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }

function latest(folder) {
  const all = readdirSync(join(sdk, folder)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (!all.length) throw new Stop(`Android ${folder} are missing in ${sdk}.`)
  return join(sdk, folder, all.at(-1))
}

export function build(out) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(join(out, 'classes'), { recursive: true })
  const android = join(latest('platforms'), 'android.jar')
  execFileSync('javac', ['-nowarn', '-Xlint:-options', '-XDsuppressNotes', '-source', '11', '-target', '11', '-encoding', 'UTF-8', '-classpath', android, '-d', join(out, 'classes'), join(here, 'CallTest.java')], { stdio: 'inherit' })
  const classes = readdirSync(join(out, 'classes')).map((f) => join(out, 'classes', f))
  const jar = join(out, 'call-test.jar')
  execFileSync('java', ['-cp', join(latest('build-tools'), 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--min-api', '31', '--lib', android, '--output', jar, ...classes], { stdio: 'inherit' })
  return jar
}

function findPhone() {
  const phones = adb('devices').split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[1])
  if (!phones.length) throw new Stop('No phone found. Connect it with a USB cable that carries data, and switch on USB debugging in Developer options.')
  if (phones.length > 1) throw new Stop('More than one phone is connected. Leave only the one you want to test.')
  if (phones[0][1] === 'unauthorized') throw new Stop('Your phone is asking "Allow USB debugging?". Tap Allow, then run this again.')
  if (phones[0][1] !== 'device') throw new Stop(`The phone is connected but not ready (${phones[0][1]}). Unplug it, plug it in again, and run this again.`)
}

const LINES = {
  WAITING: '\nNow call this phone from another phone. (Waiting 3 minutes.)\nIt will answer the first call that comes, 4 seconds after it rings.',
  RINGING: 'Ringing... if this is someone else, pick up now and the test stops.',
  'ANSWER itself': 'The phone answered by itself.',
  'ANSWER byhand': 'The phone would not answer by itself. Please answer the call on it now.',
  'PART low': '\nPart 1 of 3: LOW beeps. On the calling phone, listen for 1 beep, then 2, then 3.',
  'PART voice': '\nPart 2 of 3: keep counting out loud on the calling phone. You should hear yourself a second later.',
  'PART high': '\nPart 3 of 3: HIGH beeps. Again 1, then 2, then 3.',
  'PART listen': '\nPart 1 of 2: listening to the recorded voice...',
  'PART send': '\nPart 2 of 2: sending beeps into the call...',
  FINISHED: '\nTest finished.',
  'NOTE please hang up yourself': 'Please hang up the call yourself.',
}
const STOPS = {
  busy: 'The phone is already in a call. Finish it and run this again.',
  nocall: 'No call came in 3 minutes. Nothing was answered.',
  gaveup: 'The caller hung up before the test could answer. Let it ring longer next time.',
  pickedup: 'You picked up the call, so the test left it alone.',
  noanswer: 'The call was not answered.',
  toolong: 'The test took too long, so it hung up.',
  notincall: 'The phone is not in a call. Call the automated number first, then run this again.',
  ended: 'The call ended before the test was done. Please try once more.',
  old: 'This phone needs Android 12 or newer for this.',
}

function onPhone(mode) {
  return new Promise((resolve, reject) => {
    const [file, args] = adbArgs(['shell', `CLASSPATH=${ON_PHONE} app_process /system/bin CallTest ${mode}`])
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    const found = []
    createInterface({ input: child.stdout }).on('line', (line) => {
      found.push(line)
      const stop = line.match(/^STOP (\w+)(?: \| (.*))?/)
      console.log(stop ? STOPS[stop[1]] ?? `The test stopped: ${stop[2] ?? stop[1]}` : LINES[line] ?? `   ${line}`)
    })
    child.on('error', reject)
    child.on('close', () => resolve(found))
  })
}

/** Asks one question. Gives undefined if nobody is there to answer. */
async function ask(lines, question) {
  process.stdout.write(question)
  const { value, done } = await lines.next()
  return done ? undefined : value.trim()
}

/** What the caller really heard decides; the phone's own report only explains it. */
export function verdict({ low, voice, high }, found) {
  const numbers = (s) => [...new Set(s.match(/[123]/g) ?? [])].sort()
  const muted = numbers(low), open = numbers(high)
  const heardCaller = found.some((l) => /^HEAR \d voice/.test(l))
  const repeated = /^y/i.test(voice)
  const finished = found.includes('FINISHED')
  if (muted.length && (repeated || heardCaller)) return `YES. The AI can hear and speak on real calls on this phone. (Speaking: way ${muted.join(', ')})`
  if (muted.length) return finished ? 'HALF. It can speak to the caller, but it could not hear them.' : 'HALF SO FAR. It can speak to the caller, but the test ended early. Please run it once more.'
  if (repeated) return 'PROBABLY. The caller heard their own voice, but no low beeps. Please run it once more.'
  if (open.length) return 'NOT CLEAR. The beeps were heard only with the microphone on, so they may have come out of the speaker and back in.'
  if (!finished) return 'NOT KNOWN YET. The test ended early. Please run it once more.'
  return heardCaller ? 'HALF. It can hear the caller, but it cannot speak to them on this phone.' : 'NO. This phone does not allow it this way.'
}

/** Without a second phone nobody confirms the beeps, so this never says a plain yes. */
export function soloVerdict(found) {
  const heard = found.some((l) => /^HEAR \d voice/.test(l))
  const sent = found.filter((l) => /^SENT \d seen/.test(l)).map((l) => l[5])
  if (heard && sent.length) return `VERY LIKELY YES. It heard the call, and its beeps were in what your phone sent out. (Way ${sent.join(', ')}) A call from a second phone will confirm it.`
  if (sent.length) return 'HALF. Its beeps were in what your phone sent out, but it heard no voice. Was the recorded voice talking?'
  if (!found.includes('FINISHED')) return 'NOT KNOWN YET. The test ended early. Please run it once more.'
  return heard ? 'HALF. It can hear the call. Its beeps were not seen going out, so only a second phone can tell whether it can speak.' : 'NOT THIS WAY. It heard no voice and its beeps were not seen. Try once more while the recorded voice is talking.'
}

async function main() {
  if (!adbPath || !existsSync(adbPath)) throw new Stop('Android platform-tools were not found. Set ANDROID_HOME to your Android SDK folder.')
  findPhone()
  console.log('Phone found. Preparing the test...')
  const out = join(tmpdir(), 'call-test-build')
  const keyboard = createInterface({ input: process.stdin, terminal: false })
  const lines = keyboard[Symbol.asyncIterator]()
  process.on('SIGINT', () => { tidy(); process.exit(130) })
  adb('push', build(out), ON_PHONE)
  rmSync(out, { recursive: true, force: true })
  try {
    const check = await onPhone('check')
    if (check.some((l) => l.startsWith('STOP'))) return
    if (process.argv.includes('--solo')) {
      const ready = await ask(lines, '\nOn this phone, call an automated number, such as your network\'s customer care.\nWhen you hear the recorded voice, press Enter: ')
      if (ready === undefined) return console.log('\nNobody pressed Enter, so nothing was tested.')
      const found = await onPhone('solo')
      if (found.some((l) => l.startsWith('PART'))) console.log(`\nRESULT: ${soloVerdict(found)}\nYou can hang up now.`)
      return
    }
    // Nothing answers calls until a person says so.
    const ready = await ask(lines, '\nThe test will answer the next call to this phone, whoever it is.\nPress Enter when you are ready to call it from another phone: ')
    if (ready === undefined) return console.log('\nNobody pressed Enter, so no call will be answered.')
    const found = await onPhone('call')
    if (!found.some((l) => l.startsWith('PART'))) return
    const low = await ask(lines, '\nOn the calling phone, which LOW beeps did you hear? Type the numbers, like 1 3, or none: ') ?? ''
    const voice = await ask(lines, 'Did you hear your own voice come back? yes or no: ') ?? ''
    const high = await ask(lines, 'Which HIGH beeps did you hear? Type the numbers, or none: ') ?? ''
    console.log(`\nRESULT: ${verdict({ low, voice, high }, found)}`)
  } finally {
    keyboard.close()
    tidy()
  }
}

/** The cable may have been pulled out, so this is allowed to fail. */
function tidy() {
  try { adb('shell', `CLASSPATH=${ON_PHONE} app_process /system/bin CallTest tidy`) }
  catch { console.log('Could not tidy up. If your microphone is silent in calls, restart the phone.') }
  try { adb('shell', 'rm', '-f', ON_PHONE) } catch {}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Stop ? e.message : `Something went wrong: ${e.stderr || e.message}`)
    process.exitCode = 1
  })
}
