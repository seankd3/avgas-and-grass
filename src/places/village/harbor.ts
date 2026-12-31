import * as T from 'three'
import type { Street } from '../../clearings'
import { localPoint, random } from '../../land'
import { cabin, drums, lampPost, sign, windowFrame, type Flue } from '../buildings'
import { gableEnd, louver, plankWalls } from '../cladding'
import { turned } from '../hardware'
import harbors from '../harbors.json'
import { written } from '../lettering'
import { block } from '../loft'
import { finish as f } from '../materials'
import { pickup, runabout } from '../vehicles'
import { black, cream, iron, sides, timber, type Parts, type Yard } from '../yard'
import { gillnetter, skiff } from './boats'
import { footings } from './ground'
import type { Afloat } from './raise'
import { mix, type Land } from './site'

// The working waterfront of a port, laid out by tools/alaska/harbors.ts. Metres run out to sea
// from the shoreline, and along the shore. Heights are above the sea.
export type Harbor = (typeof harbors)[number]
/** Planks of the wharf, clear of the highest tide, and of the floats that ride on it. */
const deck = 3.1, float = 0.52
const wharf = [[-9, 4, -26, 30], [4, 14, -34, 38]] as const
const pier = 34, fingers = [31, 42.5, 54, 65.5]
const long = 44, deep = 12, middle = [-2.6, -3] as const

const spot = ({ x, z, heading }: Harbor, u: number, v: number) => localPoint({ x, z, cos: Math.cos(heading), sin: Math.sin(heading) }, u, v)
const seedOf = (h: Harbor) => mix(Math.round(h.x), Math.round(h.z)) % 100_000

/** The harbour as a street of its town: nobody lives on it, and the road runs down to the wharf. */
export function harborStreet(harbor: Harbor): Street & { harbor: Harbor } {
  const road = Array.from({ length: harbor.road.length / 2 }, (_, i) => ({ x: harbor.road[2 * i], z: harbor.road[2 * i + 1] }))
  const ends = [...road, ...[[-48, -50], [-48, 50], [68, 20], [68, 48]].map(([u, v]) => spot(harbor, u, v))]
  const mid = (k: 'x' | 'z') => (Math.min(...ends.map(p => p[k])) + Math.max(...ends.map(p => p[k]))) / 2
  const center = { x: mid('x'), z: mid('z') }
  return {
    harbor, road, center, radius: Math.max(...ends.map(p => Math.hypot(p.x - center.x, p.z - center.z))),
    site: { name: `${harbor.town} harbor`, kind: 'port', x: center.x, z: center.z, people: 0 }, lots: [], walks: [], fences: [], poles: [], solids: [],
  }
}

/** Boats in their berths, two to a slip with their bows to the float, and a few along the wharf. */
export function berths(harbor: Harbor): Afloat[] {
  const seed = seedOf(harbor), rng = random(seed), out: Afloat[] = []
  const tie = (u: number, v: number, turn: number, kind: Afloat['kind']) => out.push({ ...spot(harbor, u, v), y: 0, heading: harbor.heading + turn, seed: Math.floor(rng() * 1e5), kind, tied: true })
  for (const [i, u] of fingers.entries()) for (const k of sides) {
    if (i && rng() < 0.72) tie(u - 2.35, pier + k * (6.4 + 0.5 * rng()), -k * Math.PI / 2 + 0.05 * (rng() - 0.5), 'gillnetter')
    if (i < 3 && rng() < 0.6) rng() < 0.72 ? tie(u + 2.35, pier + k * (6.4 + 0.5 * rng()), -k * Math.PI / 2 + 0.05 * (rng() - 0.5), 'gillnetter')
      : tie(u + 1.6, pier + k * 4.3, -k * Math.PI / 2, 'skiff')
  }
  tie(16.2, -13 + 3 * rng(), Math.PI / 2, 'gillnetter')
  tie(16.2, 8 + 4 * rng(), -Math.PI / 2, 'gillnetter')
  tie(16.2, -28.5, Math.PI / 2, 'gillnetter')
  return out
}

