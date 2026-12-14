// Crew radio for `npm run live`: listens to the player, sends each spoken note with a
// screenshot and game state to the dev server, and shows what the developer is working on.
import { CrewRadio, type Pilot } from './radio'
import { message, type Message } from './radio/display'
import { voices as bank } from './voice/bank'
import { crewVoice } from './voice/library'
import { transmit } from './voice/fx'

type Status = { working: string; ask?: string; done: { text: string; at: number }[] }
type Mic = 'off' | 'waiting' | 'blocked' | 'listening' | 'hearing' | 'sending'

const rate = 16000
const preRoll = 0.35 // seconds kept before speech starts
const hangover = 1.4 // seconds of quiet that end a note
const longest = 30
const shortest = 0.35 // seconds of voiced audio for a note to count
const optOut = 'gg-live-mic-off'
const lapseEvery = 8000 // ms between time-lapse frames; each grab stalls the GPU briefly

// Batches 128-sample render quanta into ~20 ms blocks for the main thread.
const tap = `class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0 }
  process(inputs) {
    const c = inputs[0][0]
    if (c) for (let i = 0; i < c.length; i++) {
      this.buf[this.n++] = c[i]
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0 }
    }
    return true
  }
}
registerProcessor('gg-tap', Tap)`

export function wav(chunks: Float32Array[], from: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const input = new Float32Array(total)
  let o = 0
  for (const c of chunks) input.set(c, (o += c.length) - c.length)
  const length = Math.floor((total * rate) / from)
  const out = new DataView(new ArrayBuffer(44 + length * 2))
  const text = (at: number, s: string) => [...s].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)))
  text(0, 'RIFF')
  out.setUint32(4, 36 + length * 2, true)
  text(8, 'WAVEfmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, rate, true)
  out.setUint32(28, rate * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  text(36, 'data')
  out.setUint32(40, length * 2, true)
  for (let i = 0; i < length; i++) {
    const at = (i * from) / rate,
      j = Math.floor(at),
      f = at - j
    const v = (input[j] ?? 0) * (1 - f) + (input[j + 1] ?? input[j] ?? 0) * f
    out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true)
  }
  return new Blob([out.buffer], { type: 'audio/wav' })
}

// Energy gate with an adaptive noise floor, so steady engine noise does not hold it open.
export class Gate {
  floor = 0.004
  private loud = 0
  voiced(rms: number) {
    this.floor = rms < this.floor ? this.floor * 0.9 + rms * 0.1 : this.floor * 0.998 + rms * 0.002
    const on = rms > Math.max(0.012, this.floor * 3)
    this.loud = on ? this.loud + 1 : 0
    return { on, start: this.loud >= 3 }
  }
}

export class Live {
  private message = ''
  private failure = '' // why the mic could not open
  private opening = false
  private session = 0 // bumps on every open and close, so stale opens release only their own resources
  private ctx?: AudioContext
  private stream?: MediaStream
  private gate = new Gate()
  private recent: Float32Array[] = []
  private note?: {
    id: string
    chunks: Float32Array[]
    length: number
    voiced: number
    quiet: number
    state: unknown
    shot?: Promise<Blob | null>
  }
  private pending = new Set<string>()
  private lapsed = 0
  private status: Status = { working: '', done: [] }
  readonly radio: CrewRadio
  private readonly cleanup: (() => void)[] = []
  // Game state sent with each note. The game replaces it when its code is swapped.
  state: () => unknown = () => null

  constructor(private readonly canvas: HTMLCanvasElement, pilot: Pilot) {
    this.radio = new CrewRadio(pilot.finishes)
    const gesture = () => this.resume()
    addEventListener('pointerdown', gesture)
    addEventListener('keydown', gesture)
    const onStatus = (s: Status) => this.update(s)
    const onHeard = (h: { id: string; text: string; error?: string }) => {
      if (!this.pending.delete(h.id)) return // another tab's note
      if (h.text) this.radio.remember(message('HEARD', h.text))
      this.message = h.error ?? ''
      this.render()
    }
    import.meta.hot?.on('gg:status', onStatus)
    import.meta.hot?.on('gg:heard', onHeard)
    const talk = setInterval(() => this.pump(), 250)
    this.cleanup.push(() => {
      removeEventListener('pointerdown', gesture)
      removeEventListener('keydown', gesture)
      import.meta.hot?.off('gg:status', onStatus)
      import.meta.hot?.off('gg:heard', onHeard)
      clearInterval(talk)
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
      this.onAir?.()
      this.radio.dispose()
    })
    const initial = this.status
    void fetch('/__live/status')
      .then((r) => r.json())
      .then((s: Status) => {
        if (this.status !== initial) return // a push beat the initial fetch
        this.status = s
        if (s.working) this.radio.working(s.working, true)
        else if (s.done[0]) this.radio.remember(message('UPDATE LANDED', s.done[0].text))
        if (s.ask) this.radio.ask(s.ask)
        this.render()
      })
    if (this.wanted) void this.open()
    this.render()
  }

