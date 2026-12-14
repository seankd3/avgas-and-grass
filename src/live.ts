// Crew radio for `npm run live`: listens to the player, sends each spoken note with a
// screenshot and game state to the dev server, and shows what the developer is working on.
import './live.css'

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

const ago = (at: number) => {
  const s = (Date.now() - at) / 1000
  return s < 45 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'
}
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';')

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
  private heard = { text: '', at: 0 }
  private status: Status = { working: '', done: [] }
  private readonly box = document.createElement('aside')
  private readonly toast = document.createElement('div')
  // A large card for when the developer needs an answer or has something important to show.
  private readonly question = document.createElement('div')
  private toastTimer = 0
  private readonly cleanup: (() => void)[] = []
  // Game state sent with each note. The game replaces it when its code is swapped.
  state: () => unknown = () => null

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.box.id = 'radio'
    this.toast.id = 'landed'
    this.toast.hidden = true
    this.question.id = 'ask'
    this.question.hidden = true
    document.body.append(this.box, this.toast, this.question)
    const gesture = () => this.resume()
    addEventListener('pointerdown', gesture)
    addEventListener('keydown', gesture)
    const onStatus = (s: Status) => this.update(s)
    const onHeard = (h: { id: string; text: string; error?: string }) => {
      if (!this.pending.delete(h.id)) return // another tab's note
      if (h.text) this.heard = { text: h.text, at: Date.now() }
      this.message = h.error ?? ''
      this.render()
    }
    import.meta.hot?.on('gg:status', onStatus)
    import.meta.hot?.on('gg:heard', onHeard)
    const timer = setInterval(() => this.render(), 5000)
    const talk = setInterval(() => this.pump(), 250)
    this.cleanup.push(() => {
      removeEventListener('pointerdown', gesture)
      removeEventListener('keydown', gesture)
      import.meta.hot?.off('gg:status', onStatus)
      import.meta.hot?.off('gg:heard', onHeard)
      clearInterval(timer)
      clearInterval(talk)
      clearTimeout(this.toastTimer)
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
      this.box.remove()
      this.toast.remove()
      this.question.remove()
    })
    void fetch('/__live/status')
      .then((r) => r.json())
      .then((s: Status) => {
        this.status = s
        this.render()
      })
    if (this.wanted) void this.open()
    this.render()
  }

  dispose() {
    this.close()
    for (const f of this.cleanup) f()
  }

  // A newly landed change pops up mid-screen for a few seconds.
  private update(s: Status) {
    const latest = s.done[0]
    if (latest && latest.at !== this.status.done[0]?.at) {
      this.toast.innerHTML = '<small>Update landed</small>' + escape(latest.text)
      this.toast.hidden = false
      clearTimeout(this.toastTimer)
      this.toastTimer = window.setTimeout(() => (this.toast.hidden = true), 6000)
      this.say('Update landed. ' + latest.text)
    }
    if (s.ask && s.ask !== this.status.ask) this.say(s.ask)
    this.status = s
    this.render()
  }

  // The crew radio reads messages aloud. The mic ignores its own voice while it speaks, because
  // speech synthesis plays outside the page's echo cancellation.
  // Lines wait until the player has been quiet for a moment, so the radio never talks over them.
  private speaking = 0
  private lines: string[] = []
  private lastVoice = 0
  private say(text: string) {
    if (typeof speechSynthesis === 'undefined') return
    this.lines.push(text)
  }
  private pump() {
    if (!this.lines.length || this.speaking || this.note || performance.now() - this.lastVoice < 1500) return
    const line = new SpeechSynthesisUtterance(this.lines.shift())
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'))
    line.voice = voices.find((v) => v.localService) ?? voices[0] ?? null
    line.rate = 1.05
    line.onend = line.onerror = () => (this.speaking = Math.max(0, this.speaking - 1))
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
    const ask = this.status.ask ?? ''
    this.question.hidden = !ask
    if (ask && this.question.dataset.last !== ask) {
      this.question.innerHTML = '<small>Crew chief · reply by voice</small>' + escape(ask)
      this.question.dataset.last = ask
    }
    const suspended = this.suspended
    const label = suspended
      ? document.body.classList.contains('xbox')
        ? 'Click or press a key to resume'
        : 'Press any key to resume'
      : {
          off: 'Mic off',
          waiting: 'Waiting for mic',
          blocked: this.failure,
          listening: 'Listening',
          hearing: 'Hearing you…',
          sending: 'Transcribing…',
        }[this.mic]
    const heard = this.heard.text && Date.now() - this.heard.at < 20000
    const fresh = (at: number) => Date.now() - at < 30000
    let html =
      '<header><i class="mic ' +
      (suspended ? 'blocked' : this.mic) +
      '"></i><b>Crew radio</b><span>' +
      escape(label) +
      '</span><kbd>V</kbd></header>'
    if (this.message) html += '<p class="warn">' + escape(this.message) + '</p>'
    if (heard) html += '<p class="heard"><small>Heard</small>“' + escape(this.heard.text) + '”</p>'
    if (this.status.working)
      html += '<p class="working"><small>Working on</small>' + escape(this.status.working) + '</p>'
    for (const d of this.status.done.slice(0, 3))
      html +=
        '<p class="done' +
        (fresh(d.at) ? ' fresh' : '') +
        '"><small>' +
        (fresh(d.at) ? 'Landed' : ago(d.at)) +
        '</small>' +
        escape(d.text) +
        '</p>'
    if (this.box.dataset.last !== html) {
      this.box.innerHTML = html
      this.box.dataset.last = html
    }
  }
}
