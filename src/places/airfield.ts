import * as T from 'three'
import { around, drivenPlots, strayed, type Pad } from '../clearings'
import { localPoint, noise, smooth, surveyAltitude } from '../land'
import { cabin, drums, type Flue } from './buildings'
import { fuelLoad, ground, tarp } from './gear'
import { block } from './loft'
import { finish as f } from './materials'
import { park, pick } from './parked'
import { pickup, runabout } from './vehicles'
import { cream, iron, timber, type Yard } from './yard'

/** Packed river gravel where wheels turn, and the darker soil under it where they turn most. */
export const packed = [0.2, 0.168, 0.128] as const

/** Lay a stretch of worn ground on the land itself, in the frame of a yard. */
export function lay(yard: Yard, points: { x: number; z: number }[], width: number, strength: number, tone: readonly [number, number, number] = packed, step = 2.4) {
  const { s } = yard, sheet = yard.stand(s.x, 0, s.z, Math.atan2(s.sin, s.cos))
  sheet.path(points, width, strength, tone, step)
  yard.adopt(sheet, surveyAltitude)
}

/** Gravel and muck that wheels have worked out past the edges of a plot, thin where they seldom go. */
export function churn(yard: Yard, tone: readonly [number, number, number], step: number) {
  const { s } = yard
  for (const plot of drivenPlots({ ...s, degrees: (Math.atan2(s.sin, s.cos) * 180) / Math.PI })) {
    const sheet = yard.stand(s.x, 0, s.z, Math.atan2(s.sin, s.cos))
    sheet.sheet(plot, 11, step, (x, z) => {
      const at = localPoint(s, x, z), inside = strayed(at.x, at.z) - around(plot, x, z)
      // The strip keeps its own edge.
      const free = Math.min(inside / 3.5, (Math.abs(x) - s.width / 2 + 3) / 3), pale = noise(at.x / 8.3 + 40, at.z / 8.3)
      const shade = 0.72 + 0.4 * pale + 0.3 * noise(at.x / 3.1, at.z / 3.1 + 70)
      return [tone[0] * shade, tone[1] * shade, tone[2] * shade * (1.06 - 0.12 * pale), Math.max(0, Math.min(1, free)) * (0.8 + 0.17 * smooth(0.2, 0.5, noise(at.x / 13, at.z / 13 + 20)))]
    })
    yard.adopt(sheet, surveyAltitude)
  }
}

/** Build something about its own origin, then stand it in the yard, turned like a strip's heading. */
export function set(shell: Yard, near: Yard, x: number, z: number, turn: number, emit: (shell: Yard, near: Yard) => void) {
  const { s } = shell, at = localPoint(s, x, z), heading = Math.atan2(s.sin, s.cos) + turn, y = s.y + ground(shell, x, z)
  const a = shell.stand(at.x, y, at.z, heading), b = near.stand(at.x, y, at.z, heading)
  emit(a, b)
  shell.adopt(a, surveyAltitude)
  near.adopt(b, surveyAltitude)
}

/** Boxes and sacks waiting for the next airplane out, on pallets. */
export function freight(near: Yard, x: number, z: number, seed: number) {
  const floor = ground(near, x, z)
  near.place(x, floor, z, 0.3 * Math.sin(seed), p => {
    for (const i of [-1, 0, 1]) p.box(0x604a39, 0.5 * i, 0.07, 0, 0.1, 0.14, 1.2, f.ply)
    for (let i = 0; i < 6; i++) p.box(0x89765e, 0, 0.16, -0.5 + i * 0.2, 1.2, 0.04, 0.14, f.ply)
    for (const [u, v, w, h, d, c, up] of [[-0.3, -0.25, 0.5, 0.42, 0.6, 0xa98458, 0], [0.26, -0.3, 0.46, 0.5, 0.5, 0x9a744a, 0], [-0.24, 0.32, 0.6, 0.36, 0.44, 0xb39061, 0], [0.32, 0.27, 0.4, 0.3, 0.5, 0x5d7280, 0], [-0.26, -0.22, 0.42, 0.3, 0.46, 0xb8996a, 0.42]])
      p.shape(c, block(w, h, d, 0.012), u, 0.18 + up + h / 2, v, f.ply)
  })
  near.solid(x, z, 1.25, 0.9, 1.25, floor)
}

