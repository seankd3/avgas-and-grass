import * as T from 'three'
import { random } from '../../land'
import { finish as f } from '../materials'
import { splitLogs } from '../gear'
import { sprig } from '../loft'
import { corners, overlap, type Point } from '../solid'
import { black, cream, iron, red, sides, timber, type Yard } from '../yard'
import type { Climate, Look } from './look'
import { footprint, propSize, type Building, type Lot, type Village } from './plan'
import { mix, type Land } from './site'

// What people leave about a house. None of it is solid: every piece is low, or hugs a wall that is.

type Emit = (yard: Yard, rng: () => number) => void
/** Each leans on a wall at x = 0 and reaches out along +X from it, on ground at y = 0. */
const leaning: Record<string, Emit> = {
  crates(y, rng) {
    for (let i = 0; i < 3; i++) {
      const h = i < 2 ? 0.2 : 0.58, c = [0x9a7a52, 0x557f92, 0xb8a27c][Math.floor(rng() * 3)]
      y.box(c, 0.3, h, i < 2 ? (i - 0.5) * 0.66 : 0.1, 0.44, 0.38, 0.6, f.boards).rotation.y = (rng() - 0.5) * 0.2
    }
  },
  // Propane, tall white bottles chained to the wall.
  gas(y) {
    for (const k of sides) {
      y.rod(0xe9e8e0, [0.24, 0.04, k * 0.21], [0.24, 1.05, k * 0.21], 0.18, 0.18, 12, f.paint)
      y.rod(0xe9e8e0, [0.24, 1.05, k * 0.21], [0.24, 1.17, k * 0.21], 0.18, 0.08, 12, f.paint)
      y.rod(iron, [0.24, 1.17, k * 0.21], [0.24, 1.28, k * 0.21], 0.07, 0.07, 8)
    }
    y.box(iron, 0.42, 0.75, 0, 0.012, 0.03, 0.84)
  },
  buckets(y, rng) {
    for (let i = 0; i < 4; i++) {
      const z = -0.6 + i * 0.36, x = 0.2 + rng() * 0.16, h = 0.32 + rng() * 0.05
      y.rod([0xe8e4d8, 0x3f76a3, 0xd9643a, 0x5b6b62][Math.floor(rng() * 4)], [x, 0, z], [x, h, z], 0.12, 0.15, 10)
      y.rod(black, [x, h - 0.012, z], [x, h + 0.002, z], 0.13, 0.13, 10)
    }
  },
  tyres(y, rng) {
    const n = 2 + Math.floor(rng() * 3)
    for (let i = 0; i < n; i++) {
      const ring = new T.TorusGeometry(0.25, 0.095, 6, 14)
      ring.rotateX(Math.PI / 2)
      y.shape(0x2b2a2a, ring, 0.37 + rng() * 0.06, 0.1 + i * 0.185, rng() * 0.08, f.rubber)
    }
  },
  barrel(y, rng) {
    const c = [0x3b6c94, 0x8f4a30, 0x55625a][Math.floor(rng() * 3)]
    y.rod(c, [0.34, 0, 0], [0.34, 0.88, 0], 0.29, 0.29, 14, rng() < 0.5 ? f.rust : f.paint)
    for (const h of [0.29, 0.58, 0.87]) y.rod(c, [0.34, h, 0], [0.34, h + 0.018, 0], 0.303, 0.303, 14)
    y.rod(0x1f2a2e, [0.34, 0.885, 0], [0.34, 0.892, 0], 0.25, 0.25, 14)
  },
  // Crab and shrimp pots, netted over welded hoops.
  pots(y, rng) {
    for (let i = 0; i < 4; i++) {
      const h = Math.floor(i / 2) * 0.36, z = (i % 2 - 0.5) * 0.86 + (rng() - 0.5) * 0.06, c = i % 3 ? 0x3c4a45 : 0x7a4a34
      for (const t of [0.02, 0.33]) for (const k of sides) {
        y.box(c, 0.4 + k * 0.36, h + t, z, 0.03, 0.03, 0.75)
        y.box(c, 0.4, h + t, z + k * 0.36, 0.75, 0.03, 0.03)
      }
      for (const k of sides) for (const j of sides) y.box(c, 0.4 + k * 0.36, h + 0.17, z + j * 0.36, 0.03, 0.32, 0.03)
      for (let j = -2; j <= 2; j++) {
        y.box(0x86795c, 0.77, h + 0.17, z + j * 0.13, 0.008, 0.31, 0.01)
        y.box(0x86795c, 0.4, h + 0.34, z + j * 0.13, 0.72, 0.008, 0.01)
      }
    }
    y.shape(0xe2682c, new T.SphereGeometry(0.15, 8, 6), 0.4, 0.86, 0.35)
  },
  // A heap of web with its cork line on top.
  web(y, rng) {
    const heap = new T.SphereGeometry(1, 11, 6, 0, Math.PI * 2, 0, Math.PI / 2), p = heap.attributes.position
    for (let i = 0; i < p.count; i++) {
      const k = 1 + 0.17 * Math.sin(p.getX(i) * 9 + p.getZ(i) * 7) * (1 - p.getY(i) * 0.4)
      p.setXYZ(i, p.getX(i) * 0.5 * k, p.getY(i) * 0.42 * k, p.getZ(i) * 0.78 * k)
    }
    heap.computeVertexNormals()
    y.shape(rng() < 0.5 ? 0x4b7a6a : 0x5a6f78, heap, 0.5, 0, 0, f.cloth)
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7, r = 0.42 - i * 0.02
      y.shape(i % 3 ? 0xf0ece0 : 0xe2682c, new T.SphereGeometry(0.065, 6, 5), 0.5 + 0.8 * r * Math.cos(a), 0.29 + i * 0.013, 1.3 * r * Math.sin(a))
    }
  },
  // Floats hung in a bunch from a nail.
  floats(y, rng) {
    for (let i = 0; i < 6; i++) {
      const h = 1.95 - i * 0.2, c = [0xe2682c, 0xf0ece0, 0x3f76a3, 0xe0b43c][Math.floor(rng() * 4)]
      y.shape(c, new T.SphereGeometry(0.12, 8, 6), 0.14, h, (rng() - 0.5) * 0.26)
    }
    y.rod(0xb19c75, [0.05, 2.12, 0], [0.12, 0.9, 0], 0.012, 0.012, 4)
  },
  // Spade, axe and rake.
  tools(y) {
    for (const [z, h, c] of [[-0.3, 1.45, 0xb18b5b], [0, 1.3, 0xa07a4c], [0.32, 1.6, 0xb18b5b]] as const) y.rod(c, [0.34, 0.1, z], [0.05, h, z + 0.04], 0.018, 0.018, 5)
    y.box(iron, 0.33, 0.16, -0.3, 0.03, 0.3, 0.21).rotation.z = 0.2
    y.box(0x8d3a2a, 0.055, 1.26, 0.04, 0.05, 0.1, 0.2)
    y.box(iron, 0.35, 0.08, 0.32, 0.05, 0.05, 0.4)
  },
  // Snowshoes and a dog sled stood on end for the summer.
  sled(y) {
    for (const k of sides) {
      y.rod(0xb8925f, [0.42, 0, k * 0.24], [0.1, 2.05, k * 0.24], 0.024, 0.024, 5)
      y.rod(0xb8925f, [0.1, 2.05, k * 0.24], [0.28, 2.3, k * 0.16], 0.024, 0.024, 5)
      y.rod(0xb8925f, [0.42, 0.5, k * 0.24], [0.62, 0.62, k * 0.2], 0.018, 0.018, 5)
    }
    for (let i = 0; i < 7; i++) y.box(0xa27d4e, 0.375 - i * 0.041, 0.28 + i * 0.27, 0, 0.02, 0.05, 0.48)
  },
  antlers(y) {
    y.box(0x6a4a33, 0.03, 2.05, 0, 0.05, 0.26, 0.2, f.boards)
    for (const k of sides) {
      y.rod(0xc9b184, [0.06, 2.06, k * 0.03], [0.16, 2.16, k * 0.34], 0.03, 0.026, 6)
      y.rod(0xc9b184, [0.16, 2.16, k * 0.34], [0.12, 2.46, k * 0.5], 0.026, 0.012, 6)
      for (const [a, b] of [[0.24, 2.36], [0.38, 2.42], [0.52, 2.26]]) y.rod(0xc9b184, [0.15, 2.16, k * (a - 0.04)], [0.22, b, k * a], 0.016, 0.006, 5)
    }
  },
  kindling: y => splitLogs(y, 0.42, 0),
}
const about: Record<Climate, string[]> = {
  coast: ['pots', 'web', 'floats', 'buckets', 'crates', 'gas', 'barrel', 'tools', 'floats', 'pots'],
  interior: ['tools', 'antlers', 'buckets', 'sled', 'gas', 'barrel', 'crates', 'tyres', 'kindling'],
  arctic: ['sled', 'antlers', 'gas', 'barrel', 'crates', 'buckets', 'tyres', 'web'],
  mine: ['tyres', 'barrel', 'crates', 'gas', 'tools', 'barrel', 'buckets'],
}

