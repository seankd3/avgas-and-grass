import { clamp, smooth } from '../land'
import type { Species } from './behavior'

type Flat = { x: number; z: number }
/** What an animal can tell about the pilot beyond how far off they are. Every field is optional. */
export type Sense = {
  /** Horizontal offset from the pilot to this animal, m. Orients the wind. */
  offset?: Flat
  /** Air velocity, m/s, toward +x/+z. */
  wind?: Flat
  /** Pilot ground speed straight toward this animal, m/s; negative while retreating. */
  approach?: number
  /** 0..1 commotion from a dog between the pilot and this animal. */
  dog?: number
  /** Horizontal distance to the nearest carcass, m. */
  carcass?: number
  /** How open the line of sight is, 0..1. */
  view?: number
  /** Light on the pilot, 0..1. */
  light?: number
  /** Cosine of the angle between the animal's nose and the pilot. */
  facing?: number
  /** 0..1 noise the pilot makes: see `footfall`. */
  noise?: number
  /** The pilot is crouched. */
  low?: boolean
  /** Something solid stands within the animal's reach of the pilot. */
  barred?: boolean
}
export const finite = (n: number | undefined) => (n !== undefined && Number.isFinite(n) ? n : undefined)

// How far off a still, standing person can be made out in full light, m.
const eyes: Record<Species, number> = { bear: 60, moose: 60, caribou: 90, sheep: 130, fox: 55, eagle: 0, raven: 0 }

/** How loud a pilot on foot is at `pace` m/s: a crouched creep 0.2, a walk 0.55, a run 1. */
export const footfall = (pace: number) => 0.02 + 0.98 * clamp(pace / 6.6) ** 1.25
/** Light to see by from the sine of the sun's height. Animals see well at night, not as well as by day. */
export const lightFrom = (sun: number) => 0.35 + 0.65 * smooth(-0.14, 0.06, sun)

/**
 * How plainly an animal perceives the pilot right now, 0..1. Sight needs a clear line, light and
 * the animal's eyes; hearing needs noise; scent needs only air moving from one to the other.
 */
export function perceive(species: Species, distance: number, sense?: Sense) {
  if (!(distance < 300) || !eyes[species]) return 0
  const wind = sense?.wind,
    offset = sense?.offset,
    air = wind ? (finite(Math.hypot(wind.x, wind.z)) ?? 0) : 0
  const facing = finite(sense?.facing) ?? 1,
    // Grazers see nearly all the way round. A bear or a fox looks ahead.
    field = species === 'bear' || species === 'fox' ? smooth(-0.6, 0.1, facing) : smooth(-1, -0.75, facing)
  const sight =
    clamp(finite(sense?.view) ?? 1) * clamp(finite(sense?.light) ?? 1) * field * (sense?.low ? 0.55 : 1) *
    clamp(1 - distance / eyes[species])
  // Wind in the brush covers footsteps.
  const hearing = clamp(finite(sense?.noise) ?? 0) * (1 - 0.6 * smooth(3, 14, air)) * clamp(1 - distance / 75)
  // 1 when the air runs from the pilot straight to the animal.
  const downwind = wind && offset ? (finite((wind.x * offset.x + wind.z * offset.z) / (air * Math.hypot(offset.x, offset.z))) ?? 0) : 0
  const blowing = smooth(0.4, 2.5, air)
  const scent =
    blowing * smooth(0.45, 0.95, downwind) * clamp(1 - distance / 150) + (1 - blowing) * 0.4 * clamp(1 - distance / 15)
  return 1 - (1 - sight) * (1 - hearing) * (1 - scent)
}

/** Uneasy: the head comes up. */
export const uneasy = 0.15
/** Certain enough of the pilot to act on it. */
export const aware = 0.4

/** Alertness after `dt` seconds of one steady impression. It builds in a moment and fades over many seconds. */
export const settle = (alertness: number, seen: number, dt: number) =>
  seen + (alertness - seen) * Math.exp(-dt * (seen > alertness ? 4 : 0.25))
