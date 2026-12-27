import * as T from 'three'
import { finish as f } from '../materials'
import { black, cream, iron, sides, timber, type Yard } from '../yard'

type Hull = { length: number; beam: number; keel: number; rail: number; paint: number; bottom: number; inside: number; tile?: number }

/** A hull lofted from its bow, at +X, back to a flat transom. Open inside, with y = 0 at its keel. */
function hull(yard: Yard, { length, beam, keel, rail, paint, bottom, inside, tile = f.paint }: Hull) {
  const stations = 9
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
    strip(inside, s => [[Math.max(0, s.side - 0.05), s.top], [Math.max(0, s.chine - 0.04), s.mid + 0.04]], f.paint, k)
    strip(inside, s => [[Math.max(0, s.chine - 0.04), s.mid + 0.04], [0, s.mid + 0.03]], f.boards, k)
  }
  const s = section(0)
  yard.box(paint, s.x, (s.mid + s.top) / 2, 0, 0.06, s.top - s.mid + 0.02, 2 * s.side - 0.02, tile)
  yard.box(bottom, s.x + 0.01, s.mid / 2 + 0.02, 0, 0.05, s.mid * 0.8, 1.3 * s.chine, f.paint)
  // The rail bends with the side.
  for (const k of sides) for (let i = 1; i < stations; i++) {
    const a = section(i - 1), b = section(i)
    yard.rod(timber, [a.x, a.top, k * a.side], [b.x, b.top, k * b.side], 0.035, 0.035, 5)
  }
  return section
}

/** An open river or harbour skiff with its motor tipped up. */
export function skiff(shell: Yard, near: Yard, seed: number) {
  const paint = [0xb7c0c1, 0x4f8a78, 0xd9dcd6, 0x3f76a3, 0xc9543a][seed % 5]
  hull(shell, { length: 4.7, beam: 1.62, keel: 0.2, rail: 0.68, paint, bottom: [0x8d9797, 0x8f3327][seed % 2], inside: 0x9aa09c, tile: seed % 5 === 0 ? f.tin : f.paint })
  for (const x of [-1.45, -0.1, 1.05]) near.box(timber, x, 0.47, 0, 0.3, 0.045, x > 1 ? 1.16 : 1.4, f.boards)
  shell.box(black, -2.52, 0.95, 0, 0.36, 0.46, 0.32, f.paint)
  near.box(iron, -2.5, 0.5, 0, 0.12, 0.62, 0.15)
  near.box(cream, -2.5, 1.0, 0, 0.29, 0.06, 0.33)
  near.rod(0xb8452f, [-1.9, 0.16, 0.38], [-1.9, 0.5, 0.38], 0.15, 0.15, 10, f.paint)
  for (const k of sides) near.rod(0xb99a6c, [-1.2, 0.56, k * 0.48], [1.2, 0.58, k * 0.3], 0.022)
}

/** A nine metre gillnetter: wheelhouse forward, net reel and mast behind. */
export function gillnetter(shell: Yard, near: Yard, seed: number) {
  const paint = [0xf1efe7, 0x3f6f98, 0xf1efe7, 0x2f6a5a, 0xf1efe7][seed % 5], house = [0xf4f2ea, 0xe6dcc0][seed % 2]
  const at = hull(shell, { length: 9.4, beam: 3, keel: 0.5, rail: 1.5, paint, bottom: 0x8f3327, inside: 0xb7b3a6 })
  const stripe = [0xb23a2c, 0xf1efe7, 0x2f6187, 0xe0a83c, 0x2f6a5a][seed % 5]
  for (const k of sides) for (let i = 1; i < 9; i++) {
    const a = at(i - 1), b = at(i)
    shell.rod(stripe, [a.x, a.top - 0.16, k * a.side], [b.x, b.top - 0.16, k * b.side], 0.045, 0.045, 5, f.paint)
  }
  shell.box(0x9c8f7a, -0.6, 0.98, 0, 7, 0.06, 2.3, f.boards)
  shell.box(house, 1.35, 2.02, 0, 2.5, 2.05, 1.9, f.paint)
  shell.box(stripe, 1.35, 3.09, 0, 2.9, 0.1, 2.2, f.paint)
  shell.box(house, 2.95, 1.55, 0, 1, 0.75, 1.5, f.paint)
  shell.box(0x9fb6c4, 2.62, 2.42, 0, 0.03, 0.55, 1.6, f.curtain)
  for (const k of sides) for (const x of [0.8, 1.85]) shell.box(0x9fb6c4, x, 2.42, k * 0.96, 0.7, 0.5, 0.03, f.curtain)
  near.box(0x6a4a33, 0.08, 1.95, 0.35, 0.05, 1.75, 0.66, f.boards)
  shell.rod(0xd8dad4, [0.4, 3.1, 0], [0.4, 6.3, 0], 0.055, 0.035, 6)
  shell.rod(0xd8dad4, [0.35, 3.4, 0], [-3.2, 4.4, 0], 0.045, 0.03, 6)
  for (const k of sides) near.rod(black, [0.4, 6.2, 0], [-3.9, 1.6, k * 1.15], 0.009, 0.009, 3)
  near.rod(black, [0.4, 6.2, 0], [4.4, 2.1, 0], 0.009, 0.009, 3)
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
