import type { Plane } from '../flight'
import { mire } from '../fx/mud'
import { clamp, smooth } from '../land'
import type { Cover } from './ambience'
import type { Atmosphere } from './atmosphere'
import { blowing } from './blowing'
import type { SoftBeds } from './softBeds'

const names = ['hiss', 'creak', 'squelch', 'clods'] as const
export type SoftLevels = Record<(typeof names)[number], number> & { /** How fast the wheels turn the loops over. */ pace: number }
export const quiet = (): SoftLevels => ({ hiss: 0, creak: 0, squelch: 0, clods: 0, pace: 1 })
const walls: Record<Cover, number> = { open: 1, hangar: 0.25, shelter: 0.06 }

/** How cold the snow is, from wet and quiet at 0 to one that creaks, by -13 °C. */
export const creaky = (temp: number) => smooth(-7, -13, temp)

/** What is heard of blowing snow and of the wheels in snow and mud, 0 to 1 each. `above` is the ear's height over the ground, m. */
export function softSound(
  weather: Pick<Atmosphere, 'conditions' | 'lying' | 'lain'>, p: Pick<Plane, 'y' | 'going' | 'sunk' | 'wheelContacts'>,
  above: number, cover: Cover, inside: boolean, out = quiet(),
) {
  const temp = weather.conditions.temp - 0.0065 * Math.max(0, p.y)
  out.hiss = blowing(weather, p.y).amount * (1 - smooth(3, 30, above)) * walls[cover] * (inside ? 0.45 : 1)
  out.creak = out.squelch = out.clods = 0
  let fastest = 0
  for (let i = 0; i < 3; i++) {
    const wheel = p.wheelContacts[i], v = wheel.speed
    if (!(wheel.load > 0) || v < 0.1) continue
    fastest = Math.max(fastest, v)
    if (wheel.snow > 0.015) {
      const rolling = smooth(0.1, 1.5, v) * smooth(0.015, 0.05, wheel.snow)
      out.creak = Math.max(out.creak, creaky(temp) * rolling * (1 - 0.7 * smooth(6, 18, v)))
      // Wet snow only gives, with a soft slop.
      out.squelch = Math.max(out.squelch, 0.28 * smooth(-2, 0.5, temp) * rolling)
    }
    const deep = mire(p, i)
    out.squelch = Math.max(out.squelch, deep * smooth(0.1, 2.5, v))
    if (i < 2) out.clods = Math.max(out.clods, deep * smooth(3, 13, v))
  }
  out.pace = 0.7 + 0.6 * clamp(fastest / 12)
  return out
}

const loudest = { hiss: 0.16, creak: 0.3, squelch: 0.34, clods: 0.42 }

function voices(out: AudioNode, beds: SoftBeds) {
  const ctx = out.context
  const made = names.map((name) => {
    const buffer = ctx.createBuffer(1, beds[name].length, ctx.sampleRate)
    buffer.copyToChannel(beds[name], 0)
    const source = ctx.createBufferSource(), gain = ctx.createGain()
    source.buffer = buffer
    source.loop = true
    gain.gain.value = 0
    source.connect(gain).connect(out)
    source.start()
    return { name, source, gain, last: 0 }
  })
  let pace = 1
  return {
    out,
    mix(levels: SoftLevels) {
      const t = ctx.currentTime
      for (const voice of made) {
        const level = levels[voice.name] * loudest[voice.name]
        if (level === voice.last || (level > 0 && Math.abs(level - voice.last) < 0.002)) continue
        voice.last = level
        voice.gain.gain.setTargetAtTime(level, t, voice.name === 'hiss' ? 0.4 : 0.09)
      }
      if (Math.abs(levels.pace - pace) < 0.02) return
      pace = levels.pace
      for (const voice of made) if (voice.name !== 'hiss') voice.source.playbackRate.setTargetAtTime(pace, t, 0.15)
    },
    stop() {
      for (const { source, gain } of made) {
        source.stop()
        source.disconnect()
        gain.disconnect()
      }
    },
  }
}

/** Plays into the environment bus. Nothing is made until snow first blows or a wheel first meets snow or mud. */
export function softAudio() {
  let playing: ReturnType<typeof voices> | undefined, worker: Worker | undefined, pending: AudioNode | undefined
  const silent = quiet()
  return {
    update(out: AudioNode | undefined, levels: SoftLevels) {
      const wanted = levels.hiss + levels.creak + levels.squelch + levels.clods > 0.01
      if (out && wanted && out !== playing?.out && out !== pending && out.context.state !== 'closed') {
        pending = out
        worker?.terminate()
        worker = new Worker(new URL('./soft.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }: MessageEvent<SoftBeds>) => {
          worker?.terminate()
          worker = pending = undefined
          if (out.context.state === 'closed') return
          playing?.stop()
          playing = voices(out, data)
        }
        worker.postMessage(out.context.sampleRate)
      }
      playing?.mix(out && out === playing.out ? levels : silent)
    },
    dispose() {
      worker?.terminate()
      playing?.stop()
    },
  }
}