  dispose() {
    this.close()
    for (const f of this.cleanup) f()
  }

  private update(s: Status) {
    const latest = s.done[0]
    if (s.working !== this.status.working) this.radio.working(s.working)
    if (latest && latest.at !== this.status.done[0]?.at)
      this.say('Update landed. ' + latest.text, this.radio.receive(message('UPDATE LANDED', latest.text)))
    if (s.ask !== this.status.ask) {
      this.radio.ask(s.ask)
      if (s.ask) this.say(s.ask)
    }
    this.status = s
    this.render()
  }

  // The crew radio reads messages aloud. The mic ignores its own voice while it speaks, because
  // the voice can reach the mic past the page's echo cancellation.
  // Lines wait until the player has been quiet for a moment, so the radio never talks over them.
  // The voice is rendered on the desktop (live/tts.ts) and played over VHF through the game's mix;
  // speech synthesis says it if that fails.
  private speaking = 0
  private lines: { text: string; screen?: Message }[] = []
  private lastVoice = 0
  private rendered = new Map<string, { done: boolean; at: number; buffers?: AudioBuffer[] }>()
  private onAir?: () => void
  // Where the crew radio's voice plays, set by main.ts: the game's audio context and a bus.
  output: () => { ctx: BaseAudioContext; node: AudioNode } | undefined = () => undefined
  private say(text: string, screen?: Message) {
    this.lines.push({ text, screen })
    this.voice(text)
  }
  private voice(text: string) {
    const out = this.output()
    if (!out || this.rendered.has(text)) return
    const r: { done: boolean; at: number; buffers?: AudioBuffer[] } = { done: false, at: performance.now() }
    this.rendered.set(text, r)
    void bank.line(out.ctx, 'crew', crewVoice, text).then((b) => ((r.buffers = b), (r.done = true)))
  }
  private pump() {
    if (!this.lines.length || this.speaking || this.note || performance.now() - this.lastVoice < 1500) return
    this.voice(this.lines[0].text)
    const r = this.rendered.get(this.lines[0].text)
    if (r && !r.done && performance.now() - r.at < 45000) return // still rendering on the desktop
    const next = this.lines.shift()!
    this.rendered.delete(next.text)
    const out = this.output()
    if (r?.buffers && out) {
      const sent = transmit(out.ctx, out.node, r.buffers)
      this.onAir = sent.stop
      void sent.done.then(() => {
        this.speaking = Math.max(0, this.speaking - 1)
        this.radio.speaking()
      })
      this.radio.speaking(next.screen)
      this.speaking++
      return
    }
    if (typeof speechSynthesis === 'undefined') return
    const line = new SpeechSynthesisUtterance(next.text)
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'))
    line.voice = voices.find((v) => v.localService) ?? voices[0] ?? null
    line.rate = 1.05
    line.onend = line.onerror = () => {
      this.speaking = Math.max(0, this.speaking - 1)
      this.radio.speaking()
    }
    this.radio.speaking(next.screen)
    this.speaking++
    speechSynthesis.speak(line)
  }

  private get wanted() {
    try {
      return localStorage.getItem(optOut) !== '1'
    } catch {
      return true
    }
  }

  private get suspended() {
    return this.ctx?.state === 'suspended'
  }

  private get mic(): Mic {
    if (this.opening) return 'waiting'
    if (this.failure) return 'blocked'
    if (!this.stream) return 'off'
    if (this.note) return 'hearing'
    return this.pending.size ? 'sending' : 'listening'
  }

  // Browsers keep audio paused after a reload until a click or key press.
  private resume() {
    if (this.suspended) void this.ctx!.resume().then(() => this.render())
    return this.suspended
  }

  toggleMic() {
    if (this.resume()) return
    const on = !this.stream && !this.opening
    try {
      if (on) localStorage.removeItem(optOut)
      else localStorage.setItem(optOut, '1')
    } catch {
      /* Preference lasts for this page only. */
    }
    if (on) void this.open()
    else this.close()
  }