/** Where the airplanes of a place stand: gravel beside its strip, a row at their ropes, a shed, fuel and a truck. */
export function airfield(shell: Yard, near: Yard, smoke: Flue[], { side: k, inner, outer, road, way, planes }: Pad) {
  const { s } = shell, out = (u: number) => k * u, slot = (i: number) => road + way * (15 + 13.2 * i), end = slot(planes)
  const seed = Math.abs(Math.round(s.x * 7 + s.z * 3)), port = s.type === 'port'
  churn(shell, packed, s.y > 80 ? 1.25 : 2)
  // Wheels have cut darker lanes in from the strip and along the row.
  for (let i = 0; i < planes; i++) {
    const z = slot(i), from = z - way * 11
    lay(shell, [0, 0.25, 0.5, 0.75, 1].map(t => ({ x: out(inner - 5 + (outer - inner - 6) * t), z: from + (z - from) * (3 * t * t - 2 * t * t * t) })), 2.6, 0.5, [0.115, 0.092, 0.066], 1.6)
  }
  for (const [i, kind] of pick(seed, planes).entries()) {
    const z = slot(i) + 0.6 * Math.sin(seed + i * 5), x = out(outer - 8 + 0.8 * Math.sin(seed * 3 + i))
    park(shell, kind, x, ground(shell, x, z), z, (k > 0 ? Math.PI : 0) + 0.07 * Math.sin(seed + i * 9))
  }
  const turn = k > 0 ? Math.PI : 0
  set(shell, near, out(outer - 3), end, turn, (a, b) => {
    const roof = { roofing: f.roof, siding: f.clad, kept: true }
    if (port) cabin(a, b, smoke, 0, 0, 0xa9b3b4, 0x8a4334, 8, 12, 'shed', false, roof)
    else cabin(a, b, smoke, 0, 0, [0x9c4836, 0x5f7f86, 0xb08a4c][seed % 3], iron, 4.2, 6, 'shed', false, roof)
  })
  // Fuel stands off by itself at the end of the row.
  const store = out(outer - 14), deep = port ? 10 : 7
  drums(shell, near, store, end + way * deep - 1, port ? 6 : 4, true)
  fuelLoad(near, store + 1.6, end + way * (deep - 1), true, ground(near, store, end))
  freight(near, out(outer - 13), end - way * 1, seed)
  if (port) {
    freight(near, out(outer - 13.4), end + way * 1.4, seed + 2)
    tarp(near, out(outer - 13.4), 1.1, end + way * 1.4, 1.5, 1.5)
  }
  set(shell, near, out(outer - 9), road + way * 4.5, turn + 1.1 + 0.3 * Math.sin(seed), (a, b) => pickup(a, b, 0, 0, seed % 3 === 1))
  set(shell, near, out(outer - 11), end + way * 4, turn - 0.6, (a, b) => runabout(b, 0, 0, false, false, a, [0x506539, 0xb3392a, 0x2f5f8f][seed % 3]))
  // The radio mast, stayed three ways.
  const x = out(outer + 1), z = end + way * (port ? 8.5 : 5), foot = ground(shell, x, z)
  shell.rod(iron, [x, foot, z], [x, foot + 8.46, z], 0.045)
  shell.solid(x, z, 0.18, 8.46, 0.18, foot, false)
  for (let i = 0; i < 4; i++) near.box(cream, x, foot + 6 + i * 0.62, z, 1.4 - i * 0.2, 0.02, 0.02)
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094
    near.rod(iron, [x, foot + 6, z], [x + 3 * Math.cos(a), foot, z + 3 * Math.sin(a)], 0.006, 0.006, 4)
    near.box(timber, x + 3 * Math.cos(a), foot + 0.1, z + 3 * Math.sin(a), 0.07, 0.4, 0.07)
  }
}
