// The computer's end of CallPipe: sound and events of one phone call.
import { EventEmitter } from 'node:events'

/** One message is one line: a letter, then the content as base64. CallPipe.java says why. */
export const pack = (kind, data = Buffer.alloc(0)) => `${kind}${data.toString('base64')}\n`

/** Turns text, cut anywhere, back into whole messages. */
export function unpacker(onMessage) {
  let waiting = ''
  return (text) => {
    const lines = (waiting + text).split('\n')
    waiting = lines.pop()
    for (const line of lines) if (line.trim()) onMessage(line[0], Buffer.from(line.slice(1), 'base64'))
  }
}

/** Emits "sound" with samples between -1 and 1, "event" with a word, and "closed". */
export class PhoneCall extends EventEmitter {
  constructor(child) {
    super()
    this.child = child
    child.stdin.on('error', () => {}) // the phone may be gone already
    child.stdout.on('data', unpacker((kind, data) => {
      if (kind === 'E') return this.emit('event', data.toString('utf8'))
      const samples = new Float32Array(data.length / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2) / 0x8000
      this.emit('sound', samples)
    }))
    child.on('error', () => this.emit('closed'))
    child.on('close', () => this.emit('closed'))
  }

  #send(kind, data) { if (this.child.stdin.writable) this.child.stdin.write(pack(kind, data)) }

  /** `pcm` is 16 kHz mono, 16 bits. "played" follows once the caller has heard it all. */
  play(pcm) {
    for (let at = 0; at < pcm.length; at += 3200) this.#send('P', pcm.subarray(at, at + 3200))
    this.#send('D')
  }
  hangUp() { this.#send('H') }
}