/** Build a harbour into a town's yards. Both must already stand at sea level at its shoreline, facing the sea. */
export function buildHarbor(shell: Yard, near: Yard, smoke: Flue[], harbor: Harbor, land: Land) {
  const { s } = shell, seed = seedOf(harbor), rng = random(seed)
  const ground = (u: number, v: number) => { const p = localPoint(s, u, v); return land.ground(p.x, p.z) }
  const set = (u: number, y: number, v: number, turn: number, emit: (a: Yard, b: Yard, at: (u: number, v: number) => { x: number; z: number }) => void) => {
    const p = localPoint(s, u, v), a = shell.stand(p.x, y, p.z, harbor.heading + turn), b = near.stand(p.x, y, p.z, harbor.heading + turn)
    emit(a, b, (x, z) => localPoint(a.s, x, z))
    // Marks lie on the planks of the wharf, or on the land.
    const under = y === deck ? deck : land.ground
    shell.adopt(a, under)
    near.adopt(b, under)
  }
  const pile = (u: number, v: number, top: number, r = 0.17, yard: Parts = shell) => {
    const foot = Math.min(top - 0.3, ground(u, v) - 0.6)
    yard.rod(0x4b4033, [u, foot, v], [u, top, v], r, r * 0.93, 7, f.bark)
  }

  // The wharf: rows of piles, a cap along each, and planks laid across.
  for (const [a, b, c, d] of wharf) {
    const rows = Math.round((b - a) / 4.4), bents = Math.round((d - c) / 5)
    shell.box(0x837361, (a + b) / 2, deck - 0.12, (c + d) / 2, b - a, 0.14, d - c)
    for (let i = 0; i <= rows; i++) {
      const u = a + 0.3 + (b - a - 0.6) * i / rows
      shell.box(0x54483a, u, deck - 0.37, (c + d) / 2, 0.3, 0.34, d - c - 0.1)
      for (let j = 0; j <= bents; j++) pile(u, c + 0.3 + (d - c - 0.6) * j / bents, deck - 0.5)
    }
    shell.solid((a + b) / 2, (c + d) / 2, b - a, 0.6, d - c, deck - 0.6, false)
  }
  const plank = (u: number, v: number, w: number) => near.box([0x8f7f6b, 0x7c6e5d, 0x998a76, 0x857461][Math.floor(rng() * 4)], u, deck - 0.03 + 0.008 * rng(), v, w - 0.02, 0.06, 0.266)
  for (let v = -33.86; v < 38; v += 0.28) {
    const cut = 4 + 10 * (0.35 + 0.3 * (Math.round(v / 0.28) % 2 ? 1 : 0))
    plank((4 + cut) / 2, v, cut - 4)
    plank((cut + 14) / 2, v, 14 - cut)
    if (v > 19 && v < 29.8 || v < -25.2 && v > -25.9) plank(-2.5, v, 13)
  }
  // A heavy rail along each open edge, and piles outside it to take the bump of a boat.
  const rail = (u0: number, v0: number, u1: number, v1: number) => {
    const n = Math.max(1, Math.round(Math.hypot(u1 - u0, v1 - v0) / 4.8))
    for (let i = 0; i < n; i++) {
      const u = u0 + (u1 - u0) * (i + 0.5) / n, v = v0 + (v1 - v0) * (i + 0.5) / n, run = Math.hypot(u1 - u0, v1 - v0) / n - 0.25
      shell.box(0x6c5d4b, u, deck + 0.2, v, u0 === u1 ? 0.27 : run, 0.25, u0 === u1 ? run : 0.27, f.beam)
      for (const k of sides) near.box(timber, u + (u0 === u1 ? 0 : k * run * 0.36), deck + 0.04, v + (u0 === u1 ? k * run * 0.36 : 0), 0.3, 0.09, 0.3)
    }
  }
  rail(13.82, -34, 13.82, 32.6)
  rail(4, -33.85, 13.7, -33.85)
  rail(4, 37.85, 13.7, 37.85)
  rail(4.15, -33.7, 4.15, -26.2)
  for (let v = -33; v <= 31; v += 4.9) {
    pile(14.2, v, deck + 0.75 + 0.3 * rng(), 0.19)
    if (Math.round(v) % 2) near.shape(0x1f1f20, new T.TorusGeometry(0.3, 0.115, 8, 18), 14.5, deck - 0.75, v, f.plain).rotation.y = Math.PI / 2
    near.rod(iron, [13.82, deck + 0.32, v + 2], [13.82, deck + 0.52, v + 2], 0.06, 0.09, 8, f.rust)
    near.rod(iron, [13.82, deck + 0.46, v + 1.78], [13.82, deck + 0.46, v + 2.22], 0.045, 0.045, 7, f.rust)
  }
  // Crossed braces between the outer piles, silvered above the tide and black with weed below it.
  for (let j = 0; j < 14; j += 2) for (const k of sides) {
    const v = -31 + j * 5
    shell.rod(0x4a4034, [13.95, deck - 0.6, v - k * 2.3], [13.95, -0.5, v + k * 2.3], 0.075, 0.075, 5, f.bark)
  }
  for (const v of [-21, 5, 27]) {
    for (const k of sides) near.rod(0x7d8486, [14.42, -0.7, v + k * 0.2], [14.42, deck + 0.75, v + k * 0.2], 0.022, 0.022, 6, f.rust)
    for (let y = -0.4; y < deck + 0.6; y += 0.32) near.rod(0x7d8486, [14.42, y, v - 0.2], [14.42, y, v + 0.2], 0.015, 0.015, 5, f.rust)
  }

  // A ramp up from the yard for the trucks.
  const foot = -20.5, low = ground(foot, 26) + 0.05, slope = Math.atan2(deck - low, -9 - foot), run = Math.hypot(deck - low, -9 - foot)
  shell.box(0x847562, (foot - 9) / 2, (low + deck) / 2 - 0.12, 26, run, 0.16, 6).rotation.z = slope
  for (let i = 0; i < run / 0.3; i++) {
    const t = (i + 0.5) * 0.3 / run
    near.box([0x8f7f6b, 0x7c6e5d, 0x998a76][i % 3], foot + (-9 - foot) * t, low + (deck - low) * t - 0.015, 26, 0.288, 0.06, 6).rotation.z = slope
  }
  for (const k of sides) {
    shell.box(0x6c5d4b, (foot - 9) / 2, (low + deck) / 2 + 0.16, 26 + k * 2.86, run - 0.3, 0.22, 0.22, f.beam).rotation.z = slope
    for (const t of [0.35, 0.7, 0.97]) pile(foot + (-9 - foot) * t, 26 + k * 2.6, low + (deck - low) * t - 0.15)
  }
  for (let i = 0; i < 11; i++) {
    const t = (i + 0.5) / 11, top = low + (deck - low) * t
    shell.solid(foot + (-9 - foot) * t, 26, (-9 - foot) / 11, 0.5, 6, top - 0.5, false)
  }

  cannery(set, harbor, seed, smoke, shell)
  slips(shell, near, pile)
  fuelDock(shell, near, set, ground)
  yard(shell, near, set, ground, land, seed, rng)

  // Lamps on poles light the planks where people work.
  for (const [u, v, y] of [[7.5, 20.5, deck], [4.6, 31.4, deck], [-17, -14, ground(-17, -14)], [-23, 20.5, ground(-23, 20.5)]]) {
    lampPost(shell, near, u, y, v)
    set(u + 0.8, y, v, 0, a => a.pool(0, 5, 0, 9))
  }
}

type Set = (u: number, y: number, v: number, turn: number, emit: (a: Yard, b: Yard, at: (u: number, v: number) => { x: number; z: number }) => void) => void

