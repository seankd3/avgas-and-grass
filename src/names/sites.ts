import { awayLayout, homeLayout } from '../career/office'
import { placesFrom } from '../career/places'
import { strips } from '../land'
import { camp, markers } from '../places/destinations'
import { Yard } from '../places/yard'
import type { Obstacle } from '../world'
import type { Site } from './usable'

/** Every surveyed field with its buildings, and where the work goes on foot. */
export function sites(): Site[] {
  const fields = strips.filter(s => !s.staked)
  const places = placesFrom(fields)
  return fields.map((strip, i) => {
    const obstacles: Obstacle[] = [], shell = new Yard(strip, obstacles), near = new Yard(strip, obstacles)
    markers(shell)
    camp(shell, near, [])
    const home = places[i].home ? homeLayout(places[i]) : undefined, layout = home ?? awayLayout(places[i])
    return {
      strip, obstacles,
      stops: [
        { what: 'the freight pad', ...layout.pad(0) },
        { what: 'the fuel', ...layout.fuel },
        ...(home ? [{ what: 'the office', ...home.office }] : []),
        ...[...shell.doors, ...near.doors].map((d, k) => ({ what: `door ${k + 1}`, ...d })),
      ],
    }
  })
}
