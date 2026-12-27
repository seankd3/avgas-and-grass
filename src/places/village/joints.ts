import { random } from '../../land'
import { finish as f } from '../materials'
import { splitLogs } from '../gear'
import type { Point } from '../solid'
import { iron, sides, timber, type Yard } from '../yard'
import { footings } from './ground'
import type { Look } from './look'
import { mix, type Land } from './site'

export type AdditionKind = 'porch' | 'lean-to' | 'shed'
/** Joined to a wall at a joint. In the building's own frame, facing out along `heading`. */
export type Addition = Point & { kind: AdditionKind; heading: number; span: number; seed: number }
type Joint = Point & { heading: number; span: number; options: [AdditionKind | undefined, number][] }
type Body = { kind: string; depth: number; width: number; seed: number }

const most = 2
export const reachOf = (a: Pick<Addition, 'kind'>) => ({ porch: 2.05, 'lean-to': 1.75, shed: 2.35 })[a.kind]

/**
 * Where something can be built onto a cabin without covering its door, its
 * steps or the power service on its south corner. Every joint may stay empty.
 */
export function joints({ kind, depth, width }: Body): Joint[] {
  const half = width / 2, entry = kind === 'house' ? 1.4 : 1, side = depth - 1.8
  const front = half - entry
  const out: Joint[] = [
    { x: -depth / 2, z: 0, heading: Math.PI, span: Math.min(4.2, width - 0.8), options: [[undefined, 3], ['shed', 4], ['lean-to', 2]] },
    ...sides.map((k): Joint => ({
      x: -0.6, z: k * half, heading: k * Math.PI / 2, span: Math.min(4.2, side), options: [[undefined, 5], ['lean-to', 3]],
    })),
  ]
  if (front > 1.8 && kind !== 'shed' && kind !== 'log')
    out.push({ x: depth / 2, z: entry + Math.min(4.5, front) / 2, heading: 0, span: Math.min(4.5, front) - 0.1, options: [[undefined, 4], ['porch', 5]] })
  return out
}

/** One seeded draw at each joint, so changing one never changes the others. */
export function chooseAdditions(body: Body): Addition[] {
  const out: Addition[] = []
  joints(body).forEach(({ options, ...joint }, i) => {
    if (out.length === most) return
    const seed = mix(body.seed, i + 1)
    let roll = (seed / 2 ** 32) * options.reduce((sum, [, weight]) => sum + weight, 0)
    for (const [kind, weight] of options) {
      roll -= weight
      if (roll >= 0) continue
      if (kind) out.push({ ...joint, kind, seed })
      return
    }
  })
  return out
}

/** Build an addition. Both yards stand at its joint: x runs out from the wall and y is the house sill. */
export function buildAddition(shell: Yard, near: Yard, a: Addition, { wall, roof, siding, roofing }: Look, land: Land, at: (u: number, v: number) => Point) {
  const reach = reachOf(a), half = a.span / 2, edge = reach - 0.09
  const posts = sides.map((k): [number, number] => [edge, k * (half - 0.09)])
  footings(shell, posts, 0.14, land, at)
  const low = Math.min(...[0, reach].flatMap(u => sides.map(k => {
    const p = at(u, k * half)
    return land.ground(p.x, p.z)
  }))) - shell.s.y - 0.1
  if (a.kind === 'porch') {
    const floor = 0.62
    shell.box(0x82715d, reach / 2, floor - 0.05, 0, reach, 0.1, a.span, f.porch)
    shell.solid(reach / 2, 0, reach, floor - low, a.span, low, false)
    for (const [u, v] of posts) shell.box(timber, u, 1.3, v, 0.1, 2.6, 0.1, f.boards)
    shell.box(roof, reach / 2, 2.67, 0, reach + 0.3, 0.07, a.span + 0.2, roofing).rotation.z = -0.11
    for (const h of [0.5, 0.95]) {
      near.box(timber, edge, floor + h, 0, 0.05, 0.09, a.span - 0.1)
      for (const k of sides) near.box(timber, reach / 2, floor + h, k * (half - 0.09), reach - 0.1, 0.09, 0.05)
    }
    shell.solid(edge, 0, 0.12, 1, a.span, floor, false)
    for (const k of sides) shell.solid(reach / 2, k * (half - 0.07), reach, 1, 0.12, floor, false)
    return
  }
  const top = 2.75, eave = a.kind === 'shed' ? 2.15 : 2.25, pitch = Math.atan2(top - eave, reach)
  shell.box(roof, reach / 2 + 0.08, (top + eave) / 2 + 0.05, 0, (reach + 0.3) / Math.cos(pitch), 0.09, a.span + 0.3, roofing).rotation.z = -pitch
  if (a.kind === 'shed') {
    shell.box(wall, edge, eave / 2, 0, 0.08, eave, a.span, siding)
    for (const k of sides) shell.box(wall, reach / 2, eave / 2, k * (half - 0.04), reach, eave, 0.08, siding)
    // Skirt boards close the gap down to falling ground.
    if (low < -0.12) shell.box(0x5b4637, edge, low / 2, 0, 0.05, -low, a.span, f.boards)
    near.box(0x4c5a52, edge + 0.05, 0.98, -half * 0.3, 0.05, 1.86, 0.86, f.boards)
    near.box(iron, edge + 0.085, 1, -half * 0.3 + 0.33, 0.03, 0.16, 0.04)
    for (const h of [0.45, 1.5]) near.box(iron, edge + 0.082, h, -half * 0.3 - 0.27, 0.02, 0.05, 0.3)
  } else {
    for (const [u, v] of posts) shell.box(timber, u, eave / 2, v, 0.12, eave, 0.12, f.boards)
    near.box(timber, edge, eave - 0.06, 0, 0.09, 0.14, a.span)
    shell.box(0x67503c, reach / 2, 0.02, 0, reach, 0.12, a.span, f.boards)
    const rng = random(a.seed), n = Math.max(1, Math.floor((a.span - 0.3) / 1.95))
    for (let i = 0; i < n; i++) if (i === 0 || rng() < 0.7)
      near.place(0.62, 0.08, (i - (n - 1) / 2) * 1.95, 0, p => splitLogs(p, 0, 0))
  }
  shell.solid(reach / 2, 0, reach, top + 0.1 - low, a.span, low, false)
}