/** One long tin shed on the wharf. Fish comes in from the boats through the sliding doors and goes out frozen or canned. */
function cannery(set: Set, { town }: Harbor, seed: number, smoke: Flue[], shell: Yard) {
  const wall = [0xa3442f, 0xd9d6c8, 0x7f9a94][seed % 3], roof = [0x9aa19f, 0x8f4a38, 0xa3a7a2][seed % 3], trim = seed % 3 === 1 ? 0x9c4030 : 0xe3dcc8
  const eave = 4.6, rise = 2.7, half = deep / 2, over = half + 0.45, pitch = Math.atan2(rise, half)
  // Along the ridge is +X here. The sea is on the -Z side.
  set(middle[0], deck, middle[1], Math.PI / 2, (a, b) => {
    plankWalls(a, 0, 0, long, deep, 0, eave, wall, f.clad)
    a.solid(0, 0, long, eave, deep, 0, false)
    for (let i = 0; i < 3; i++) a.solid(0, 0, long, rise / 3, deep * (1 - (i + 0.5) / 3), eave + (i * rise) / 3, false)
    for (const k of sides) {
      gableEnd(a, k * long / 2, eave, 0, k, deep, rise, wall, f.clad)
      for (let i = 0; i < 10; i++) {
        const wide = (long + 1) / 10, sheet = new T.BoxGeometry(wide + 0.03, 0.05, over / Math.cos(pitch)), { uv } = sheet.attributes
        for (let j = 0; j < uv.count; j++) uv.setXY(j, k > 0 ? uv.getY(j) : 1 - uv.getY(j), uv.getX(j))
        const tone = new T.Color(roof).multiplyScalar(0.93 + 0.14 * Math.abs(Math.sin(seed + i * 7 + k * 3)))
        a.shape(tone.getHex(), sheet, (i + 0.5) * wide - (long + 1) / 2, eave + rise * (1 - over / deep) + 0.03 + 0.012 * (i % 2), k * over / 2, f.roof).rotation.x = k * pitch
      }
      a.box(trim, 0, eave + rise * (1 - over / half) - 0.02, k * (over + 0.02), long + 1, 0.2, 0.04, f.paint)
      for (const j of sides) {
        a.box(trim, k * (long / 2 + 0.5), eave + rise * (1 - over / deep) - 0.06, j * over / 2, 0.05, 0.24, over / Math.cos(pitch), f.paint).rotation.x = j * pitch
        a.box(trim, k * (long / 2 + 0.01), eave / 2, j * (half + 0.01), 0.18, eave, 0.18, f.frame)
      }
      b.place(k * (long / 2 + 0.03), 0, 0, k > 0 ? 0 : Math.PI, p => louver(p, 0, eave + 0.7, 0, 1.1))
    }
    a.box(roof, 0, eave + rise + 0.05, 0, long + 1, 0.06, 0.5, f.paint)
    // Doors that slide along a rail, one shut, the others standing open on the dark inside.
    for (const [i, x] of [-14, 0, 13.4].entries()) {
      const open = (seed + i) % 3 ? 1.6 + 0.9 * i : 0, leaf = new T.Color(0x8c8168).multiplyScalar(1 - 0.08 * i).getHex()
      a.box(0x8a8a86, x, 1.74, -half - 0.01, 3.3, 3.48, 0.05, f.hall)
      // Heavy posts and a head round the opening, and a worn sill.
      for (const k of sides) a.box(0x6b5d4a, x + k * 1.72, 1.78, -half - 0.03, 0.16, 3.56, 0.1, f.beam)
      a.box(0x6b5d4a, x, 3.53, -half - 0.03, 3.6, 0.16, 0.1, f.beam)
      b.box(0x4f463b, x, 0.04, -half - 0.08, 3.4, 0.08, 0.2, f.beam)
      a.box(leaf, x + open, 1.74, -half - 0.12, 3.5, 3.5, 0.07, f.battenOld)
      for (const k of sides) b.box(0x6f644f, x + open, 1.74, -half - 0.17, 0.14, 4.7, 0.03, f.beam).rotation.z = k * 0.78
      a.box(iron, x + 0.9, 3.56, -half - 0.12, 7, 0.09, 0.13, f.rust)
      b.rod(iron, [x, 4.35, -half], [x, 4.28, -half - 0.75], 0.022, 0.022, 6)
      b.shape(0x59625f, turned([[0.19, 0], [0.16, 0.06], [0.05, 0.14]], 12), x, 4.12, -half - 0.75, f.paint)
      a.shape(0xffe2b0, new T.SphereGeometry(0.08, 8, 6), x, 4.1, -half - 0.75, f.lamp)
      for (const yard of [a, b]) yard.lamp(x, 3.9, -half - 0.8)
      a.pool(x, 3.9, -half - 0.8)
      if (!open) continue
      // The bright hall falls out over the planks through what the leaf leaves open.
      const clear = Math.min(3.3, open - 0.1), u = x - 1.65 + clear / 2
      for (const yard of [a, b]) yard.lamp(u, 1.9, -half - 0.2, 0.9 * clear, [0, 0, -1])
      a.pool(u, 1.9, -half - 0.2, 0.9 * clear, [0, 0, -1])
    }
    for (const x of [-20, -9.6, -6.2, 6.3, 9, 20.2]) windowFrame(a, b, x, 2.05, -half, 1.2, 1.1, -1, trim)
    for (const x of [-19, -14.4, -9.8, -5.2, 5.2, 9.8, 14.4, 19]) windowFrame(a, b, x, 2.25, half, 1.4, 1, 1, trim)
    a.box(0x6b4a35, 0, 1.05, half + 0.03, 1, 2.1, 0.06, f.beam)
    // The name of the place, a hand high to a man on the wharf and plain from a boat.
    const size = 0.105, name = `${town.toUpperCase().replace(/ (HARBOR|LANDING|COVE)$/, '')} PACKING CO`
    for (const k of sides) for (const [[p, q], [r, t]] of written(name)) {
      const run = Math.hypot(r - p, t - q) * size
      a.box(seed % 3 === 1 ? 0x2b2c2c : 0xe8e2d0, k * (p + r) / 2 * size, 3.69 + (q + t) / 2 * size, k * (half + 0.012), run + 0.09, 0.105, 0.02).rotation.z = Math.atan2(t - q, k * (r - p))
    }
    // The boiler stack, stayed to the roof, and vents that turn in the wind.
    a.rod(0x5b4a40, [16, eave + 1.2, 2.4], [16, eave + 7.4, 2.4], 0.27, 0.25, 12, f.rust)
    b.rod(0x4a3a30, [16, eave + 7.4, 2.4], [16, eave + 7.55, 2.4], 0.31, 0.31, 12, f.rust)
    for (const [u, w] of [[-3, -0.5], [2.4, -2.6], [1, 2.7]]) b.rod(iron, [16, eave + 6.2, 2.4], [16 + u, eave + 1.8, 2.4 + w], 0.008, 0.008, 4)
    const at = localPoint(a.s, 16, 2.4), dx = at.x - shell.s.x, dz = at.z - shell.s.z
    smoke.push([dx * shell.s.cos + dz * shell.s.sin, deck + eave + 7.5, dz * shell.s.cos - dx * shell.s.sin])
    for (const x of [-13, -4, 6]) {
      a.rod(0x9ba09d, [x, eave + rise, 0], [x, eave + rise + 0.55, 0], 0.24, 0.24, 12, f.paint)
      a.shape(0xb0b4b0, turned([[0.2, 0], [0.38, 0.12], [0.41, 0.28], [0.3, 0.46], [0.02, 0.53]], 14), x, eave + rise + 0.5, 0, f.alloy)
    }
  })
  // Totes of ice and fish stand where the forklift left them.
  set(5.6, deck, -10.5, 0, (_, b) => { for (let i = 0; i < 3; i++) for (let j = 0; j <= i % 3; j++) tote(b, 0.06 * i, j, i * 1.4, (seed + i) % 3) })
  set(5.4, deck, 6.5, 0.1, (_, b) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 2 - i % 2; j++) tote(b, 0, j, i * 1.38, i % 3) })
}

