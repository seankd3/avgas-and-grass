// What makes the game comfortable for this player, saved on this computer. The one place to read:
//   import { comfort } from '../ui/comfort'
//   if (comfort.reducedMotion) …     steady the head: no sway, rattle or jolts of the view
//   if (comfort.reducedFlashing) …   no sudden full-bright flashes: lightning, strobes, muzzle flash
// The object is live, so read the field each time rather than copying it.
import { browserStore, type Store } from './store'

export const textSizes = { Normal: 1, Large: 1.25, Largest: 1.5 } as const
export type TextSize = keyof typeof textSizes
export const vrTurnModes = ['Snap', 'Smooth'] as const
export type VRTurnMode = (typeof vrTurnModes)[number]
export const vrScales = [0.7, 0.85, 1] as const
export type VRScale = (typeof vrScales)[number]
export const volumes = ['engine', 'world'] as const
export type Volume = (typeof volumes)[number]
export type Levels = Record<Volume, number> // each 0..1

const defaults = {
  text: 'Normal' as TextSize,
  reducedMotion: false,
  reducedFlashing: false,
  engine: 1, // engine and propeller
  world: 1, // everything else: wind, weather, animals, guns, footsteps, the tape player
  vrTurn: 'Snap' as VRTurnMode,
  vrScale: 0.85 as VRScale,
  vrVignette: true,
}
export type Comfort = typeof defaults
const KEY = 'gg-comfort'

export function createComfort(store?: Store, calmSystem = false) {
  // A computer set to reduce motion starts with a steady head.
  const now: Comfort = { ...defaults, reducedMotion: calmSystem }
  const heard = new Set<(c: Readonly<Comfort>) => void>()
  function take(from: Partial<Record<keyof Comfort, unknown>>) {
    if (typeof from.text === 'string' && Object.hasOwn(textSizes, from.text)) now.text = from.text as TextSize
    if (typeof from.vrTurn === 'string' && (vrTurnModes as readonly string[]).includes(from.vrTurn))
      now.vrTurn = from.vrTurn as VRTurnMode
    if (typeof from.vrScale === 'number' && (vrScales as readonly number[]).includes(from.vrScale))
      now.vrScale = from.vrScale as VRScale
    for (const k of ['reducedMotion', 'reducedFlashing', 'vrVignette'] as const)
      if (typeof from[k] === 'boolean') now[k] = from[k]
    for (const k of volumes) {
      const v = from[k]
      if (typeof v === 'number' && Number.isFinite(v)) now[k] = Math.min(1, Math.max(0, v))
    }
  }
  try {
    take(JSON.parse(store?.getItem(KEY) ?? '{}') ?? {})
  } catch {
    // A damaged or blocked store leaves the defaults.
  }
  return {
    now: now as Readonly<Comfort>,
    set(change: Partial<Comfort>) {
      take(change)
      try {
        store?.setItem(KEY, JSON.stringify(now))
      } catch {
        // Storage may be full or blocked. The choice still holds for this visit.
      }
      for (const fn of heard) fn(now)
    },
    /** Calls back now and on every change. Returns a function that stops it. */
    watch(fn: (c: Readonly<Comfort>) => void) {
      heard.add(fn)
      fn(now)
      return () => void heard.delete(fn)
    },
  }
}

const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
export const comfortSettings = createComfort(browserStore(), calm)
export const comfort = comfortSettings.now

/**
 * The light of a sudden flash with "Flashing lights" reduced: one slow swell to under a third of full
 * brightness and back, `age` seconds after it began, whatever the real one would have done.
 */
export const softGlow = (age: number, lasts = 2.2) =>
  age <= 0 || age >= lasts ? 0 : 0.3 * Math.sin((Math.PI * age) / lasts) ** 2
