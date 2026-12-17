// Crew radio for `npm run live`: streams the microphone to the dev server, which records the
// session and turns each utterance into a note with a screenshot and game state. It also shows
// what the developer is working on.
import { CrewRadio, type Pilot } from './radio'
import { message, type Message } from './radio/display'
import { voices as bank } from './voice/bank'
import { crewVoice } from './voice/library'
import { transmit } from './voice/fx'

type Status = { working: string; ask?: string; done: { text: string; at: number }[] }
type Mic = 'off' | 'waiting' | 'blocked' | 'listening' | 'hearing' | 'sending'

const rate = 16000
const hangover = 1.4 // seconds of quiet before the lamp stops showing speech
const batch = 1 // seconds of audio per upload
const shotEvery = 3000 // ms between screenshots taken as the player starts talking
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

// 16 kHz mono 16-bit little-endian samples from blocks at the context's rate.
export function pcm16(chunks: Float32Array[], from: number): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const input = new Float32Array(total)
  let o = 0
  for (const c of chunks) input.set(c, (o += c.length) - c.length)
  const length = Math.floor((total * rate) / from)
  const out = new DataView(new ArrayBuffer(length * 2))
  for (let i = 0; i < length; i++) {
    const at = (i * from) / rate,
      j = Math.floor(at),
      f = at - j
    const v = (input[j] ?? 0) * (1 - f) + (input[j + 1] ?? input[j] ?? 0) * f
    out.setInt16(i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true)
  }
  return out.buffer
}

// One id per browser tab, kept across code swaps, so the server knows the audio continues.
function channelId() {
  const fresh = Math.random().toString(36).slice(2, 10)
  try {
    const kept = sessionStorage.getItem('gg-live-channel')
    if (kept) return kept
    sessionStorage.setItem('gg-live-channel', fresh)
  } catch {
    /* A new id each load only splits an utterance across a reload. */
  }
  return fresh
}