/** Everything small that stands about one house. Both yards share the house's own frame, facing +X, its sill at y = 0. */
/** Those too large to walk through: how far each reaches from the wall, its height and its length. */
const bulky: Record<string, [number, number, number] | undefined> = {
  crates: [0.55, 0.78, 1.3], gas: [0.45, 1.28, 0.8], barrel: [0.64, 0.9, 0.6], pots: [0.8, 0.72, 1.65], web: [1, 0.42, 1.6], kindling: [0.8, 0.5, 1],
}

export function dressHouse(shell: Yard, near: Yard, b: Building, look: Look, climate: Climate, lot: Lot, land: Land, at: (u: number, v: number) => Point) {
  const rng = random(mix(b.seed, 77)), half = b.width / 2, back = b.depth / 2
  const homely = b.kind === 'house' || b.kind === 'log', ground = (u: number, v: number) => { const p = at(u, v); return land.ground(p.x, p.z) - b.y }
  const rect = (u: number, v: number, w: number, d: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => at(u + i * w / 2, v + j * d / 2))
  const [, ...taken] = footprint(b, 0.15)
  taken.push(...lot.props.map(p => {
    const [w, d] = propSize[p.kind]
    return corners({ x: p.x, z: p.z, w, d, turned: { w, d, heading: p.heading } }, 0.15)
  }))
  const open = (shape: Point[]) => !taken.some(t => overlap(t, shape))

  // Things along the walls. The service pole's meter hangs on the south front corner.
  const list = about[climate], first = Math.floor(rng() * list.length), count = homely ? 3 + Math.floor(rng() * 3) : 2
  for (let i = 0, tries = 0; i < count && tries < 16; tries++) {
    const wall = Math.floor(rng() * 4), long = wall < 2 ? b.depth : b.width
    const along = (rng() - 0.5) * (long - 2)
    // North side, south side, back and front.
    const [u, v, turn] = wall === 0 ? [along, -half, -Math.PI / 2] : wall === 1 ? [Math.min(along, back - 1.9), half, Math.PI / 2] : wall === 2 ? [-back, along, Math.PI] : [back, along, 0]
    const nu = Math.round(Math.cos(turn)), nv = Math.round(Math.sin(turn)), spot = rect(u + nu * 0.55, v + nv * 0.55, nu ? 0.9 : 1.8, nu ? 1.8 : 0.9)
    if (!open(spot)) continue
    const gap = b.kind === 'log' ? 0.16 : 0.07, y = near.stand(...place(at(u + nu * gap, v + nv * gap), b.y + ground(u + nu * 0.4, v + nv * 0.4)), b.heading + turn)
    const what = list[(first + i) % list.length], bulk = bulky[what]
    leaning[what](y, rng)
    if (bulk) y.solid(bulk[0] / 2, 0, ...bulk, 0, false)
    near.adopt(y, land.ground)
    taken.push(spot)
    i++
  }

  const eave = 3.49, rise = b.width * 0.21
  if (homely) {
    // On the roof: a stove jack with its flashing, an aerial or a dish, now and then old tyres against the wind.
    const slope = Math.atan2(rise, half), over = (v: number) => eave + rise * (1 - Math.abs(v) / half) + 0.07
    near.box(0x8b9190, -b.depth * 0.24, over(-half * 0.39) + 0.02, -half * 0.39, 0.62, 0.02, 0.62, f.paint).rotation.x = -slope
    if (rng() < 0.45) {
      const u = b.depth * 0.32
      near.rod(0xb9bdb9, [u, over(0), 0], [u, over(0) + 2.4, 0], 0.022, 0.018, 5)
      for (let i = 0; i < 5; i++) near.box(0xb9bdb9, u, over(0) + 1.3 + i * 0.24, 0, 0.012, 0.012, 0.95 - i * 0.12)
    } else if (rng() < 0.6) {
      const v = half * 0.55, dish = new T.SphereGeometry(0.62, 14, 5, 0, Math.PI * 2, 0, 0.72)
      near.rod(iron, [b.depth * 0.3, over(v) - 0.05, v], [b.depth * 0.3, over(v) + 0.62, v], 0.028)
      // It looks low over the southern horizon, wherever the house faces.
      const hollow = dish.clone(), a = Math.PI / 2 - b.heading
      hollow.setIndex([...hollow.index!.array].reverse())
      hollow.computeVertexNormals()
      for (const face of [dish, hollow])
        near.shape(0xdfe1dc, face, b.depth * 0.3, over(v) + 0.75, v, f.paint).quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), new T.Vector3(Math.cos(a) * 0.94, 0.34, Math.sin(a) * 0.94))
    }
    if (climate !== 'coast' && !look.kept && rng() < 0.5) for (let i = 0; i < 4; i++) {
      const v = (i % 2 ? 1 : -1) * half * (0.3 + 0.4 * rng()), ring = new T.TorusGeometry(0.25, 0.09, 6, 12).rotateX(Math.PI / 2 + Math.sign(v) * slope)
      near.shape(0x2b2a2a, ring, (rng() - 0.3) * b.depth * 0.6, over(v) + 0.07, v, f.rubber)
    }
    // Shutters, or a box of flowers under each front window.
    const style = rng(), sill = 0.64 + 1.55, wide = b.width > 10 ? 2.55 : 1.42
    if (b.width > 5.4 && !b.additions.some(a => a.kind === 'porch')) for (const k of sides) {
      const v = k * b.width * 0.32
      if (style < 0.3 && b.width > 8 && b.kind === 'house') for (const j of sides) shell.box(look.door, back + 0.05, sill, v + j * (wide / 2 + 0.23), 0.045, 1.3, 0.3, f.boards)
      else if (style < 0.55 && climate !== 'mine') {
        near.box(look.trim, back + 0.2, sill - 0.86, v, 0.24, 0.2, wide, f.paint)
        // Geraniums, all of one packet.
        const bloom = [0xc23a2a, 0xd9a332, 0xdcd6de, 0xa8497f][Math.floor(rng() * 4)]
        for (let i = 0; i < 9; i++) {
          const z = v + (i / 8 - 0.5) * (wide - 0.14), h = sill - 0.7 + rng() * 0.08
          near.shape(i % 2 ? 0x3f5a28 : 0x4d6b2f, sprig(rng, 13, 0.13, 0.13, 0.24), back + 0.2, h - 0.08, z, f.cloth)
          for (let j = 0; j < 3; j++) {
            const x = back + 0.24 + (rng() - 0.4) * 0.16, w = z + (rng() - 0.5) * 0.15, up = h + 0.03 + rng() * 0.05
            near.shape(bloom, sprig(rng, 6, 0.032, 0.012, 0.42), x, up, w, f.cloth).rotation.set((rng() - 0.5) * 0.8, 0, -0.5 - rng() * 0.6)
          }
        }
      }
    }
    garden(near, rng, climate, back, half, open, rect, ground, taken)
    laundry(near, rng, back, half, open, rect, ground)
  }
}
const place = (p: Point, y: number): [number, number, number] => [p.x, y, p.z]
type Open = (shape: Point[]) => boolean
type Rect = (u: number, v: number, w: number, d: number) => Point[]