function tote(y: Yard, x: number, level: number, z: number, kind: number) {
  const color = [0xa9b2b3, 0x4f7391, 0xb9b3a0][kind], h = 0.14 + level * 0.94
  y.shape(color, block(1.18, 0.78, 1.28, 0.05), x, h + 0.39, z, f.body)
  y.shape(color, block(1.26, 0.09, 1.36, 0.03), x, h + 0.76, z, f.body)
  for (const k of sides) y.box(new T.Color(color).multiplyScalar(0.7).getHex(), x + k * 0.42, h - 0.07, z, 0.2, 0.14, 1.2)
  if (!level) y.solid(x, z, 1.26, 0.95, 1.36, 0, false)
}

/** The small boat harbour: a gangway down to floats that rise with the tide between tall piles. */
function slips(shell: Yard, near: Yard, pile: (u: number, v: number, top: number, r?: number) => void) {
  const raft = (u: number, v: number, w: number, d: number) => {
    shell.box(0x2f302e, u, float - 0.32, v, w - 0.2, 0.4, d - 0.2)
    shell.box(0x8a7c69, u, float - 0.07, v, w, 0.1, d)
    const across = w > d, n = Math.round((across ? w : d) / 0.31)
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n - 0.5) * (across ? w : d)
      near.box([0x968874, 0x857764, 0xa09280][(i * 7) % 3], u + (across ? t : 0), float - 0.012, v + (across ? 0 : t), across ? 0.292 : w - 0.04, 0.03, across ? d - 0.04 : 0.292)
    }
    for (const k of sides) shell.box(0x6a5b49, u + (across ? 0 : k * (w / 2 - 0.06)), float + 0.04, v + (across ? k * (d / 2 - 0.06) : 0), across ? w : 0.11, 0.12, across ? 0.11 : d)
    shell.solid(u, v, w, 0.5, d, float - 0.5, false)
  }
  const end = fingers.at(-1)! + 0.55
  raft((24 + end) / 2, pier, end - 24, 2.6)
  for (const u of fingers) for (const k of sides) {
    raft(u, pier + k * 6.3, 1.1, 10)
    pile(u + 0.72, pier + k * 11, 4.5, 0.15)
    shell.rod(0xd5d3c8, [u + 0.72, 4.5, pier + k * 11], [u + 0.72, 4.85, pier + k * 11], 0.17, 0.01, 8, f.body)
    for (const w of [3, 6.5, 10]) near.box(0x9aa09c, u + 0.42, float + 0.09, pier + k * w, 0.07, 0.07, 0.3, f.alloy)
    // Power and water at the root of each finger.
    near.box(0xd8d6cb, u + 0.3, float + 0.55, pier + k * 1.6, 0.2, 1.1, 0.2, f.body)
    near.box(0x3b6d94, u + 0.3, float + 1.13, pier + k * 1.6, 0.24, 0.07, 0.24, f.body)
  }
  // Bare aluminium, sides trussed.
  const a = [13.6, deck + 0.02], b = [26, float + 0.12], tilt = Math.atan2(b[1] - a[1], b[0] - a[0]), run = Math.hypot(b[0] - a[0], b[1] - a[1])
  const on = (t: number, h: number, v: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + h, pier + v]
  shell.shape(0x9da2a1, new T.BoxGeometry(run, 0.09, 1.5), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, pier, f.alloy).rotation.z = tilt
  for (const k of sides) {
    shell.rod(0xb9bdbb, on(0, 1.05, k * 0.75), on(1, 1.05, k * 0.75), 0.04, 0.04, 6, f.alloy)
    for (let i = 0; i <= 8; i++) {
      near.rod(0xb9bdbb, on(i / 8, 0, k * 0.75), on(i / 8, 1.05, k * 0.75), 0.026, 0.026, 6, f.alloy)
      if (i < 8) near.rod(0xb9bdbb, on((i + i % 2) / 8, 0, k * 0.75), on((i + 1 - i % 2) / 8, 1.05, k * 0.75), 0.02, 0.02, 5, f.alloy)
    }
  }
  for (let i = 1; i < 30; i++) near.box(0x7e8483, ...on(i / 30, 0.055, 0), 0.04, 0.02, 1.4).rotation.z = tilt
  for (let i = 0; i < 12; i++) {
    const [u, y] = on((i + 0.5) / 12, 0, 0)
    shell.solid(u, pier, (b[0] - a[0]) / 12, 0.4, 1.5, y - 0.35, false)
  }
  // Lines from the bows to the float.
  for (const u of fingers.slice(1)) for (const k of sides) near.rod(0xb9a274, [u - 2.3, 1.35, pier + k * 1.9], [u - 1.2, float + 0.05, pier + k * 1.2], 0.018, 0.018, 5, f.cloth)
}

