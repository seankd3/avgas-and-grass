// Crew radio for `npm run live`: listens to the player, sends each spoken note with a
// screenshot and game state to the dev server, and shows what the developer is working on.
import './live.css'

type Status = { working: string; done: { text: string; at: number }[] }
type Mic = 'off' | 'waiting' | 'blocked' | 'listening' | 'hearing' | 'sending'

const rate = 16000
const preRoll = 0.35 // seconds kept before speech starts
const hangover = 1.4 // seconds of quiet that end a note
const longest = 30
const shortest = 0.35 // seconds of voiced audio for a note to count
const optOut = 'gg-live-mic-off'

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
  private mic: Mic = 'off'
  private message = ''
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
    shot?: Promise<Blob | null>
  }
  private heard = { text: '', at: 0, pending: 0 }
  private status: Status = { working: '', done: [] }
  private readonly box = document.createElement('aside')

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly state: () => unknown,
  ) {
    this.box.id = 'radio'
    document.body.append(this.box)
    const gesture = () => {
      if (this.ctx?.state === 'suspended') void this.ctx.resume().then(() => this.render())
      else if (this.mic === 'off' && this.wanted) void this.open()
    }
    addEventListener('pointerdown', gesture)
    addEventListener('keydown', gesture)
    import.meta.hot?.on('gg:status', (s: Status) => {
      this.status = s
      this.render()
    })
    import.meta.hot?.on('gg:heard', (h: { text: string; error?: string }) => {
      this.heard.pending = Math.max(0, this.heard.pending - 1)
      if (h.text) this.heard = { ...this.heard, text: h.text, at: Date.now() }
      if (h.error) this.message = h.error
      if (this.mic === 'sending' && !this.heard.pending) this.mic = 'listening'
      this.render()
    })
    void fetch('/__live/status')
      .then((r) => r.json())
      .then((s: Status) => {
        this.status = s
        this.render()
      })
    setInterval(() => this.render(), 5000)
    if (this.wanted) void this.open()
    this.render()
  }

  private get wanted() {
    try {
      return localStorage.getItem(optOut) !== '1'
    } catch {
      return true
    }
  }

  toggleMic() {
    const on = this.mic === 'off' || this.mic === 'blocked'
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
    if (this.stream) return
    this.mic = 'waiting'
    this.message = ''
    this.render()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (this.mic !== 'waiting' || this.stream) return stream.getTracks().forEach((t) => t.stop())
      this.stream = stream
      const ctx = (this.ctx = new AudioContext())
      ctx.onstatechange = () => this.render()
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([tap], { type: 'text/javascript' })))
      const node = new AudioWorkletNode(ctx, 'gg-tap')
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.listen(e.data, ctx.sampleRate)
      ctx.createMediaStreamSource(stream).connect(node)
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        this.close()
        this.message = 'Microphone disconnected'
        this.render()
      })
      this.mic = 'listening'
    } catch (error) {
      this.close()
      this.mic = 'blocked'
      this.message =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Mic permission denied'
          : 'No microphone available'
    }
    this.render()
  }

  private close() {
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.stream = this.ctx = this.note = undefined
    this.recent = []
    this.mic = 'off'
    this.render()
  }

  private listen(block: Float32Array, from: number) {
    if (document.hidden) {
      if (this.note) {
        this.note = undefined
        this.mic = this.heard.pending ? 'sending' : 'listening'
        this.render()
      }
      return
    }
    let sum = 0
    for (const v of block) sum += v * v
    const { on, start } = this.gate.voiced(Math.sqrt(sum / block.length))
    const seconds = block.length / from
    const note = this.note
    if (!note) {
      this.recent.push(block)
      if (this.recent.length * seconds > preRoll) this.recent.shift()
      if (!start) return
      const id = new Date().toISOString().replace(/[:.]/g, '-')
      this.note = {
        id,
        chunks: this.recent,
        length: this.recent.length * seconds,
        voiced: 3 * seconds,
        quiet: 0,
      }
      this.recent = []
      this.mic = 'hearing'
      this.render()
      return
    }
    note.chunks.push(block)
    note.length += seconds
    note.quiet = on ? 0 : note.quiet + seconds
    if (on) note.voiced += seconds
    if (note.quiet < hangover && note.length < longest) return
    this.note = undefined
    if (note.voiced < shortest) {
      this.mic = this.heard.pending ? 'sending' : 'listening'
      return this.render()
    }
    void this.send(note.id, wav(note.chunks, from), note.shot)
  }

  // The screenshot goes first, so the server has it when the transcript is logged.
  private async send(id: string, audio: Blob, shot?: Promise<Blob | null>) {
    this.heard.pending++
    this.mic = 'sending'
    this.render()
    const state = encodeURIComponent(JSON.stringify(this.state()))
    try {
      const jpg = await shot
      if (jpg) await fetch('/__live/shot/' + id, { method: 'POST', body: jpg })
      const res = await fetch('/__live/voice/' + id, {
        method: 'POST',
        body: audio,
        headers: { 'x-live-state': state },
      })
      if (!res.ok) throw new Error(String(res.status))
    } catch {
      this.heard.pending--
      this.message = 'Could not reach the dev server'
      this.mic = 'listening'
      this.render()
    }
  }

  // Call right after rendering, while the WebGL drawing buffer still holds the frame.
  afterRender() {
    const note = this.note
    if (!note || note.shot) return
    const w = Math.min(1280, this.canvas.width),
      h = Math.round((w * this.canvas.height) / this.canvas.width)
    const copy = document.createElement('canvas')
    copy.width = w
    copy.height = h
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0, w, h)
    note.shot = new Promise((resolve) => copy.toBlob(resolve, 'image/jpeg', 0.85))
  }

  private render() {
    const suspended = this.ctx?.state === 'suspended'
    const label = suspended
      ? 'Click or press a key to resume'
      : {
          off: 'Mic off',
          waiting: 'Waiting for mic',
          blocked: this.message || 'Mic unavailable',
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
    if (this.message && this.mic !== 'blocked') html += '<p class="warn">' + escape(this.message) + '</p>'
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