/** Potatoes and cabbages in log beds, where anything will grow. */
function garden(near: Yard, rng: () => number, climate: Climate, back: number, half: number, open: Open, rect: Rect, ground: (u: number, v: number) => number, taken: Point[][]) {
  if (rng() > ({ coast: 0.35, interior: 0.6, arctic: 0, mine: 0.05 })[climate]) return
  for (let tries = 0; tries < 10; tries++) {
    const u = -back - 3 - rng() * 5, v = (rng() - 0.5) * (2 * half + 4), long = 3.4, bed = rect(u, v, 3.2, long + 0.6)
    if (!open(bed)) continue
    taken.push(bed)
    for (const k of [-1, 0, 1]) {
      const x = u + k * 1.02, h = Math.max(ground(x, v - long / 2), ground(x, v + long / 2), ground(x, v))
      near.box(0x33251a, x, h + 0.06, v, 0.66, 0.2, long, f.gravel)
      for (const j of sides) {
        near.rod(0x7d6247, [x + j * 0.36, h + 0.08, v - long / 2], [x + j * 0.36, h + 0.08, v + long / 2], 0.085, 0.075, 6, f.bark)
        near.rod(0x7d6247, [x - 0.4, h + 0.08, v + j * long / 2], [x + 0.4, h + 0.08, v + j * long / 2], 0.08, 0.08, 6, f.bark)
      }
      for (let i = 0; i < 9; i++) for (const j of sides) {
        if (rng() < 0.12) continue
        const z = v + (i / 8 - 0.5) * (long - 0.4), size = 0.16 + rng() * 0.12, leaf = k ? [0x4f7a33, 0x5f8a3c] : [0x7fa07a, 0x8fae86]
        // Potato tops stand up. Cabbages lie open.
        near.shape(leaf[i % 2], k ? sprig(rng, 14, size * 0.95, size * 1.5, 0.26) : sprig(rng, 10, size * 1.05, size * 0.75, 0.5), x + j * 0.16, h + 0.15, z, f.cloth)
      }
    }
    return
  }
}

