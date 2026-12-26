// Building the phone programs and talking to a phone connected by USB.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The app in android/ uses the same code.
const code = fileURLToPath(new URL('../android/app/src/main/java/app/cheppindi/line/', import.meta.url))
const ON_PHONE = '/data/local/tmp/call-test.jar'

/** A problem the person can fix, with a message that says how. */
export class Stop extends Error {}

const sdk = [process.env.ANDROID_HOME, join(homedir(), 'android-sdk'), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk')]
  .find((p) => p && existsSync(join(p, 'platform-tools')))
const adbPath = process.env.ADB || (sdk && join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'))
// A stand-in phone for checking these scripts: ADB can point at a .mjs file.
const command = (args) => adbPath.endsWith('.mjs') ? [process.execPath, [adbPath, ...args]] : [adbPath, args]
const adb = (...args) => { const [file, rest] = command(args); return execFileSync(file, rest, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
const program = (name, args) => `CLASSPATH=${ON_PHONE} app_process /system/bin app.cheppindi.line.${name} ${args}`

function latest(folder) {
  const all = readdirSync(join(sdk, folder)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (!all.length) throw new Stop(`Android ${folder} are missing in ${sdk}.`)
  return join(sdk, folder, all.at(-1))
}

export function build(out) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(join(out, 'classes'), { recursive: true })
  const android = join(latest('platforms'), 'android.jar')
  const sources = readdirSync(code).map((f) => join(code, f))
  execFileSync('javac', ['-nowarn', '-Xlint:-options', '-XDsuppressNotes', '-source', '11', '-target', '11', '-encoding', 'UTF-8', '-classpath', android, '-d', join(out, 'classes'), ...sources], { stdio: 'inherit' })
  const made = join(out, 'classes', 'app', 'cheppindi', 'line')
  const classes = readdirSync(made).map((f) => join(made, f))
  const jar = join(out, 'call-test.jar')
  execFileSync('java', ['-cp', join(latest('build-tools'), 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--min-api', '31', '--lib', android, '--output', jar, ...classes], { stdio: 'inherit' })
  return jar
}

/** Checks the phone and copies the programs to it. Call `tidy` when finished. */
export function prepare() {
  if (!adbPath || !existsSync(adbPath)) throw new Stop('Android platform-tools were not found. Set ANDROID_HOME to your Android SDK folder.')
  const phones = adb('devices').split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[1])
  if (!phones.length) throw new Stop('No phone found. Connect it with a USB cable that carries data, and switch on USB debugging in Developer options.')
  if (phones.length > 1) throw new Stop('More than one phone is connected. Leave only the one you want to use.')
  if (phones[0][1] === 'unauthorized') throw new Stop('Your phone is asking "Allow USB debugging?". Tap Allow, then run this again.')
  if (phones[0][1] !== 'device') throw new Stop(`The phone is connected but not ready (${phones[0][1]}). Unplug it, plug it in again, and run this again.`)
  console.log('Phone found. Getting ready...')
  const out = join(tmpdir(), `call-build-${process.pid}`)
  try { adb('push', build(out), ON_PHONE) } finally { rmSync(out, { recursive: true, force: true }) }
}

/** The phone program's input stays open while it runs. When it closes, the program stops by itself. */
export function start(name, args) {
  const [file, rest] = command(['shell', '-T', program(name, args)])
  return spawn(file, rest, { stdio: ['pipe', 'pipe', 'inherit'] })
}

/** The cable may have been pulled out, so this is allowed to fail. */
export function tidy() {
  try { adb('shell', program('CallTest', 'tidy')) }
  catch { console.log('Could not tidy up. If your microphone is silent in calls, restart the phone.') }
  try { adb('shell', 'rm', '-f', ON_PHONE) } catch {}
}

/** Asks one question. Gives undefined if nobody is there to answer. */
export async function ask(lines, question) {
  process.stdout.write(question)
  const { value, done } = await lines.next()
  return done ? undefined : value.trim()
}