/** Fuel for the winter in three tanks behind a dike, and a pipe out to the pumps on the wharf. */
function fuelDock(shell: Yard, near: Yard, set: Set, ground: (u: number, v: number) => number) {
  const tanks = [[-37.5, -20.5, 2.7, 5.6], [-37.5, -28.6, 2.7, 5.6], [-37.5, -36.4, 2.3, 4.4]] as const
  for (const [i, [u, v, r, h]] of tanks.entries()) {
    const y = Math.max(...[0, 1, 2, 3].map(k => ground(u + r * Math.cos(k * 1.571), v + r * Math.sin(k * 1.571)))) + 0.12
    shell.rod(0x8d877b, [u, y - 1.4, v], [u, y, v], r + 0.35, r + 0.3, 24, f.gravel)
    const welds = Math.round(h / 1.5), side: [number, number][] = []
    for (let k = 0; k < welds; k++) side.push([r, (k * h) / welds + 0.02], [r, ((k + 1) * h) / welds - 0.02], [r + 0.012, ((k + 1) * h) / welds])
    shell.shape([0xd9d6ca, 0xcfcdc3, 0xb9beba][i], turned([[r, 0], ...side, [r + 0.05, h + 0.02], [r * 0.5, h + 0.32], [0.01, h + 0.6]], 32), u, y, v, f.body)
    shell.solid(u, v, 2 * r * 0.92, h, 2 * r * 0.92, y, false)
    near.rod(iron, [u, y + h + 0.5, v], [u, y + h + 0.85, v], 0.07, 0.07, 8, f.rust)
    // Ladder up the side, handrail round the top, valve at the foot.
    for (const k of sides) near.rod(0xc9b23c, [u + r + 0.18, y, v + 0.8 + k * 0.2], [u + r + 0.18, y + h + 0.95, v + 0.8 + k * 0.2], 0.022, 0.022, 6, f.paint)
    for (let k = 1; k < h / 0.33; k++) near.rod(0xc9b23c, [u + r + 0.18, y + k * 0.33, v + 0.6], [u + r + 0.18, y + k * 0.33, v + 1], 0.013, 0.013, 5, f.paint)
    for (let k = 0; k < 18; k++) {
      const at = (t: number, up: number): [number, number, number] => [u + r * 0.97 * Math.cos(t * 0.349), y + h + up, v + r * 0.97 * Math.sin(t * 0.349)]
      near.rod(0xc9b23c, at(k, 0), at(k, 0.95), 0.018, 0.018, 5, f.paint)
      for (const up of [0.5, 0.95]) near.rod(0xc9b23c, at(k, up), at(k + 1, up), 0.016, 0.016, 5, f.paint)
    }
    near.rod(iron, [u + r - 0.05, y + 0.35, v], [-33.6, y + 0.35, v], 0.06, 0.06, 8, f.paint)
    near.shape(0xa8362a, new T.TorusGeometry(0.13, 0.018, 6, 16), -34.2, y + 0.62, v).rotation.x = Math.PI / 2
    near.rod(iron, [-34.2, y + 0.35, v], [-34.2, y + 0.62, v], 0.03, 0.03, 6, f.paint)
    if (i < 2) sign(near, i ? f.warning : f.fuel, u + r + 0.02, y + 2.6, v - 0.8, 1.9, 0.34)
  }
  // A dike of heavy boards to hold a spill.
  const dike = (u0: number, v0: number, u1: number, v1: number) => {
    const n = Math.round(Math.hypot(u1 - u0, v1 - v0) / 2.8)
    for (let i = 0; i < n; i++) {
      const u = u0 + (u1 - u0) * (i + 0.5) / n, v = v0 + (v1 - v0) * (i + 0.5) / n, y = ground(u, v), w = Math.abs(u1 - u0) / n || 0.12, d = Math.abs(v1 - v0) / n || 0.12
      // Four planks on edge, no two of a colour, spiked to posts on both sides.
      for (let k = 0; k < 4; k++) shell.box([0x6f6252, 0x7d705e, 0x635747, 0x74664f][Math.floor(4 * Math.abs(Math.sin(u * 3.1 + v * 1.7 + k * 2.3))) % 4], u, y - 0.325 + 0.35 * k, v, w > 0.2 ? w - 0.015 : w, 0.338, d > 0.2 ? d - 0.015 : d, f.beam)
      for (const k of sides) near.box(0x6a5c49, u + (w > 0.2 ? w / 2 : k * 0.14), y + 0.2, v + (d > 0.2 ? d / 2 : k * 0.14), 0.15, 1.5, 0.15, f.beam)
      shell.solid(u, v, w, 0.9, d, y, false)
    }
  }
  dike(-41.6, -40, -41.6, -16.6)
  dike(-32.8, -40, -32.8, -16.6)
  dike(-41.6, -40, -32.8, -40)
  dike(-41.6, -16.6, -32.8, -16.6)
  // Down to the wharf on trestles.
  const route = [...Array.from({ length: 9 }, (_, i) => -33.6 + i * 4.7)].map((u): [number, number, number] => [u, Math.max(ground(u, -30) + 0.45, u > -12 ? deck + 0.3 : 0.8 + (deck - 0.5) * Math.max(0, (u + 26) / 14)), -30])
  route.push([9.4, deck + 0.3, -30])
  shell.rod(iron, [-33.6, route[0][1], -36.4], [-33.6, route[0][1], -20.5], 0.06, 0.06, 7, f.paint)
  for (let i = 1; i < route.length; i++) {
    for (const k of sides) shell.rod(k > 0 ? 0xb8b6ac : 0x9c6a3a, [route[i - 1][0], route[i - 1][1], -30 + k * 0.12], [route[i][0], route[i][1], -30 + k * 0.12], 0.055, 0.055, 7, f.paint)
    const [u, y] = route[i], g = u > 4 ? deck : ground(u, -30)
    for (const k of sides) shell.rod(timber, [u, g - 0.5, -30 + k * 0.45], [u, y - 0.05, -30 + k * 0.3], 0.08, 0.075, 6, f.bark)
    near.box(timber, u, y - 0.1, -30, 0.14, 0.12, 0.9, f.beam)
  }
  // The pump house, and the hoses that reach the boats.
  set(7.2, deck, -30.2, 0, (a, b) => {
    plankWalls(a, 0, -1.4, 2.5, 3, 0, 2.4, 0xd8d3c4, f.batten)
    a.box(0x9c4030, 0.1, 2.5, -1.4, 3.3, 0.09, 3.6, f.roof).rotation.z = -0.09
    a.solid(0, -1.4, 2.5, 2.5, 3, 0, false)
    windowFrame(a, b, 1.25, 1.55, -1.9, 0.9, 0.8)
    b.box(0x5b4a38, 1.29, 1.0, -0.6, 0.06, 1.95, 0.8, f.beam)
    sign(a, f.fuel, 1.35, 2.23, -1.4, 2.5, 0.27)
    for (const [i, z] of [1, 2].entries()) {
      a.shape([0xb23a2c, 0xe0ddd2][i], block(0.55, 1.5, 0.75, 0.05), 3.4, 0.75, z, f.body)
      // The meter face: gallons above, dollars below, on number wheels behind small windows.
      b.box(0xdcd8c8, 3.68, 1.18, z, 0.03, 0.36, 0.56, f.body)
      for (const [j, sum] of [['0418', '1962'], ['0073', '0341']][i].entries()) {
        const y = 1.27 - 0.17 * j
        b.box(0x17191a, 3.698, y, z, 0.012, 0.115, 0.34, f.body)
        for (const [[p, q], [r, s]] of written(sum)) b.rod(0xe6e2d4, [3.706, y + (q - 3) * 0.0125, z - p * 0.0125], [3.706, y + (s - 3) * 0.0125, z - r * 0.0125], 0.0035, 0.0035, 4, f.body)
      }
      b.shape(0x1f1f20, new T.TorusGeometry(0.3, 0.035, 7, 20), 3.4, 0.62, z + 0.42 * (i ? 1 : -1))
      a.solid(3.4, z, 0.55, 1.5, 0.75, 0, false)
    }
    a.lamp(2, 2.6, 0.2)
    b.lamp(2, 2.6, 0.2)
    a.pool(2, 2.6, 0.2)
    a.shape(0xffe2b0, new T.SphereGeometry(0.08, 8, 6), 1.55, 2.62, -0.1, f.lamp)
  })
}