  private async open() {
    const session = ++this.session
    this.close(session)
    this.opening = true
    this.failure = this.message = ''
    this.render()
    let stream: MediaStream | undefined, ctx: AudioContext | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (session !== this.session) throw new Error('superseded')
      ctx = new AudioContext()
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([tap], { type: 'text/javascript' })))
      if (session !== this.session) throw new Error('superseded')
      const node = new AudioWorkletNode(ctx, 'gg-tap')
      const rate = ctx.sampleRate
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.listen(e.data, rate)
      ctx.createMediaStreamSource(stream).connect(node)
      ctx.onstatechange = () => this.render()
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (session !== this.session) return
        this.close()
        this.message = 'Microphone disconnected'
        this.render()
      })
      this.stream = stream
      this.ctx = ctx
    } catch (error) {
      stream?.getTracks().forEach((t) => t.stop())
      void ctx?.close()
      if (session !== this.session) return
      this.failure =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Mic permission denied'
          : 'No microphone available'
    }
    this.opening = false
    this.render()
  }

  private close(session = ++this.session) {
    this.session = session
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.stream = this.ctx = this.note = undefined
    this.recent = []
    this.opening = false
    this.failure = ''
    this.render()
  }

  // A note started while the game is frozen needs one rendered frame for its screenshot.
  get wantsShot() {
    return !!this.note && !this.note.shot
  }

  private listen(block: Float32Array, from: number) {
    if (document.hidden || this.speaking) {
      if (this.note) {
        this.note = undefined
        this.render()
      }
      return
    }
    let sum = 0
    for (const v of block) sum += v * v
    const { on, start } = this.gate.voiced(Math.sqrt(sum / block.length))
    if (on) this.lastVoice = performance.now()
    const seconds = block.length / from
    const note = this.note
    if (!note) {
      this.recent.push(block)
      if (this.recent.length * seconds > preRoll) this.recent.shift()
      if (!start) return
      this.note = {
        id: new Date().toISOString().replace(/[:.]/g, '-'),
        chunks: this.recent,
        length: this.recent.length * seconds,
        voiced: 3 * seconds,
        quiet: 0,
        state: this.state(), // what the player was looking at when they started talking
      }
      this.recent = []
      this.render()
      return
    }
    note.chunks.push(block)
    note.length += seconds
    note.quiet = on ? 0 : note.quiet + seconds
    if (on) note.voiced += seconds
    if (note.quiet < hangover && note.length < longest) return
    this.note = undefined
    if (note.voiced < shortest) return this.render()
    void this.send(note.id, wav(note.chunks, from), note.state, note.shot)
  }

  // The screenshot goes first, so the server has it when the transcript is logged.
  private async send(id: string, audio: Blob, state: unknown, shot?: Promise<Blob | null>) {
    this.pending.add(id)
    this.render()
    try {
      const jpg = await shot
      if (jpg) await fetch('/__live/shot/' + id, { method: 'POST', body: jpg })
      const res = await fetch('/__live/voice/' + id, {
        method: 'POST',
        body: audio,
        headers: { 'x-live-state': encodeURIComponent(JSON.stringify(state)) },
      })
      if (!res.ok) throw new Error(String(res.status))
    } catch {
      this.pending.delete(id)
      this.message = 'Could not reach the dev server'
      this.render()
    }
  }

  // Call right after rendering, while the WebGL drawing buffer still holds the frame.
  afterRender() {
    const note = this.note
    if (note && !note.shot) note.shot = this.grab(1280, 0.85)
    // Time-lapse: a frame every few seconds, for a video of the game improving during play.
    const now = performance.now()
    if (now - this.lapsed < lapseEvery || document.hidden) return
    this.lapsed = now
    const id = 'tl-' + new Date().toISOString().replace(/[:.]/g, '-')
    void this.grab(1600, 0.88).then(
      (jpg) => jpg && fetch('/__live/shot/' + id, { method: 'POST', body: jpg }).catch(() => {}),
    )
  }

  private grab(width: number, quality: number) {
    const w = Math.min(width, this.canvas.width),
      h = Math.round((w * this.canvas.height) / this.canvas.width)
    const copy = document.createElement('canvas')
    copy.width = w
    copy.height = h
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0, w, h)
    return new Promise<Blob | null>((resolve) => copy.toBlob(resolve, 'image/jpeg', quality))
  }

  private render() {
    const mic = this.mic
    this.radio.led = this.suspended || mic === 'blocked' || this.message ? 0xff8c16
      : mic === 'hearing' ? 0xff2512 : mic === 'waiting' || mic === 'sending' ? 0xffca33
      : mic === 'listening' ? 0x61ff75 : 0
    const warning = this.message || this.failure || (this.suspended ? 'Press any key to resume' : '')
    this.radio.warning(warning)
  }
}
