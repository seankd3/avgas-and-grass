// Saved positions belong to the survey they were taken on. When the land under a career changes,
// everything out in the field is set down somewhere it can stand: money, jobs, freight, fuel and
// what was built all carry over. Strips the new land has no room for are kept, and staked again
// if a later survey allows them.
import { onMap, worldId } from '../build/extent'
import { bayFloor } from '../build/outfit'
import { gradeSite, type Ground } from '../build/strips'
import { strips } from '../land'
import { hangarBay } from '../places/hangar'
import { contact } from '../wilderness/water'
import type { CareerState } from './model'
import { beside, type Place } from './places'

export interface Land {
  places: Place[]
  altitude: (x: number, z: number) => number
  pad: (place: Place, n: number) => { x: number; z: number }
  water?: Ground['water']
  surveyed?: Ground['strips'] // the world's own strips by default
}

/** Fits the career to this survey and says what had to move, for the player. */
export function resurvey(state: CareerState, land: Land): string[] {
  if (state.world === worldId) return []
  state.world = worldId
  const { places, altitude } = land
  const base = places[0]
  const at = (id: string) => places.find((p) => p.id === id)
  const depth = (x: number, z: number) => {
    const y = altitude(x, z)
    if (land.water) return land.water(x, z, y).depth
    const c = contact(x, z, undefined, y)
    return c.top - c.bed
  }
  const dry = (x: number, z: number) => onMap(x, z) && altitude(x, z) > 0.1 && depth(x, z) < 0.05
  const moved: string[] = []

  if (state.parked) {
    delete state.parked
    moved.push(`N72AK is parked at ${base.name}.`)
  }

  // A place the survey no longer has is stood in for by home.
  state.board = state.board.filter((j) => at(j.from) && at(j.to))
  for (const { job } of state.active) {
    if (!at(job.from)) job.from = base.id
    if (!at(job.to)) job.to = base.id
    for (const c of job.cargo) if (c.drop && !at(c.drop)) c.drop = base.id
    if (job.circuit)
      for (const [k, id] of Object.entries(job.circuit)) if (!at(id)) (job.circuit as Record<string, string>)[k] = base.id
    if (!job.search) continue
    const near = at(job.search.near) ?? base
    job.search.near = near.id
    if (!dry(job.search.x, job.search.z)) Object.assign(job.search, beside(near, 30, 0))
  }

  // Freight on the ground goes back to the pad it is picked up from.
  const pads = new Map<string, number>()
  for (const c of Object.values(state.cargo)) {
    if (!['pad', 'ground', 'following'].includes(c.at)) continue
    const job = state.active.find((a) => a.job.id === c.spec.job)?.job
    const place = (job && at(job.from)) ?? base
    const n = pads.get(place.id) ?? 0
    pads.set(place.id, n + 1)
    Object.assign(c, land.pad(place, n), { at: c.at === 'following' ? 'ground' : c.at })
  }

  const indoors = bayFloor({ ...base, cos: Math.cos(base.heading), sin: Math.sin(base.heading) }, hangarBay, 0)
  let towed = 0
  state.builds = state.builds.map((b) => {
    let { x, z } = b.pose
    if (!dry(x, z)) {
      ;({ x, z } = beside(base, 14 + (towed % 3) * 9, (Math.floor(towed / 3) - 4) * 9))
      towed++
    }
    return { ...b, pose: { ...b.pose, x, z, y: altitude(x, z) + (indoors({ x, z }) ? hangarBay.floor : 0) } }
  })
  if (towed) moved.push(`${towed === 1 ? 'One build was' : `${towed} builds were`} brought in beside the strip.`)

  const surveyed = land.surveyed ?? strips.filter((s) => !s.staked)
  const waiting = state.strandedStrips ?? []
  const kept: typeof waiting = [], stranded: typeof waiting = []
  for (const s of [...state.customStrips, ...waiting]) {
    const site = onMap(s.x, s.z)
      ? gradeSite(s.x, s.z, s.heading, { altitude, water: land.water, strips: surveyed }, s.lengthM, s.widthM) : undefined
    if (site?.ok) kept.push({ ...s, y: site.strip.y, surface: site.strip.surface })
    else stranded.push(s)
  }
  const lost = state.customStrips.filter((s) => stranded.includes(s))
  if (lost.length) moved.push(`${lost.map((s) => s.name).join(', ')} no longer ${lost.length === 1 ? 'has' : 'have'} ground fit to land on.`)
  state.customStrips = kept
  if (stranded.length) state.strandedStrips = stranded
  else delete state.strandedStrips
  return moved
}
