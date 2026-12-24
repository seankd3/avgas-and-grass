// How a voice reaches the player. Over VHF it is band-limited to the 300 to 3000 Hz of an
// aviation set, driven a little into the transmitter's limiter and squeezed by its compressor;
// the static bed, key-up click and squelch tail are the receiver's (career/radio.ts). On the
// intercom a passenger is cleaner but still headset-narrow. In person a voice is left alone.
export type Path = 'vhf' | 'intercom' | 'air'

export function voiceChain(ctx: BaseAudioContext, path: Path) {
  const nodes: AudioNode[] = []
  const add = <N extends AudioNode>(n: N) => (nodes.push(n), n)
  const filter = (type: BiquadFilterType, f: number, q = 0.707, g = 0) => {
    const n = add(ctx.createBiquadFilter())
    n.type = type
    n.frequency.value = f
    n.Q.value = q
    n.gain.value = g
    return n
  }
  const gain = (v: number) => {
    const g = add(ctx.createGain())
    g.gain.value = v
    return g
  }
  const compressor = (threshold: number, ratio: number, attack: number, release: number) => {
    const c = add(ctx.createDynamicsCompressor())
    c.threshold.value = threshold
    c.knee.value = 6
    c.ratio.value = ratio
    c.attack.value = attack
    c.release.value = release
    return c
  }
  const input = gain(1)
  let out: AudioNode = input
  const then = (n: AudioNode) => (out = out.connect(n))
  if (path === 'vhf') {
    then(filter('highpass', 320, 0.75))
    then(filter('highpass', 320, 0.75))
    then(filter('lowpass', 2900, 0.75))
    then(filter('lowpass', 2900, 0.75))
    then(filter('peaking', 1700, 1.1, 4)) // the presence bump of a small speaker element
    const drive = add(ctx.createWaveShaper())
    drive.curve = saturation(2.2)
    drive.oversample = '2x'
    then(drive)
    then(compressor(-26, 6, 0.002, 0.15))
    then(gain(1.5))
  } else if (path === 'intercom') {
    then(filter('highpass', 200, 0.7))
    then(filter('lowpass', 5200, 0.7))
    then(compressor(-20, 3, 0.005, 0.2))
    then(gain(1.15))
  }
  return { input, output: out, nodes }
}

// tanh saturation, normalised so full scale stays full scale.
export function saturation(k: number, n = 1024) {
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = Math.tanh(k * x) / Math.tanh(k)
  }
  return curve
}

// Where a weak signal loses the voice: windows of seconds, as a rough Markov chain over quarter
// seconds, the same odds the speech-synthesis path uses per word (radio.ts `segments`).
export function dropouts(seconds: number, q: number, random: () => number) {
  const lose = Math.max(0, Math.min(0.75, (0.72 - q) * 1.3))
  const out: [number, number][] = []
  let dropping = false
  for (let t = 0.2; t < seconds - 0.1; t += 0.25) {
    dropping = dropping ? random() < 0.55 : random() < lose * 0.6
    if (!dropping) continue
    const last = out[out.length - 1]
    if (last && last[1] >= t - 1e-6) last[1] = t + 0.25
    else out.push([t, t + 0.25])
  }
  return out
}

// One complete transmission on its own: key-up click, the voice over VHF on a faint static bed,
// and the squelch tail. For the crew radio, which has no receiver of its own (career/radio.ts
// runs the aircraft and office sets).
export function transmit(ctx: BaseAudioContext, out: AudioNode, buffers: AudioBuffer[]) {
  const chain = voiceChain(ctx, 'vhf')
  chain.output.connect(out)
  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  const bed = ctx.createBufferSource()
  bed.buffer = noise
  bed.loop = true
  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = 1700
  band.Q.value = 0.7
  const hiss = ctx.createGain()
  hiss.gain.value = 0
  bed.connect(band).connect(hiss).connect(chain.input)
  const t0 = ctx.currentTime + 0.02
  let at = t0 + 0.16
  hiss.gain.setValueAtTime(0.2, t0) // key-up click
  hiss.gain.setTargetAtTime(0.012, t0 + 0.04, 0.02)
  const sources = buffers.map((b) => {
    const src = ctx.createBufferSource()
    src.buffer = b
    src.connect(chain.input)
    src.start(at)
    at += b.duration
    return src
  })
  hiss.gain.setValueAtTime(0.32, at) // squelch tail
  hiss.gain.setTargetAtTime(0, at + 0.14, 0.03)
  bed.start(t0)
  bed.stop(at + 0.4)
  const nodes = [...chain.nodes, band, hiss]
  let stopped = false
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  const stop = () => {
    if (stopped) return
    stopped = true
    for (const s of [...sources, bed])
      try {
        s.stop()
      } catch {
        /* already stopped */
      }
    for (const n of nodes) n.disconnect()
    finish()
  }
  bed.onended = stop
  return { stop, done }
}

// A lightning strike as an AM receiver hears it: a tearing crackle the moment it discharges, long
// before the thunder, and again for a second stroke down the same channel. Loud when it is close.
export interface Strike {
  distance: number // metres
  power: number // 0 to 1
  second: number // strength of the second stroke, or 0
  shape: number // 0 to 1, so no two sound alike
}
const discharge = 0.116 // seconds the leader takes to reach the ground (src/weather/lightning.ts)
const secondStroke = 0.31
export const crackleLevel = (s: Pick<Strike, 'distance' | 'power'>) => 0.24 * s.power * (1500 / Math.max(1500, s.distance)) ** 0.7

const rasps = new WeakMap<BaseAudioContext, AudioBuffer>()
function rasp(ctx: BaseAudioContext) {
  let buffer = rasps.get(ctx)
  if (buffer) return buffer
  const rate = ctx.sampleRate
  buffer = ctx.createBuffer(1, Math.floor(rate), rate)
  const data = buffer.getChannelData(0)
  let s = 7211, spike = 0
  const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const fall = Math.exp(-1 / (0.0022 * rate))
  // Hundreds of tiny discharges a second, each a click that dies in a couple of milliseconds.
  for (let i = 0; i < data.length; i++) {
    spike = random() < 420 / rate ? 0.35 + 0.65 * random() : spike * fall
    data[i] = spike * (random() * 2 - 1)
  }
  rasps.set(ctx, buffer)
  return buffer
}
export function crackle(ctx: BaseAudioContext, out: AudioNode, strike: Strike) {
  const level = crackleLevel(strike), at = ctx.currentTime + discharge, long = 0.05 + 0.09 * strike.shape
  const src = ctx.createBufferSource(), high = ctx.createBiquadFilter(), low = ctx.createBiquadFilter(), gain = ctx.createGain()
  src.buffer = rasp(ctx)
  high.type = 'highpass'
  high.frequency.value = 350
  low.type = 'lowpass'
  low.frequency.value = 2800
  gain.gain.value = 0
  src.connect(high).connect(low).connect(gain).connect(out)
  for (const [t, peak] of [[at, level], [at + secondStroke, level * strike.second]]) {
    if (!peak) continue
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(peak, t + 0.003)
    gain.gain.setTargetAtTime(0, t + 0.003, long)
  }
  const end = at + (strike.second ? secondStroke : 0) + long * 6
  src.loop = true
  src.start(ctx.currentTime, 0.5 * strike.shape)
  src.stop(end)
  src.onended = () => {
    for (const n of [src, high, low, gain]) n.disconnect()
  }
}
