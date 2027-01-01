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