/** Everything a season leaves about: pots, web, hauled-out boats, vans, a net loft and the trucks. */
function yard(shell: Yard, near: Yard, set: Set, ground: (u: number, v: number) => number, land: Land, seed: number, rng: () => number) {
  set(0, 0, 0, 0, a => {
    a.path([{ x: -30.5, z: -49 }, { x: -30.5, z: 49 }], 34, 0.96, [0.2, 0.168, 0.128], 2.4)
    a.path([{ x: -40, z: 2 }, { x: -29, z: 8 }, { x: -24, z: 22 }, { x: -19, z: 26 }], 4.6, 0.62, [0.115, 0.092, 0.066], 1.8)
    a.path([{ x: -30, z: 8 }, { x: -25, z: -8 }, { x: -22, z: -34 }], 4, 0.55, [0.115, 0.092, 0.066], 1.8)
    // Where the trucks come up from the road, swing round and go down to the wharf.
    const line = (...at: [number, number][]) => new T.SplineCurve(at.map(p => new T.Vector2(...p)))
    a.tracks(line([-44, 2], [-37, 3.2], [-31, 9], [-26.4, 18], [-21.5, 25.4]), 0.82, 0.5)
    a.tracks(line([-41, 1.2], [-33, 1.4], [-27, -4], [-25.8, -14], [-27, -26]), 0.82, 0.42)
    a.tracks(line([-26, -20], [-28.4, -8], [-28.6, 4], [-26, 15], [-22, 26.6]), 0.82, 0.38)
  })
  // Crab pots, stacked as high as a man can swing one.
  const pots = (u: number, v: number, turn: number, across: number, along: number) => set(u, ground(u, v), v, turn, (a, b) => {
    for (let i = 0; i < across; i++) for (let j = 0; j < along; j++) {
      const tall = 1 + Math.floor(rng() * 3.4), x = (i - (across - 1) / 2) * 2.12, z = (j - (along - 1) / 2) * 2.12
      for (let k = 0; k < tall; k++) pot(a, b, x + 0.08 * (rng() - 0.5), 0.06 + k * 0.84, z + 0.08 * (rng() - 0.5), rng)
      a.solid(x, z, 2, tall * 0.84, 2, 0, false)
    }
  })
  pots(-22, -9, 0.04, 2, 5)
  pots(-29, -45, -0.1, 4, 1)
  // Seine web flaked down in heaps, its corks round the top.
  for (const [i, [u, v]] of [[-18.6, 8], [-19.6, 12.4], [-24.6, 12]].entries()) set(u, ground(u, v), v, i * 1.1, (a, b, at) =>
    seine(a, b, [0x3b5147, 0x34424a, 0x4a4b3c][i], random(seed + 91 * i), (x, z) => { const p = at(x, z); return land.ground(p.x, p.z) - a.s.y }))
  // Freight vans off the barge. They stay for years.
  for (const [i, [u, v, turn]] of [[-38.5, 27, 0.05], [-38.2, 30.6, -0.03]].entries()) set(u, ground(u, v) + 0.1, v, turn, (a, b) => {
    const color = [0x35607f, 0x9a4a33][i]
    plankWalls(a, 0, 0, 6.06, 2.44, 0.16, 2.36, color, f.clad)
    a.box(color, 0, 2.55, 0, 6.06, 0.1, 2.44, f.paint)
    for (const j of sides) for (const k of sides) a.box(color, j * 2.96, 1.32, k * 1.17, 0.18, 2.6, 0.18, f.paint)
    for (const z of [-0.8, -0.25, 0.25, 0.8]) b.rod(0x9da2a1, [3.09, 0.3, z], [3.09, 2.45, z], 0.02, 0.02, 6, f.paint)
    for (const k of sides) a.box(timber, k * 2.6, -0.1, 0, 0.3, 0.5, 2.6, f.beam)
    a.solid(0, 0, 6.06, 2.6, 2.44, 0, false)
  })
  // Boats out of the water for paint, on blocks and stands.
  for (const [i, [u, v, turn]] of [[-25, 39, 0.14], [-33.5, 41.5, -0.2]].entries()) set(u, ground(u, v), v, turn, (a, b, at) => {
    const up = 0.55
    const p = at(0, 0), hull = a.stand(p.x, a.s.y + up, p.z, Math.atan2(a.s.sin, a.s.cos)), fine = b.stand(p.x, a.s.y + up, p.z, Math.atan2(a.s.sin, a.s.cos))
    gillnetter(hull, fine, seed + i * 3 + 1)
    a.adopt(hull, land.ground)
    b.adopt(fine, land.ground)
    // Cribs of short timbers, laid crosswise.
    for (const x of [-3, 0, 2.6]) {
      for (const k of sides) a.box(0x5f5142, x, 0.1, k * 0.32, 0.8, 0.24, 0.24, f.beam)
      for (const k of sides) a.box(0x6d5e4c, x + k * 0.2, 0.33, 0, 0.24, 0.22, 1, f.beam)
      a.box(0x574a3c, x, 0.52, 0, 0.3, 0.16, 0.7, f.beam)
    }
    for (const x of [-2.6, 1.4]) for (const k of sides) {
      b.rod(iron, [x, 0, k * 1.9], [x, 1.35, k * 1.32], 0.035, 0.035, 6, f.rust)
      b.box(iron, x, 1.36, k * 1.3, 0.3, 0.05, 0.24, f.rust)
    }
    a.solid(0, 0, 9, 3.4, 2.8, 0, false)
  })
  set(-16, ground(-16, 36.5), 36.5, Math.PI + 0.25, (a, b) => skiff(a, b, seed + 2))
  set(-15.2, ground(-15.2, 41), 41, Math.PI - 0.1, (a, b) => skiff(a, b, seed + 4))
  // The net loft stands back by the road.
  const loft = [[-3, -6], [3, -6], [-3, 6], [3, 6], [0, 0]] as [number, number][], y = Math.max(...loft.map(([u, v]) => ground(-40.5 + u, 14 + v)))
  set(-40.5, y, 14, 0, (a, b, at) => {
    footings(a, loft, 0.4, land, at)
    a.box(0x5a4a3a, 0, -0.45, 0, 7.2, 1.1, 12.2, f.beam)
    cabin(a, b, [], 0, 0, [0xb9b29c, 0x8f4a38, 0xc9c4b4][seed % 3], 0x9aa19f, 7, 12, 'shed', false, { roofing: f.roof, siding: f.battenOld, kept: true })
  })
  set(-28, ground(-28, 19), 19, 0.9, (a, b) => pickup(a, b, 0, 0))
  set(-31.5, ground(-31.5, -8), -8, 2.6, (a, b) => pickup(a, b, 0, 0, seed % 2 === 0))
  set(-34.5, ground(-34.5, 5.6), 5.6, -0.4, (a, b) => runabout(b, 0, 0, false, false, a, 0xb3392a))
  set(-30, ground(-30, -14.5), -14.5, 0, (a, b) => drums(a, b, 0, -2, 6))
}