/** Washing on a line behind the house. */
function laundry(near: Yard, rng: () => number, back: number, half: number, open: Open, rect: Rect, ground: (u: number, v: number) => number) {
  if (rng() > 0.3) return
  for (let tries = 0; tries < 6; tries++) {
    const u = -back - 2.4 - rng() * 3, v = (rng() - 0.5) * half, long = 4.6
    if (!open(rect(u, v, 0.8, long + 0.4))) continue
    const top = 1.95 + Math.max(ground(u, v - long / 2), ground(u, v + long / 2))
    for (const k of sides) near.rod(timber, [u, ground(u, v + k * long / 2) - 0.4, v + k * long / 2], [u, top + 0.08, v + k * long / 2], 0.05, 0.04, 6, f.bark)
    const line = (z: number) => top - 0.16 * (1 - (2 * z / long) ** 2)
    for (let i = 0; i < 6; i++) near.rod(cream, [u, line((i / 6 - 0.5) * long), v + (i / 6 - 0.5) * long], [u, line(((i + 1) / 6 - 0.5) * long), v + ((i + 1) / 6 - 0.5) * long], 0.006, 0.006, 3)
    for (let i = 0; i < 6; i++) {
      if (rng() < 0.2) continue
      const z = (i / 5 - 0.5) * (long - 1), w = 0.36 + rng() * 0.26, h = 0.45 + rng() * 0.45, cloth = new T.BoxGeometry(0.012, h, w, 1, 3, 4), p = cloth.attributes.position
      for (let j = 0; j < p.count; j++) p.setX(j, p.getX(j) + 0.05 * Math.sin(p.getZ(j) * 14 + i) * (0.5 - p.getY(j) / h))
      cloth.computeVertexNormals()
      near.shape([0xe9e6dc, 0xb5483a, 0x4d79a0, 0xd9b25a, 0x8a9a7a][Math.floor(rng() * 5)], cloth, u, line(z) - h / 2, v + z, f.cloth)
    }
    return
  }
}

