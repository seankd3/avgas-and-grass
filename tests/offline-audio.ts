// A small offline Web Audio: it builds the same graph the game builds and renders it in plain
// arithmetic, so a test can listen to the real nodes without a browser. Connections and parameter
// changes are kept with their times while the clock is moved by hand; `render` then plays them.
// Covers the nodes the echo and room code uses. The graph must not loop.

type Event = { at: number; value: number; tau: number } // tau 0 sets, below 0 is a straight ramp ending at `at`, otherwise glides
class Param {
  private events: Event[] = []
  constructor(private start: number) {}
  get value() {
    return this.start
  }
  set value(v: number) {
    this.start = v
  }
  setValueAtTime(value: number, at: number) {
    this.events.push({ at, value, tau: 0 })
    return this
  }
  setTargetAtTime(value: number, at: number, tau: number) {
    if (!Number.isFinite(value + at + tau)) throw new TypeError('non-finite automation')
    this.events.push({ at, value, tau })
    return this
  }
  linearRampToValueAtTime(value: number, at: number) {
    this.events.push({ at, value, tau: -1 })
    return this
  }
  curve(n: number, rate: number) {
    const out = new Float64Array(n), events = [...this.events].sort((a, b) => a.at - b.at)
    let v = this.start, k = 0, target = v, ease = 0, since = 0, base = v
    for (let i = 0; i < n; i++) {
      while (k < events.length && events[k].at <= (i + 0.5) / rate) {
        const e = events[k++]
        target = e.value
        ease = e.tau > 0 ? 1 - Math.exp(-1 / (e.tau * rate)) : 1
        since = e.at
        base = e.value
      }
      const next = events[k]
      out[i] = v = next?.tau < 0 ? base + ((next.value - base) * Math.max(0, i / rate - since)) / (next.at - since) : v + (target - v) * ease
    }
    return out
  }
}

type Sound = Float64Array[]
// Nothing at all: shared, so a quiet branch of the graph costs nothing to render.
const silences = new Map<number, Sound>()
const silence = (n: number) => silences.get(n) ?? (silences.set(n, [new Float64Array(n)]), silences.get(n)!)
const mono = (s: Sound) => (s.length === 1 ? s[0] : s[0].map((v, i) => (v + s[1][i]) / 2))

function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) ([re[i], re[j]] = [re[j], re[i]]), ([im[i], im[j]] = [im[j], im[i]])
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2, step = ((inverse ? 2 : -2) * Math.PI) / size
    for (let k = 0; k < half; k++) {
      const c = Math.cos(step * k), s = Math.sin(step * k)
      for (let a = k; a < n; a += size) {
        const b = a + half, x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c
        ;(re[b] = re[a] - x), (im[b] = im[a] - y), (re[a] += x), (im[a] += y)
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n)
}
function convolve(x: Float64Array, h: Float32Array) {
  let size = 1
  while (size < x.length + h.length) size *= 2
  const a = new Float64Array(size), ai = new Float64Array(size), b = new Float64Array(size), bi = new Float64Array(size)
  a.set(x)
  b.set(h)
  fft(a, ai)
  fft(b, bi)
  for (let i = 0; i < size; i++) [a[i], ai[i]] = [a[i] * b[i] - ai[i] * bi[i], a[i] * bi[i] + ai[i] * b[i]]
  fft(a, ai, true)
  return a.slice(0, x.length)
}