/** A seine hauled off a truck and let fall fold over fold, its cork line looped about on top and its lead line trailing at the foot. */
function seine(shell: Yard, near: Yard, color: number, rng: () => number, ground: (x: number, z: number) => number) {
  const folds = Array.from({ length: 11 }, (_, i) => {
    const turn = 0.5 * (rng() - 0.5) + (i % 3 === 2 ? 1.2 : 0)
    return { cos: Math.cos(turn), sin: Math.sin(turn), off: (rng() - 0.5) * 2, along: (rng() - 0.5) * 0.9, wide: 0.26 + 0.2 * rng(), long: 0.9 + 0.7 * rng(), high: 0.26 + 0.3 * rng(), wave: 6.3 * rng() }
  })
  const high = (x: number, z: number) => {
    const swell = 1 - (x / 1.95) ** 2 - (z / 1.4) ** 2
    let top = 0, sum = 0
    for (const { cos, sin, off, along, wide, long, high, wave } of folds) {
      const s = x * cos + z * sin - along, t = z * cos - x * sin - off - 0.16 * Math.sin(2.3 * s + wave) - 0.05 * Math.sin(6.1 * s + 2 * wave)
      // Steep on the side it fell to, slack on the other.
      const across = t / (t > 0 ? wide * 0.75 : wide * 1.35), end = Math.max(0, 1 - (s / long) ** 4)
      const h = high * Math.sqrt(Math.max(0, 1 - across * across)) * end
      top = Math.max(top, h)
      sum += h
    }
    const heap = 0.42 * Math.sqrt(Math.max(0, swell)) * T.MathUtils.smoothstep(swell, 0, 0.5)
    const h = heap + 0.75 * top + 0.13 * sum * Math.max(0, swell)
    return h + Math.min(1, 4 * h) * (0.022 * Math.sin(17 * x + 5 * z + 3 * Math.sin(3 * z)) + 0.016 * Math.sin(29 * z - 8 * x))
  }
  const web = new T.PlaneGeometry(5, 4, 62, 50).rotateX(-Math.PI / 2), { position: p, uv } = web.attributes
  for (let j = 0; j < p.count; j++) {
    const h = high(p.getX(j), p.getZ(j))
    p.setY(j, ground(p.getX(j), p.getZ(j)) + h - 0.012)
    // Read by the web as how many layers lie here.
    uv.setXY(j, 0.5, Math.min(1, h / 0.2))
  }
  web.setIndex([...web.index!.array].reduce((kept: number[], _, j, all) => {
    if (j % 3 === 0 && [0, 1, 2].some(k => uv.getY(all[j + k]) > 0.04)) kept.push(all[j], all[j + 1], all[j + 2])
    return kept
  }, []))
  web.computeVertexNormals()
  shell.shape(color, web, 0, 0, 0, f.net)
  shell.solid(0, 0, 3.2, 0.5, 2.4, 0, false)
  shell.solid(0, 0, 1.9, 0.35, 1.3, 0.5, false)
  // Untidy bunches: the line runs round and round while its middle wanders over the heap.
  const loops = (n: number, wide: number, lift: number) => {
    const [a, b, c] = [6.3 * rng(), 6.3 * rng(), 6.3 * rng()], points: T.Vector3[] = []
    for (let j = 0; j < 14 * n; j++) {
      const t = (2 * Math.PI * j) / 14, slow = t / n, r = wide * (0.24 + 0.1 * Math.sin(3.1 * slow + c))
      const x = wide * 1.15 * Math.sin(slow * 1.0 + a) + r * 1.5 * Math.cos(t), z = wide * 0.7 * Math.cos(slow * 1.7 + b) + r * Math.sin(t)
      points.push(new T.Vector3(x, ground(x, z) + Math.max(0, high(x, z)) + lift, z))
    }
    return new T.CatmullRomCurve3(points)
  }
  const corks = loops(7, 0.95, 0.035), length = corks.getLength(), at = new T.Vector3(), way = new T.Vector3(), up = new T.Vector3(0, 1, 0)
  near.shape(0x8f8a6a, new T.TubeGeometry(corks, 190, 0.011, 4), 0, 0, 0, f.cloth)
  for (let s = 0.1; s < length; s += 0.145 + 0.05 * rng()) {
    corks.getPointAt(s / length, at)
    corks.getTangentAt(s / length, way)
    const old = rng(), cork = new T.SphereGeometry(0.043, 7, 5).scale(1, 1.55, 1)
    near.shape(old < 0.05 ? 0xb9552a : old < 0.3 ? 0xa79f88 : old < 0.6 ? 0xc6bea8 : 0xb5ad95, cork, at.x, at.y, at.z, f.body).quaternion.setFromUnitVectors(up, way.normalize())
  }
  near.shape(0x3c3a33, new T.TubeGeometry(loops(3, 1.45, 0.02), 90, 0.014, 4), 0, 0, 0, f.cloth)
}

