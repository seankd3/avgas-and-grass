import * as T from 'three'
import { block, loft, rounded, type Spot } from '../loft'
import { finish as f } from '../materials'
import { black, cream, iron, sides, timber, type Yard } from '../yard'

type Hull = { length: number; beam: number; keel: number; rail: number; paint: number; bottom: number; inside: number; tile?: number }

/** A flat-sided loft, its texture laid on by position. */
function slab(rings: Spot[][], lay: (x: number, y: number, z: number) => [number, number]) {
  const geo = loft(rings).toNonIndexed(), { position: p, uv } = geo.attributes
  geo.setIndex(Array.from({ length: p.count }, (_, i) => i))
  geo.computeVertexNormals()
  for (let i = 0; i < p.count; i++) uv.setXY(i, ...lay(p.getX(i), p.getY(i), p.getZ(i)))
  return geo
}

/** A hull lofted from its bow, at +X, back to a flat transom. Open inside, with y = 0 at its keel. */
function hull(yard: Yard, { length, beam, keel, rail, paint, bottom, inside, tile = f.paint }: Hull) {
  const stations = 15
  // Half width at the chine and the rail, then the heights of keel, chine and rail.
  const section = (i: number) => {
    const t = i / (stations - 1), full = t < 0.45 ? 0.86 + 0.14 * Math.sin((t / 0.45) * Math.PI / 2) : Math.cos(((t - 0.45) / 0.55) * Math.PI / 2) ** 0.72
    const lift = Math.max(0, t - 0.55) ** 2
    return { x: (t - 0.5) * length, chine: 0.39 * beam * full * (1 - 0.35 * t), side: 0.5 * beam * full, low: keel * (lift * 5), mid: keel * (0.55 + 2.2 * lift), top: rail * (1 + 0.95 * lift) }
  }
  const strip = (color: number, ends: (s: ReturnType<typeof section>) => [[number, number], [number, number]], finish: number, k: number) => {
    const at: number[] = [], uv: number[] = [], index: number[] = []
    for (let i = 0; i < stations; i++) {
      const s = section(i), [[a, b], [c, d]] = ends(s), t = i / (stations - 1)
      at.push(s.x, b, k * a, s.x, d, k * c)
      uv.push(t, 0, t, 1)
      if (!i) continue
      const n = 2 * i
      index.push(...k > 0 ? [n - 2, n, n + 1, n - 2, n + 1, n - 1] : [n - 2, n + 1, n, n - 2, n - 1, n + 1])
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(at, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setIndex(index)
    geo.computeVertexNormals()
    yard.shape(color, geo, 0, 0, 0, finish)
  }
  for (const k of sides) {
    strip(bottom, s => [[0, s.low], [s.chine, s.mid]], f.paint, k)
    strip(paint, s => [[s.chine, s.mid], [s.side, s.top]], tile, k)
    strip(inside, s => [[Math.max(0, s.side - 0.03), s.top], [Math.max(0, s.chine - 0.04), s.mid + 0.09]], f.paint, k)
    strip(inside, s => [[Math.max(0, s.chine - 0.04), s.mid + 0.09], [0, s.mid + 0.08]], f.alloy, k)
  }
  const s = section(0)
  yard.shape(paint, slab([-0.03, 0.03].map((x): Spot[] => [[s.x + x, s.mid, -s.chine], [s.x + x, s.top + 0.01, -s.side], [s.x + x, s.top + 0.01, s.side], [s.x + x, s.mid, s.chine]]),
    (_x, y, z) => [z / (2 * s.side) + 0.5, (y - s.mid) / (s.top + 0.01 - s.mid)]), 0, 0, 0, tile)
  yard.box(bottom, s.x + 0.01, s.mid / 2 + 0.02, 0, 0.05, s.mid * 0.8, 1.3 * s.chine, f.paint)
  // The rail bends with the side.
  for (const k of sides) for (let i = 1; i < stations; i++) {
    const a = section(i - 1), b = section(i)
    yard.rod(timber, [a.x, a.top, k * a.side], [b.x, b.top, k * b.side], 0.035, 0.035, 5)
  }
  /** The lining at x: its foot and its rail, as [half width, height]. */
  const lining = (x: number) => {
    const t = Math.min(stations - 1.001, Math.max(0, (x / length + 0.5) * (stations - 1))), i = Math.floor(t), a = section(i), b = section(i + 1)
    const [chine, side, mid, top] = (['chine', 'side', 'mid', 'top'] as const).map(k => a[k] + (b[k] - a[k]) * (t - i))
    return { foot: [Math.max(0, chine - 0.04), mid + 0.09], rail: [Math.max(0, side - 0.03), top] } as const
  }
  /** Half the room between the linings at x and height y. */
  const room = (x: number, y: number) => {
    const { foot, rail } = lining(x)
    return foot[0] + (rail[0] - foot[0]) * Math.min(1, (y - foot[1]) / (rail[1] - foot[1]))
  }
  return { section, lining, room }
}
type Shape = ReturnType<typeof hull>

/** Timber laid level from side to side and cut to the hull: a bench of one plank across, or a deck of planks fore and aft. */
function planks(yard: Yard, color: number, { room }: Shape, from: number, to: number, y: number, thick: number, deck = false) {
  const steps = deck ? Math.ceil((to - from) / 0.35) : 1
  const wide = 2 * room(from, y) + 0.02
  yard.shape(color, slab(Array.from({ length: steps + 1 }, (_, i): Spot[] => {
    const x = from + ((to - from) * i) / steps, foot = room(x, y - thick) + 0.01, head = room(x, y) + 0.01
    return [[x, y - thick, -foot], [x, y, -head], [x, y, head], [x, y - thick, foot]]
  }), (x, _y, z) => {
    const along = (x - from) / (to - from), across = z / wide + 0.5
    // A bench wears one board of the panel, clear of its joints.
    return deck ? [along, across] : [0.05 + 0.5 * across, 0.79 + 0.034 * along]
  }), 0, 0, 0, f.boards)
}

/** A forty-horse outboard clamped to a transom whose top is at (x, h), run aft of it along -X and tipped a little up. */
function outboard(shell: Yard, near: Yard, x: number, h: number) {
  const tip = -0.2, at = (u: number, v: number, w: number): Spot => [x + u * Math.cos(tip) - v * Math.sin(tip), h + u * Math.sin(tip) + v * Math.cos(tip), w]
  // Cowl moulded in one piece, narrower to the back and drawn in under its rim.
  shell.shape(0x22252a, loft(([[0.1, 0.27, 0.22, 0.1], [0.14, 0.33, 0.27, 0.12], [0.36, 0.38, 0.29, 0.13], [0.45, 0.35, 0.27, 0.12], [0.51, 0.25, 0.18, 0.08], [0.525, 0.12, 0.08, 0.035]] as const)
    .map(([v, long, wide, r]) => rounded(wide, long, r).map(([w, u]) => at(-0.16 + u, v, w)))), 0, 0, 0, f.body)
  near.shape(0xd8d4c4, loft([0.2, 0.235].map(v => rounded(0.296, 0.386, 0.13).map(([w, u]) => at(-0.16 + u, v, w)))), 0, 0, 0, f.body)
  near.shape(0x3b3f43, loft(([[0.1, 0.2, 0.17], [-0.05, 0.15, 0.1], [-0.42, 0.13, 0.075], [-0.62, 0.2, 0.05], [-0.72, 0.17, 0.04]] as const)
    .map(([v, long, wide]) => rounded(wide, long, wide / 2.2).map(([w, u]) => at(-0.17 + u, v, w)))), 0, 0, 0, f.body)
  // Gearcase, cavitation plate, skeg and three blades.
  near.shape(0x3b3f43, loft(([[0.0, 0.02], [-0.03, 0.045], [-0.2, 0.05], [-0.34, 0.035]] as const).map(([u, r]) => rounded(2 * r, 2 * r, r).map(([w, v]) => at(u - 0.02, -0.62 + v, w)))), 0, 0, 0, f.body)
  near.shape(0x3b3f43, loft([-0.445, -0.455].map(v => ([[0, 0.05], [-0.16, 0.1], [-0.34, 0.09], [-0.34, -0.09], [-0.16, -0.1], [0, -0.05]] as const).map(([u, w]) => at(u, v, w)))), 0, 0, 0, f.body)
  for (let i = 0; i < 3; i++) {
    const t = (i * 2 * Math.PI) / 3
    near.shape(0x8b8c87, loft([0.03, 0.08, 0.13].map((r, j): Spot[] => [[-1, -1], [1, 1], [1, 1.2], [-1, -0.8]].map(([c, d]) => {
      const c2 = c * [0.03, 0.055, 0.03][j], a = t + c2 / r * 0.8
      return at(-0.37 + d * 0.018, -0.62 + r * Math.cos(a), r * Math.sin(a))
    }))), 0, 0, 0, f.alloy)
  }
  for (const k of sides) near.box(iron, x - 0.02, h - 0.08, k * 0.09, 0.14, 0.24, 0.025)
  near.rod(iron, at(0, 0.12, 0), at(0.42, 0.2, 0), 0.018)
  near.rod(black, at(0.4, 0.196, 0), at(0.56, 0.23, 0), 0.026)
}

/** An open river or harbour skiff with its motor tipped up. */
export function skiff(shell: Yard, near: Yard, seed: number) {
  const paint = [0xb7c0c1, 0x4f8a78, 0xd9dcd6, 0x3f76a3, 0xc9543a][seed % 5]
  const boat = hull(shell, { length: 4.7, beam: 1.62, keel: 0.2, rail: 0.68, paint, bottom: [0x8d9797, 0x8f3327][seed % 2], inside: 0x9aa09c, tile: seed % 5 === 0 ? f.alloy : f.body })
  for (const x of [-1.45, -0.1, 1.05]) planks(near, timber, boat, x - 0.15, x + 0.15, 0.492, 0.045)
  outboard(shell, near, -2.36, 0.68)
  near.shape(0xb8452f, block(0.36, 0.24, 0.26, 0.05), -1.85, 0.32, 0.36, f.body)
  near.rod(black, [-1.85, 0.43, 0.36], [-1.85, 0.48, 0.36], 0.03)
  near.shape(black, new T.TubeGeometry(new T.CatmullRomCurve3([[-1.85, 0.48, 0.36], [-2.05, 0.42, 0.3], [-2.2, 0.55, 0.16], [-2.42, 0.8, 0.05]].map(p => new T.Vector3(...p))), 12, 0.011, 5), 0, 0, 0)
  // Frames pressed across the floor and up the sides.
  for (const x of [-1.8, -1.1, -0.4, 0.3, 0.9]) {
    const { foot, rail } = boat.lining(x)
    near.box(0x8d938f, x, foot[1] + 0.008, 0, 0.035, 0.03, 2 * foot[0] - 0.02)
    for (const k of sides) near.rod(0x8d938f, [x, foot[1], k * (foot[0] - 0.01)], [x, rail[1] - 0.06, k * (rail[0] - 0.02)], 0.015, 0.015, 5)
  }
  for (const k of sides) near.rod(0xb99a6c, [-1.2, 0.56, k * 0.48], [1.2, 0.58, k * 0.3], 0.022)
}

/** A nine metre gillnetter: wheelhouse forward, net reel and mast behind. */
export function gillnetter(shell: Yard, near: Yard, seed: number) {
  const paint = [0xf1efe7, 0x3f6f98, 0xf1efe7, 0x2f6a5a, 0xf1efe7][seed % 5], house = [0xf4f2ea, 0xe6dcc0][seed % 2]
  const boat = hull(shell, { length: 9.4, beam: 3, keel: 0.5, rail: 1.5, paint, bottom: 0x8f3327, inside: 0xb7b3a6 })
  const { section: at } = boat, stripe = [0xb23a2c, 0xf1efe7, 0x2f6187, 0xe0a83c, 0x2f6a5a][seed % 5]
  for (const k of sides) for (let i = 1; i < 15; i++) {
    const a = at(i - 1), b = at(i)
    shell.rod(stripe, [a.x, a.top - 0.16, k * a.side], [b.x, b.top - 0.16, k * b.side], 0.045, 0.045, 5, f.paint)
  }
  // A working deck aft, and a higher one forward that the house stands on.
  planks(shell, 0x9c8f7a, boat, -4.6, 0.12, 1.01, 0.06, true)
  planks(shell, house, boat, 0.1, 0.16, 1.45, 0.47)
  planks(shell, 0x9c8f7a, boat, 0.1, 4.4, 1.47, 0.05, true)
  shell.box(house, 1.35, 2.25, 0, 2.5, 1.59, 1.9, f.paint)
  shell.box(stripe, 1.35, 3.09, 0, 2.9, 0.1, 2.2, f.paint)
  shell.box(house, 2.95, 1.69, 0, 1, 0.47, 2 * boat.room(3.45, 1.46) - 0.1, f.paint)
  shell.box(0x9fb6c4, 2.62, 2.42, 0, 0.03, 0.55, 1.6, f.glass)
  for (const k of sides) for (const x of [0.8, 1.85]) shell.box(0x9fb6c4, x, 2.42, k * 0.96, 0.7, 0.5, 0.03, f.glass)
  // A plank door with two sunk panels.
  near.box(0x4b3323, 0.085, 1.95, 0.35, 0.03, 1.75, 0.66, f.beam)
  for (const k of sides) near.box(0x6a4a33, 0.065, 1.95, 0.35 + k * 0.285, 0.03, 1.75, 0.09, f.beam)
  for (const y of [1.13, 1.88, 2.77]) near.box(0x6a4a33, 0.066, y, 0.35, 0.028, 0.11, 0.5, f.beam)
  near.shape(iron, new T.SphereGeometry(0.03, 7, 5), 0.03, 1.86, 0.6)
  shell.rod(0xd8dad4, [0.4, 3.1, 0], [0.4, 6.3, 0], 0.055, 0.035, 6)
  shell.rod(0xd8dad4, [0.35, 3.4, 0], [-3.2, 4.4, 0], 0.045, 0.03, 6)
  const [out, high] = boat.lining(-3.9).rail
  for (const k of sides) near.rod(black, [0.4, 6.2, 0], [-3.9, high, k * out], 0.009, 0.009, 3)
  near.rod(black, [0.4, 6.2, 0], [4.65, boat.lining(4.65).rail[1], 0], 0.009, 0.009, 3)
  // The net, wound on its reel.
  shell.rod(seed % 2 ? 0x3f7564 : 0x4c7f93, [-2.5, 1.75, -0.8], [-2.5, 1.75, 0.8], 0.55, 0.55, 12, f.cloth)
  for (const k of sides) {
    shell.rod(iron, [-2.5, 1.75, k * 0.8], [-2.5, 1.75, k * 0.86], 0.72, 0.72, 14)
    near.box(iron, -2.5, 1.35, k * 0.95, 0.12, 0.8, 0.08)
  }
  for (let i = 0; i < 5; i++) near.shape(i % 2 ? 0xe06a2c : 0xf0ede2, new T.SphereGeometry(0.17, 8, 6), -1.2 - 0.32 * i, 1.16, 0.85)
  near.shape(0xe06a2c, new T.SphereGeometry(0.26, 9, 7), -0.7, 1.55, -1.5)
}

/** A round mooring buoy, half sunk. */
export function buoy(shell: Yard) {
  shell.shape(0xe2582a, new T.SphereGeometry(0.36, 10, 7), 0, 0.08, 0)
}