// Energy gate with an adaptive noise floor, so steady engine noise does not hold it open.
// Speech itself is found on the server; the gate only lights the lamp and times screenshots.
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
  private offline = '' // why audio is not reaching the server
  private failure = '' // why the mic could not open
  private opening = false
  private session = 0 // bumps on every open and close, so stale opens release only their own resources
  private ctx?: AudioContext
  private stream?: MediaStream
  private gate = new Gate()
  private readonly channel = channelId()
  // Audio waiting to upload, timed by the audio clock so stalled frames do not shift it.
  private batch: Float32Array[] = []
  private clock?: { start: number; samples: number; rate: number }
  private uploads = Promise.resolve()
  private hearing = false
  private busy = 0 // utterances the server is still transcribing
  private shotAt = 0
  private shotWanted = false
  private saying = '' // the line the radio is reading aloud, so its echo is not taken as a note
  private lapsed = 0
  private status: Status = { working: '', done: [] }
  readonly radio: CrewRadio
  private readonly cleanup: (() => void)[] = []
  // Game state sent with the audio. The game replaces it when its code is swapped.
  state: () => unknown = () => null
  get talking() {
    return this.hearing || this.speaking > 0
  }

  constructor(private readonly canvas: HTMLCanvasElement, pilot: Pilot) {
    this.radio = new CrewRadio(pilot.finishes)
    const gesture = () => this.resume()
    addEventListener('pointerdown', gesture)
    addEventListener('keydown', gesture)
    const onStatus = (s: Status) => this.update(s)
    const onHeard = (h: { stream: string; text: string; error?: string }) => {
      if (h.stream !== this.channel) return // another tab's note
      if (h.text) this.radio.remember(message('HEARD', h.text))
      this.message = h.error ?? ''
      this.render()
    }
    const onBusy = (b: { stream: string; n: number }) => {
      if (b.stream !== this.channel) return
      this.busy = b.n
      this.render()
    }
    import.meta.hot?.on('gg:status', onStatus)
    import.meta.hot?.on('gg:heard', onHeard)
    import.meta.hot?.on('gg:busy', onBusy)
    const talk = setInterval(() => this.pump(), 250)
    this.cleanup.push(() => {
      removeEventListener('pointerdown', gesture)
      removeEventListener('keydown', gesture)
      import.meta.hot?.off('gg:status', onStatus)
      import.meta.hot?.off('gg:heard', onHeard)
      import.meta.hot?.off('gg:busy', onBusy)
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
    this.rendered.clear()
    this.lines.length = 0
    this.batch.length = 0
    this.shotCanvas = undefined
    this.state = () => null
    this.output = () => undefined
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

  // The crew radio reads messages aloud. The voice can reach the mic past the page's echo
  // cancellation, so audio sent while it speaks carries the line, and the server keeps that echo
  // out of the notes.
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
    if (!this.lines.length || this.speaking || performance.now() - this.lastVoice < 1500) return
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
        if (!this.speaking) this.saying = ''
        this.radio.speaking()
      })
      this.radio.speaking(next.screen)
      this.speaking++
      this.saying = next.text
      return
    }
    if (typeof speechSynthesis === 'undefined') return
    const line = new SpeechSynthesisUtterance(next.text)
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'))
    line.voice = voices.find((v) => v.localService) ?? voices[0] ?? null
    line.rate = 1.05
    line.onend = line.onerror = () => {
      this.speaking = Math.max(0, this.speaking - 1)
      if (!this.speaking) this.saying = ''
      this.radio.speaking()
    }
    this.radio.speaking(next.screen)
    this.speaking++
    this.saying = next.text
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
    if (this.hearing) return 'hearing'
    return this.busy ? 'sending' : 'listening'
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
    else this.close(undefined, true)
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
      const moduleUrl = URL.createObjectURL(new Blob([tap], { type: 'text/javascript' }))
      try {
        await ctx.audioWorklet.addModule(moduleUrl)
      } finally {
        URL.revokeObjectURL(moduleUrl)
      }
      if (session !== this.session) throw new Error('superseded')
      const node = new AudioWorkletNode(ctx, 'gg-tap')
      const rate = ctx.sampleRate
      node.port.onmessage = (e: MessageEvent<Float32Array>) => session === this.session && this.listen(e.data, rate)
      ctx.createMediaStreamSource(stream).connect(node)
      ctx.onstatechange = () => this.render()
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (session !== this.session) return
        this.close(undefined, true)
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

  // `end` tells the server the speech is over; a code swap leaves it out, so a note continues
  // across the swap.
  private close(session = ++this.session, end = false) {
    this.session = session
    this.upload()
    if (end && this.clock) this.uploads = this.uploads.then(() => this.post(`/__live/audio/${this.channel}?end=1`))
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.stream = this.ctx = this.clock = undefined
    this.hearing = this.shotWanted = false
    this.offline = ''
    this.opening = false
    this.failure = ''
    this.render()
  }

  // A screenshot asked for while the game is frozen needs one rendered frame.
  get wantsShot() {
    return this.shotWanted
  }

  // The whole session goes to the server, which finds the speech in it. Audio heard while the
  // radio talks or the tab is hidden is marked, so the server keeps it out of the notes.
  private listen(block: Float32Array, from: number) {
    this.clock ??= { start: Date.now() - (block.length / from) * 1000, samples: 0, rate: from }
    this.batch.push(block)
    if (this.batch.reduce((n, b) => n + b.length, 0) >= from * batch) this.upload()
    const now = performance.now()
    if (!this.speaking && !document.hidden) {
      let sum = 0
      for (const v of block) sum += v * v
      const { on, start } = this.gate.voiced(Math.sqrt(sum / block.length))
      if (on) this.lastVoice = now
      if (start && Date.now() - this.shotAt > shotEvery) {
        this.shotAt = Date.now()
        this.shotWanted = true
      }
    }
    const hearing = !this.speaking && now - this.lastVoice < hangover * 1000
    if (hearing !== this.hearing) {
      this.hearing = hearing
      this.render()
    }
  }

  private upload() {
    const clock = this.clock
    if (!clock || !this.batch.length) return
    const at = Math.round(clock.start + (clock.samples / clock.rate) * 1000)
    clock.samples += this.batch.reduce((n, b) => n + b.length, 0)
    const audio = pcm16(this.batch, clock.rate)
    this.batch = []
    let state: unknown = null
    try {
      state = this.state()
    } catch {
      /* State is optional context. */
    }
    const headers: Record<string, string> = { 'x-live-state': encodeURIComponent(JSON.stringify(state)) }
    if (this.saying) headers['x-live-radio'] = encodeURIComponent(this.saying)
    const url = `/__live/audio/${this.channel}?at=${at}&hidden=${document.hidden ? 1 : 0}`
    // One upload at a time keeps the chunks in order.
    this.uploads = this.uploads.then(() => this.post(url, audio, headers))
  }

  private async post(url: string, body?: ArrayBuffer, headers?: Record<string, string>) {
    let problem = ''
    try {
      const res = await fetch(url, { method: 'POST', body, headers })
      if (res.status === 409) problem = 'Mic in use in another tab'
      else if (!res.ok) throw new Error(String(res.status))
    } catch {
      problem = 'Could not reach the dev server'
    }
    if (problem !== this.offline) {
      this.offline = problem
      this.render()
    }
  }

  // Call right after rendering, while the WebGL drawing buffer still holds the frame.
  afterRender() {
    if (this.shotWanted) {
      this.shotWanted = false
      const at = this.shotAt
      void this.grab(1280, 0.85).then(
        (jpg) => jpg && fetch('/__live/frame?at=' + at, { method: 'POST', body: jpg }).catch(() => {}),
      )
    }
    // Time-lapse: a frame every few seconds, for a video of the game improving during play.
    const now = performance.now()
    if (now - this.lapsed < lapseEvery || document.hidden) return
    this.lapsed = now
    const id = 'tl-' + new Date().toISOString().replace(/[:.]/g, '-')
    void this.grab(1600, 0.88).then(
      (jpg) => jpg && fetch('/__live/shot/' + id, { method: 'POST', body: jpg }).catch(() => {}),
    )
  }

  private shotCanvas?: HTMLCanvasElement

  private grab(width: number, quality: number) {
    if (!this.canvas.width || !this.canvas.height) return Promise.resolve(null)
    const w = Math.min(width, this.canvas.width),
      h = Math.max(1, Math.round((w * this.canvas.height) / this.canvas.width))
    const copy = (this.shotCanvas ??= document.createElement('canvas'))
    if (copy.width !== w) copy.width = w
    if (copy.height !== h) copy.height = h
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0, w, h)
    return new Promise<Blob | null>((resolve) => copy.toBlob(resolve, 'image/jpeg', quality))
  }

  private render() {
    const mic = this.mic
    const fault = this.message || (this.stream ? this.offline : '')
    this.radio.led = this.suspended || mic === 'blocked' || fault ? 0xff8c16
      : mic === 'hearing' ? 0xff2512 : mic === 'waiting' || mic === 'sending' ? 0xffca33
      : mic === 'listening' ? 0x61ff75 : 0
    const warning = fault || this.failure || (this.suspended ? 'Press any key to resume' : '')
    this.radio.warning(warning)
  }
}