/** A welded cage as wide as a man's reach, laced with web, its line and buoys stowed inside. */
function pot(shell: Yard, near: Yard, x: number, y: number, z: number, rng: () => number) {
  const w = 2, h = 0.8, rust = [0x4a3428, 0x3b3532, 0x5a3b28][Math.floor(rng() * 3)], web = 0x55503f
  for (const k of sides) for (const j of sides) {
    shell.box(rust, x, y + h / 2 + k * h / 2, z + j * w / 2, w, 0.04, 0.04)
    shell.box(rust, x + j * w / 2, y + h / 2 + k * h / 2, z, 0.04, 0.04, w)
    shell.box(rust, x + k * w / 2, y + h / 2, z + j * w / 2, 0.04, h, 0.04)
  }
  // Web from afar is only a darkening. Up close every cord shows.
  shell.box(0x35322a, x, y + 0.03, z, w - 0.1, 0.02, w - 0.1)
  for (let i = 1; i < 9; i++) {
    const t = (i / 9 - 0.5) * w
    for (const k of sides) {
      near.box(web, x + t, y + h / 2, z + k * w / 2, 0.012, h, 0.012)
      near.box(web, x + k * w / 2, y + h / 2, z + t, 0.012, h, 0.012)
    }
    near.box(web, x + t, y + h, z, 0.012, 0.012, w)
    near.box(web, x, y + h, z + t, w, 0.012, 0.012)
    if (i < 5) for (const k of sides) {
      near.box(web, x, y + i * h / 5, z + k * w / 2, w, 0.012, 0.012)
      near.box(web, x + k * w / 2, y + i * h / 5, z, 0.012, 0.012, w)
    }
  }
  for (let i = 0; i < 3; i++) near.shape(0xa89a62, new T.TorusGeometry(0.3 - 0.02 * i, 0.035, 5, 14), x - 0.3, y + 0.09 + 0.06 * i, z + 0.2, f.cloth).rotation.x = Math.PI / 2
  near.shape(0xd4532b, new T.SphereGeometry(0.17, 9, 7), x + 0.35, y + 0.22, z - 0.25, f.body)
  near.shape(0xe3dfd0, new T.SphereGeometry(0.15, 9, 7), x + 0.62, y + 0.2, z + 0.1, f.body)
}
