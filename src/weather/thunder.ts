import { sends } from '../audio/space'
import { random } from '../land'
import type { Lightning, Strike } from './lightning'

/** How a strike sounds from `distance` metres: air takes the crack first and leaves the rumble. */
export function thunderAt(distance: number, power: number) {
  return {
    gain: 0.9 * power * Math.min(1, (1400 / Math.max(200, distance)) ** 1.1) * Math.max(0, 1 - distance / 21000),
    cutoffHz: 85 + 6500 * Math.exp(-distance / 1500),
    /** Sound from the far end of the channel keeps arriving long after the near end. */
    seconds: 2.2 + distance / 2400,
    attack: 0.01 + distance / 30000,
  }
}

const covered = { open: 1, hangar: 0.7, shelter: 0.45 }

/** Plays the thunder that has reached the listener. */
export function thunder(lightning: Lightning) {
  const waiting: Strike[] = [], rng = random(3319)
  let noise: AudioBuffer | undefined
  lightning.onThunder = strike => { if (waiting.length < 4) waiting.push(strike) }
  function rumble(ctx: BaseAudioContext) {
    if (noise?.sampleRate === ctx.sampleRate) return noise
    noise = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate)
    const data = noise.getChannelData(0)
    // Each sample leans on the last, which puts the weight of the sound down low.
    for (let i = 0, last = 0; i < data.length; i++) data[i] = 2.6 * (last = 0.93 * last + 0.13 * (rng() * 2 - 1))
    return noise
  }
  return (out: AudioNode | undefined, cover: keyof typeof covered) => {
    if (!waiting.length) return
    if (!out || out.context.state === 'closed') {
      waiting.length = 0
      return
    }
    const ctx = out.context, now = ctx.currentTime
    for (const s of waiting) {
      const { gain, cutoffHz, seconds, attack } = thunderAt(s.distance, s.power)
      if (gain < 0.004) continue
      const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), level = ctx.createGain()
      source.buffer = rumble(ctx)
      source.loop = true
      filter.type = 'lowpass'
      filter.frequency.value = cutoffHz * covered[cover]
      level.gain.value = 0
      level.gain.setValueAtTime(0, now)
      level.gain.linearRampToValueAtTime(gain * covered[cover], now + attack)
      // Peals from the bends of the channel, each weaker than the last.
      const peals = 5
      for (let i = 1; i <= peals; i++) {
        const at = now + attack + (seconds - attack) * (i / peals)
        level.gain.linearRampToValueAtTime(i === peals ? 0 : gain * covered[cover] * (1 - i / peals) * (0.35 + 0.65 * rng()), at)
      }
      source.connect(filter).connect(level).connect(out)
      level.connect(sends(ctx).shot)
      source.onended = () => level.disconnect()
      source.start(now, rng() * 4)
      source.stop(now + seconds)
    }
    waiting.length = 0
  }
}
