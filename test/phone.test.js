import { describe, expect, it, vi } from 'vitest'
import { soloVerdict, verdict } from '../phone/test.mjs'
import { pack, unpacker } from '../phone/pipe.mjs'
import { DEAF, Ear, oneCall, talk } from '../public/js/phone-talk.js'

const done = ['PART low', 'HEAR 1 voice | x', 'PART high', 'FINISHED']
const deaf = ['PART low', 'HEAR 1 silence | x', 'HEAR 2 refused | x', 'FINISHED']

describe('phone test result', () => {
  it('says yes when low beeps and the caller were both heard', () => {
    expect(verdict({ low: '2 3', voice: 'yes', high: '1 2 3' }, done)).toMatch(/^YES.*way 2, 3/)
    expect(verdict({ low: '1', voice: 'no', high: 'none' }, done)).toMatch(/^YES/)
  })
  it('says half when only one direction works', () => {
    expect(verdict({ low: '1', voice: 'no', high: '1' }, deaf)).toMatch(/^HALF. It can speak/)
    expect(verdict({ low: 'none', voice: 'no', high: 'none' }, done)).toMatch(/^HALF. It can hear/)
  })
  it('does not trust beeps heard only with the microphone on', () => {
    expect(verdict({ low: 'none', voice: 'no', high: '1 2' }, done)).toMatch(/^NOT CLEAR/)
  })
  it('says no when nothing worked', () => {
    expect(verdict({ low: 'none', voice: 'no', high: '' }, deaf)).toMatch(/^NO\./)
  })
  it('never says no when the test was cut off', () => {
    expect(verdict({ low: 'none', voice: 'no', high: 'none' }, ['PART low'])).toMatch(/^NOT KNOWN/)
    expect(verdict({ low: '1', voice: 'no', high: 'none' }, ['PART low'])).toMatch(/^HALF SO FAR/)
  })
})

describe('phone test result without a second phone', () => {
  it('says very likely, never a plain yes', () => {
    expect(soloVerdict(['HEAR 1 voice | x', 'SENT 1 unseen | x', 'SENT 2 seen | x', 'FINISHED'])).toMatch(/^VERY LIKELY YES.*Way 2/)
  })
  it('does not call unseen beeps a failure', () => {
    expect(soloVerdict(['HEAR 2 voice | x', 'SENT 1 unseen | x', 'FINISHED'])).toMatch(/^HALF. It can hear.*second phone/)
  })
  it('tells apart no voice, nothing at all and a cut call', () => {
    expect(soloVerdict(['HEAR 1 silence | x', 'SENT 1 seen | x', 'FINISHED'])).toMatch(/^HALF. Its beeps/)
    expect(soloVerdict(['HEAR 1 silence | x', 'SENT 1 refused | x', 'FINISHED'])).toMatch(/^NOT THIS WAY/)
    expect(soloVerdict(['HEAR 1 voice | x', 'STOP ended'])).toMatch(/^NOT KNOWN YET/)
  })
})

describe('messages between phone and computer', () => {
  it('survive being cut anywhere', () => {
    const all = [pack('E', Buffer.from('live')), pack('D'), pack('A', Buffer.from([10, 13, 26, 255]))].join('').replaceAll('\n', '\r\n')
    for (const size of [1, 3, 7, 100]) {
      const got = []
      const take = unpacker((kind, data) => got.push([kind, ...data]))
      for (let at = 0; at < all.length; at += size) take(all.slice(at, at + size))
      expect(got).toEqual([['E', ...Buffer.from('live')], ['D'], ['A', 10, 13, 26, 255]])
    }
  })
})

const RATE = 16000
const tone = (seconds) => Float32Array.from({ length: seconds * RATE }, (_, i) => Math.sin(i / 8) * 0.3)
const quiet = (seconds) => new Float32Array(seconds * RATE)
const feed = (ear, samples) => { for (let at = 0; at < samples.length; at += 317) ear.hear(samples.subarray(at, at + 317)) }