const gravel = [0.2, 0.158, 0.112] as const, earth = [0.125, 0.09, 0.058] as const

/** Packed gravel over each lot and along the street, and the lines people walk between. */
export function wornGround(yard: Yard, village: Village, land: Land) {
  const c = village.center, lay = (points: readonly Point[], width: number, strength: number, tone: readonly [number, number, number], step?: number) => {
    const y = yard.stand(c.x, 0, c.z, 0)
    y.path(points.map(p => ({ x: p.x - c.x, z: p.z - c.z })), width, strength, tone, step)
    yard.adopt(y, land.ground)
  }
  lay(village.road.points, 11.5, 0.86, gravel, 2.4)
  for (const lot of village.lots) {
    const [a, b, d, e] = lot.outline, half = (p: Point, q: Point, t = 0.5) => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t })
    if (!e) continue
    // Front to back. The far end is let go to grass.
    const deep = Math.hypot(e.x - a.x, e.z - a.z), wide = Math.hypot(b.x - a.x, b.z - a.z), own = lot.building
    if (own || lot.tanks) lay([half(half(a, b), half(e, d), -3 / deep), half(half(a, b), half(e, d), own && (own.kind === 'house' || own.kind === 'log') ? 0.78 : 1)], wide + 2, 0.6, gravel, 2.4)
    if (!own) continue
    const cos = Math.cos(own.heading), sin = Math.sin(own.heading), at = (u: number, v: number) => ({ x: own.x + u * cos - v * sin, z: own.z + u * sin + v * cos })
    // Round the corner of the house to whatever stands behind it.
    for (const p of lot.props) {
      if (p.kind === 'tank' || p.kind === 'wood' || p.kind === 'drums') continue
      const v = -(p.x - own.x) * sin + (p.z - own.z) * cos, way = v < 0 ? -1 : 1
      lay([own.door, at(own.depth / 2 + 1.2, way * (own.width / 2 + 1.3)), at(-own.depth / 2 - 1, way * (own.width / 2 + 1.3)), p], 1.15, 0.72, earth)
    }
  }
}