export function offlineAudio(sampleRate = 48000) {
  const nodes: Node[] = []
  const ctx = { currentTime: 0, sampleRate, state: 'running' } as Record<string, unknown> & { currentTime: number }
  class Node {
    feeds: { from: Node; on: number; off: number }[] = []
    gain: Param
    frequency = new Param(350)
    Q = new Param(1)
    delayTime = new Param(0)
    pan = new Param(0)
    type = 'lowpass'
    normalize = true
    channelCount = 2
    channelCountMode = 'max'
    buffer?: { getChannelData(c: number): Float32Array; numberOfChannels: number }
    loop = false
    onended?: () => void
    private at = Infinity
    private until = Infinity
    private offset = 0
    context = ctx
    constructor(readonly kind: string) {
      this.gain = new Param(kind === 'gain' ? 1 : 0)
      nodes.push(this)
    }
    connect(to: Node) {
      to.feeds.push({ from: this, on: ctx.currentTime, off: Infinity })
      return to
    }
    disconnect(to?: Node) {
      for (const n of to ? [to] : nodes) for (const f of n.feeds) if (f.from === this) f.off = Math.min(f.off, ctx.currentTime)
    }
    start(at = 0, offset = 0) {
      this.at = Math.max(at, ctx.currentTime)
      this.offset = Math.round(offset * sampleRate)
    }
    stop(at = 0) {
      this.until = Math.max(at, ctx.currentTime)
    }
    render(n: number, done: Map<Node, Sound>): Sound {
      const known = done.get(this)
      if (known) return known
      let input = silence(n)
      for (const f of this.feeds) {
        const x = f.from.render(n, done), a = Math.ceil(f.on * sampleRate), b = Math.min(n, f.off * sampleRate)
        if (x === silence(n) || a >= b) continue
        if (input === silence(n)) input = [new Float64Array(n)]
        if (x.length > input.length) input = [input[0], input[0].slice()]
        input.forEach((y, c) => {
          const from = x[Math.min(c, x.length - 1)]
          for (let i = a; i < b; i++) y[i] += from[i]
        })
      }
      if (this.channelCount === 1 && this.channelCountMode === 'explicit') input = [mono(input)]
      const out = this.process(input, n)
      done.set(this, out)
      return out
    }
    private process(input: Sound, n: number): Sound {
      if (input === silence(n) && this.kind !== 'source') return input
      switch (this.kind) {
        case 'source': {
          const o = Math.round(this.at * sampleRate)
          return Array.from({ length: this.buffer!.numberOfChannels }, (_, c) => {
            const out = new Float64Array(n), data = this.buffer!.getChannelData(c)
            const end = Math.min(n, this.until * sampleRate) - o
            for (let i = 0; i < end && (this.loop || i + this.offset < data.length); i++) out[o + i] = data[(i + this.offset) % data.length]
            return out
          })
        }
        case 'gain': {
          const g = this.gain.curve(n, sampleRate)
          return input.map((x) => x.map((v, i) => v * g[i]))
        }
        case 'delay': {
          const d = this.delayTime.curve(n, sampleRate)
          return input.map((x) => x.map((_, i) => {
            const p = i - d[i] * sampleRate, j = Math.floor(p)
            return j < 0 ? 0 : x[j] + ((x[j + 1] ?? 0) - x[j]) * (p - j)
          }))
        }
        case 'pan': {
          const p = this.pan.curve(n, sampleRate), x = mono(input)
          return [x.map((v, i) => v * Math.cos(((p[i] + 1) * Math.PI) / 4)), x.map((v, i) => v * Math.sin(((p[i] + 1) * Math.PI) / 4))]
        }
        case 'convolver': {
          const h = this.buffer
          if (!h) return input
          return Array.from({ length: h.numberOfChannels }, (_, c) => convolve(input[Math.min(c, input.length - 1)], h.getChannelData(c)))
        }
        case 'biquad': {
          const f = this.frequency.curve(n, sampleRate)
          return input.map((x) => {
            const out = new Float64Array(n), high = this.type === 'highpass'
            let last = NaN, b0 = 0, b1 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0
            for (let i = 0; i < n; i++) {
              if (f[i] !== last) {
                const w = (2 * Math.PI * (last = f[i])) / sampleRate, c = Math.cos(w)
                const a = Math.sin(w) / (2 * 10 ** (this.Q.value / 20)), a0 = 1 + a
                ;(b1 = (high ? -(1 + c) : 1 - c) / a0), (b0 = Math.abs(b1) / 2), (a1 = (-2 * c) / a0), (a2 = (1 - a) / a0)
              }
              const y = b0 * (x[i] + x2) + b1 * x1 - a1 * y1 - a2 * y2
              ;(x2 = x1), (x1 = x[i]), (y2 = y1), (y1 = y)
              out[i] = y
            }
            return out
          })
        }
        default:
          return input
      }
    }
  }
  const make = (kind: string) => () => new Node(kind)
  Object.assign(ctx, {
    createGain: make('gain'), createDelay: make('delay'), createBiquadFilter: make('biquad'),
    createStereoPanner: make('pan'), createConvolver: make('convolver'), createBufferSource: make('source'),
    createBuffer(channels: number, length: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return { length, numberOfChannels: channels, getChannelData: (c: number) => data[c], copyToChannel: (d: Float32Array, c: number) => data[c].set(d) }
    },
  })
  const destination = new Node('destination')
  return {
    ctx: ctx as unknown as AudioContext & { currentTime: number },
    destination: destination as unknown as AudioNode,
    nodes,
    /** Everything that reached the destination, left and right. */
    render(seconds: number) {
      const s = destination.render(Math.round(seconds * sampleRate), new Map())
      return s.length > 1 ? s : [s[0], s[0].slice()]
    },
  }
}

/** A 16-bit stereo WAV file. */
export function wav([l, r]: ArrayLike<number>[], rate = 48000) {
  const n = l.length, v = new DataView(new ArrayBuffer(44 + n * 4))
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'), v.setUint32(4, 36 + n * 4, true), text(8, 'WAVEfmt '), v.setUint32(16, 16, true)
  v.setUint16(20, 1, true), v.setUint16(22, 2, true), v.setUint32(24, rate, true), v.setUint32(28, rate * 4, true)
  v.setUint16(32, 4, true), v.setUint16(34, 16, true), text(36, 'data'), v.setUint32(40, n * 4, true)
  for (let i = 0; i < n; i++)
    [l, r].forEach((x, c) => v.setInt16(44 + i * 4 + c * 2, Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), true))
  return new Uint8Array(v.buffer)
}
