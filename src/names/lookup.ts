import { away, type Name } from './names'

export const compass = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'] as const
const mile = 1609.344

export interface Whereabouts {
  name: Name
  /** Metres to the nearest part of it. */
  distance: number
  /** Degrees true from it to the point. */
  bearing: number
  /** For a voice: "north fork of Loon Creek" when there, "2 miles west of Loon Lake" when not. */
  text: string
  /** The same for a pencil: "2 mi W of Loon Lake". */
  note: string
}

/** The nearest named feature. Every voice and every note about a place asks here. */
export function whereabouts(names: readonly Name[], x: number, z: number): Whereabouts | undefined {
  let best: Name | undefined, near = Infinity
  for (const n of names) {
    if (n.kind === 'range') continue
    const d = away(n, x, z)
    // Names come in order of importance, so the greater of two at hand is the one people say.
    if (d < near) [best, near] = [n, d]
  }
  if (!best) return
  let from = best.shape[0], closest = Infinity
  for (const p of best.shape) {
    const d = Math.hypot(p.x - x, p.z - z)
    if (d < closest) [from, closest] = [p, d]
  }
  const bearing = (Math.atan2(x - from.x, from.z - z) * 180 / Math.PI + 360) % 360
  const said = best.said.replace(/^the /, '')
  const half = Math.round(near / mile * 2) / 2
  const way = compass[Math.round(bearing / 45) % 8]
  const text = near < 500 ? said
    : `${half <= 0.5 ? 'half a mile' : half === 1 ? '1 mile' : `${half} miles`} ${way} of ${best.said}`
  const note = near < 500 ? best.name
    : `${Math.max(0.5, half)} mi ${way.replace(/(north|south)?(east|west)?/, (_, a = '', b = '') => (a.slice(0, 1) + b.slice(0, 1)).toUpperCase())} of ${best.name}`
  return { name: best, distance: near, bearing, text, note }
}
