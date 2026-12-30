import type { Species } from './behavior'

// What the pilot has killed, kept with the career. Animals are grown from a seed each time their
// ground comes near, so a death is remembered by the ground's cell and the animal's place in it.
export type Kill = {
  /** Cell and index within it. */
  i: number
  j: number
  k: number
  species: Species
  x: number
  z: number
  yaw: number
  scale: number
  nerve: number
  /** Career day it died. */
  day: number
}
/** Days a carcass lies before the bears and ravens have finished it. */
export const carcassDays = 12
/** Days before another animal takes over the ground. */
export const vacantDays = 60
const most = 300

export function remember(kills: Kill[], kill: Kill) {
  kills.push(kill)
  if (kills.length > most) kills.splice(0, kills.length - most)
}
/** Forget the kills whose ground has been taken over. */
export function expire(kills: Kill[], day: number) {
  for (let n = kills.length - 1; n >= 0; n--) if (day - kills[n].day > vacantDays) kills.splice(n, 1)
}

const species = ['bear', 'moose', 'caribou', 'sheep', 'fox', 'eagle', 'raven']
const numbers = ['i', 'j', 'k', 'x', 'z', 'yaw', 'scale', 'nerve', 'day'] as const
/** The kills in a save, dropping any that do not read. */
export function readKills(saved: unknown): Kill[] {
  if (!Array.isArray(saved)) return []
  return saved
    .filter((s): s is Kill => !!s && species.includes(s.species) && numbers.every((n) => Number.isFinite(s[n])))
    .slice(-most)
}