describe('listening on the call', () => {
  it('gives the whole sentence, whatever sizes the phone sends', async () => {
    const ear = new Ear(RATE)
    const heard = ear.listen()
    feed(ear, quiet(1)); feed(ear, tone(2)); feed(ear, quiet(2))
    expect((await heard).speech.length / RATE).toBeGreaterThan(2)
  })
  it('keeps the last words when the caller hangs up', async () => {
    const ear = new Ear(RATE)
    const heard = ear.listen()
    feed(ear, quiet(1)); feed(ear, tone(1))
    ear.close()
    expect((await heard).speech.length / RATE).toBeGreaterThan(0.9)
  })
  it('does not listen to itself or keep sound from before its turn', async () => {
    const ear = new Ear(RATE)
    feed(ear, tone(3))
    const heard = ear.listen()
    feed(ear, quiet(13))
    expect(await heard).toEqual({ silence: true })
  })
})

describe('the conversation', () => {
  const words = { greeting: () => 'hello', unheard: 'again?', goodbye: () => 'bye' }
  const about = { me: 'Ravi', you: 'Amma' }
  const setUp = (heard, more = {}) => {
    const run = { turns: [], over: false, saved: false }
    const said = [], saves = []
    const tools = {
      say: async (t) => void said.push(t),
      listen: async () => { const next = heard.shift(); if (next === 'hangs up') { run.over = true; return { speech: null } } return next ? { speech: tone(1) } : { silence: true } },
      transcribe: async () => 'words',
      answer: async (turns) => ({ say: 'ok', end: turns.length > 3 }),
      save: async (turns, done) => void saves.push([turns.length, done]),
      sorry: async () => void said.push('sorry'),
      ...more,
    }
    return { run, said, saves, go: () => talk(run, words, about, tools) }
  }
  it('answers, saves after each thing said, and ends after goodbye', async () => {
    const t = setUp([1, 1])
    await t.go()
    expect(t.said).toEqual(['hello', 'ok', 'ok'])
    expect(t.saves).toEqual([[2, false], [4, false], [5, true]])
  })
  it('asks once more, then says it could not hear, and leaves no empty note', async () => {
    const t = setUp([0, 0])
    await t.go()
    expect(t.said).toEqual(['hello', 'again?', 'sorry'])
    expect(t.saves).toEqual([])
  })
  it('promises to pass it on only when something was heard', async () => {
    const t = setUp([1, 0, 0])
    await t.go()
    expect(t.said).toEqual(['hello', 'ok', 'again?', 'bye'])
    expect(t.saves.at(-1)[1]).toBe(true)
  })
  it('keeps the note when the caller hangs up', async () => {
    const t = setUp([1, 'hangs up'])
    await t.go()
    expect(t.saves.at(-1)).toEqual([3, true])
    expect(t.run.saved).toBe(true)
  })
  it('says sorry and still keeps the note if the internet fails', async () => {
    const t = setUp([1, 1], { answer: async () => { throw new Error('offline') } })
    await t.go()
    expect(t.said).toEqual(['hello', 'sorry'])
    expect(t.saves.at(-1)).toEqual([2, true])
    expect(t.run.failed.message).toBe('offline')
  })
})

describe('sound between the page and the phone app', () => {
  it('comes back the same', async () => {
    vi.stubGlobal('window', {})
    const { fromBase64, toBase64 } = await import('../public/js/phone-app.js')
    const samples = Float32Array.from({ length: 50_000 }, (_, i) => Math.sin(i / 9))
    const back = fromBase64(toBase64(samples))
    expect(back.length).toBe(samples.length)
    expect(Math.max(...back.map((s, i) => Math.abs(s - samples[i])))).toBeLessThan(0.0002)
    vi.unstubAllGlobals()
  })
})

describe('a phone that gives no sound from the caller', () => {
  it('explains why there is no note', async () => {
    const told = []
    const line = { play: () => setTimeout(() => call.event('played')), hangUp: () => { call.event('deaf recording'); call.event('ended') } }
    const ready = { about: { me: 'Ravi', you: 'Amma' }, words: { greeting: () => 'hello', unheard: 'again?', goodbye: () => 'bye' }, voice: async () => 'x', greeting: 'hello', hello: 'x', sorry: 'x', sorryText: 'sorry' }
    const call = oneCall({ line, box: {}, ready, tell: (what, text) => told.push([what, text]) })
    call.event('live')
    for (let i = 0; i < 2; i++) { await new Promise((r) => setTimeout(r, 20)); call.sound(quiet(13)) }
    const run = await call.finished
    expect(run.deaf).toBe(DEAF.recording)
    expect(told.filter(([w]) => w === 'assistant').map(([, t]) => t)).toEqual(['hello', 'again?', 'sorry'])
  })
})
