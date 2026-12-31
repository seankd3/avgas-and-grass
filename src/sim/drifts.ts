import type { Vector3 } from 'three'
import { altitude, apron, clamp, localPoint, noise, runway, smooth, stripDistance, stripsBy, type Strip } from '../land'
import { townGap } from '../clearings'
import type { Solid } from '../places/solid'
import type { Obstacles } from '../world'
import { ecology, landAt, region, wayGap } from '../worldsim'

// Where moving snow comes to rest. Behind anything that breaks the wind it settles in a long
// tapering tail, and just ahead of it the wind digs a hollow and drops a low lip further out.
// On strips where people live the plough heaps what it clears along both edges. The wheels, the
// boots and the picture (src/fx/tracks/mounds.ts) all read these shapes.

/** People live by these strips and keep the snow graded down. Out on the bars, passes and glaciers it lies as it fell. */
const kept = new Set(['base', 'outpost', 'village', 'mine', 'lodge', 'homestead', 'port', 'river town', 'arctic village', 'gold camp'])
/** What the plough leaves behind it, m. */
export const graded = 0.05
/** The way into the yard, at the middle of every strip's left side: half its width and how far in it is cleared, m. */
const yard = { half: 14, deep: 10 }
/** Whether the plough comes here. */
export const ploughed = (x: number, z: number) => apron(x, z) < 0 || kept.has(runway(x, z)?.type ?? '') || stripsBy(x, z).some(s => {
  if (s.staked || !kept.has(s.type)) return false
  const dx = x - s.x, dz = z - s.z, out = -(dx * s.cos + dz * s.sin) - s.width / 2
  return out >= 0 && out < yard.deep && Math.abs(dz * s.cos - dx * s.sin) < yard.half
})

/** The weather that shapes the drifts (src/fx/tracks/exposure.ts). */
export type Blown = { fresh: number; blowX: number; blowZ: number; fill: number }
/** Something standing in a wind blowing toward (dx, dz). `size` sets how long the tail is, `deep` how high. */
export type Mound = { o: Solid; dx: number; dz: number; half: number; size: number; deep: number; hull: boolean }

/** The tail's length and the reach of the lip ahead, in sizes. */
export const tail = 7, lip = 2.6
/** Half the width of the snow behind a thing at a share `t` of the way down its tail, m. */
export const breadth = (m: Mound, t: number) => (m.half + 0.35 * m.size) * (1 - 0.55 * t)

/** Where the wind meets a box and where it leaves it, along the wind from its middle, for a line `v` metres to the side. */
export function faces(m: Mound, v: number, out: [number, number]) {
  const { w, d, heading } = m.o.turned ?? { w: m.o.w, d: m.o.d, heading: 0 }
  const c = Math.cos(heading), s = Math.sin(heading), side = clamp(v, -0.98 * m.half, 0.98 * m.half)
  out[0] = -Infinity
  out[1] = Infinity
  for (let k = 0; k < 2; k++) {
    const ax = k ? -s : c, az = k ? c : s, half = (k ? d : w) / 2
    const along = ax * m.dx + az * m.dz, at = side * (az * m.dx - ax * m.dz)
    if (Math.abs(along) < 1e-6) continue
    const a = (-half - at) / along, b = (half - at) / along
    out[0] = Math.max(out[0], Math.min(a, b))
    out[1] = Math.min(out[1], Math.max(a, b))
  }
  return out
}

/** The mound that a thing gathers, or nothing where the wind has moved too little snow. */
export function mound(o: Solid, ground: number, snow: Blown, grown = 1, hull = false): Mound | undefined {
  const blow = Math.hypot(snow.blowX, snow.blowZ)
  if (!(snow.fresh > 0.03) || blow < 0.15 || !(grown > 0)) return
  const dx = snow.blowX / blow, dz = snow.blowZ / blow
  const { w, d, heading } = o.turned ?? { w: o.w, d: o.d, heading: 0 }, c = Math.cos(heading), s = Math.sin(heading)
  const half = Math.abs(w / 2 * (s * dx - c * dz)) + Math.abs(d / 2 * (c * dx + s * dz))
  // The wind slips round a thin thing and over a low one.
  const size = Math.min(3, o.y + o.h - ground, 2 * half)
  if (size < 0.3 || o.y > ground + 0.5) return
  // Closed woods keep the wind out.
  const open = 1 - 0.85 * (ecology(o.x, o.z)?.canopy ?? 0)
  const deep = Math.min(0.45 * size, 3.5 * snow.fresh, 1.2) * smooth(0.15, 0.7, blow) * open * grown
  return deep < 0.04 ? undefined : { o, dx, dz, half, size, deep, hull }
}

/** The wind never draws a straight edge: how much narrower or shorter the drift is here, 1 or more. */
const ragged = (x: number, z: number) => 1 + 0.45 * noise(x / 1.9, z / 1.9) + 0.35 * noise(x / 4.3 + 9, z / 4.3)
const face: [number, number] = [0, 0]
/** How high the snow is heaped by one mound at a point, and the share of the lying snow the wind has dug away there. */
export function heap(m: Mound, x: number, z: number, out = { pile: 0, dug: 0 }) {
  out.pile = out.dug = 0
  const ex = x - m.o.x, ez = z - m.o.z, u = ex * m.dx + ez * m.dz, v = ez * m.dx - ex * m.dz
  const wide = m.half + 0.35 * m.size
  if (Math.abs(v) >= wide) return out
  faces(m, v, face)
  const back = u - face[1], front = face[0] - u
  if (back >= tail * m.size || front >= lip * m.size) return out
  const rag = ragged(x, z)
  if (front > 0) {
    const across = 1 - smooth(0.3, 1, Math.abs(v) / wide * rag)
    out.pile = 0.3 * m.deep * across * smooth(0.5, 1.3, front / m.size) * (1 - smooth(1.4, lip, front / m.size))
    out.dug = 0.85 * across * (1 - smooth(0.15, 0.7, front / m.size))
  } else {
    // Deepest a little behind, where the wind has slowed the most.
    const t = back / (tail * m.size) * (1 + 0.35 * (rag - 1)), across = 1 - smooth(0.25, 1, Math.abs(v) / breadth(m, Math.max(0, t)) * rag)
    out.pile = m.deep * across * (t < 0 ? 0.35 * smooth(-0.3, 0, back / m.size) : (0.35 + 0.65 * smooth(0, 0.18, t)) * (1 - smooth(0.18, 1, t)))
  }
  if (out.pile > 0 && ploughed(x, z)) {
    // The plough takes the tail, but cannot get right up to a wall. An airplane it goes round before the snow sets.
    out.pile *= m.hull ? 0 : 1 - smooth(1.5, 3.5, Math.max(back, front))
  }
  return out
}

/** The ploughed bank: its width, how far apart its shape is worked out along a strip, and its greatest height, m. */
export const bankWide = 2.6, bankStep = 2.5, bankMost = 0.4
/** The bank's height across it, 0 to 1, from the strip's edge outward: steep where the blade left it, then easing off. */
export const bankShape = (out: number) => smooth(0, 0.8, out) * (1 - smooth(0.95, bankWide, out))
/** A blade leaves lumps and slabs, never a smooth wall. */
const lumpy = (x: number, z: number) => 0.66 + 0.34 * smooth(0.2, 0.7, 0.45 * noise(x / 2.7, z / 2.7) + 0.55 * noise(x / 0.95 + 5, z / 0.95))
/** How high the banks stand for the snow that has been cleared, m. */
export const bankHeight = (fresh: number) => Math.min(bankMost, 1.4 * Math.max(0, fresh - graded))
export type Bank = { s: Strip; side: number; share: Float32Array }
const cell = 32
const treelike = (o: Solid) => !o.turned && o.w === o.d && o.w < 4.5 && o.h > 4

/** Every drift and bank in the world, worked out where something asks. */
export class Drifts {
  /** The weather the drifts now stand by. It follows the real one in small steps, so they are not reshaped every minute. */
  readonly snow: Blown = { fresh: 0, blowX: 0, blowZ: 0, fill: 0 }
  /** Changes whenever a drift may have. */
  version = 0
  /** Where the airplane has stood, latest last, and how much snow had gone by when it came and left. */
  private hulls: { o: Solid; from: number; to: number }[] = []
  private readonly grid = new Map<number, Solid[]>()
  private readonly trunks = new Map<number, Solid[]>()
  private readonly banks = new Map<string, Bank>()
  private fill = 0
  /** Mounds already worked out for this weather, by where they stand. */
  private readonly made = new Map<Solid | number, Mound | null>()
  private readonly probe = {} as Vector3
  private readonly out = { pile: 0, dug: 0 }
  constructor(private readonly obstacles: Obstacles = []) {
    for (const o of obstacles) {
      // A trunk's tail is short, and there are thousands of them.
      const tree = treelike(o), grid = tree ? this.trunks : this.grid, reach = tree ? 7 : 3 * tail
      for (let i = Math.floor((o.x - o.w / 2 - reach) / cell); i <= Math.floor((o.x + o.w / 2 + reach) / cell); i++)
        for (let j = Math.floor((o.z - o.d / 2 - reach) / cell); j <= Math.floor((o.z + o.d / 2 + reach) / cell); j++) {
          const id = i * 65536 + j, list = grid.get(id)
          if (list) list.push(o)
          else grid.set(id, [o])
        }
    }
  }

  /** Take in the weather. */
  weather(now: Blown) {
    const { snow } = this
    this.fill = now.fill
    if (Math.abs(now.fresh - snow.fresh) < Math.max(0.01, 0.08 * snow.fresh) && (now.fresh > 0) === (snow.fresh > 0) &&
      Math.hypot(now.blowX - snow.blowX, now.blowZ - snow.blowZ) < 0.06 && now.fill - snow.fill < 0.02) return
    snow.fresh = now.fresh
    snow.blowX = now.blowX
    snow.blowZ = now.blowZ
    snow.fill = now.fill
    this.change()
  }
  private change() {
    this.version++
    this.made.clear()
  }

  /** The airplane is standing here. The snow gathers behind it from now on, and stays when it leaves. */
  park(x: number, z: number, heading: number) {
    const last = this.hulls.at(-1)
    const cx = x - 1.5 * Math.sin(heading), cz = z + 1.5 * Math.cos(heading)
    if (last && last.to === Infinity) {
      if (Math.hypot(cx - last.o.x, cz - last.o.z) < 1) return
      last.to = this.fill
      // Nothing had gathered behind it.
      if (last.to - last.from < 0.005) this.hulls.pop()
    }
    // Found standing at the start, it has been there all night.
    const from = this.hulls.length || last ? this.fill : 0, w = 0.9, d = 6.4
    const a = Math.abs(Math.cos(heading)), b = Math.abs(Math.sin(heading))
    this.hulls.push({ o: { x: cx, y: altitude(cx, cz), z: cz, w: w * a + d * b, d: d * a + w * b, h: 0.8, turned: { w, d, heading } }, from, to: Infinity })
    if (this.hulls.length > 4) this.hulls.shift()
    this.change()
  }

  /** Things that may shape the snow at a point, each once: what was built or parked, then the trees of the wild. */
  around(x: number, z: number, visit: (m: Mound) => void, trees = true) {
    const { snow } = this
    if (!(snow.fresh > 0.03) || Math.hypot(snow.blowX, snow.blowZ) < 0.15) return
    for (const o of this.grid.get(Math.floor(x / cell) * 65536 + Math.floor(z / cell)) ?? []) {
      const m = this.of(o, o)
      if (m) visit(m)
    }
    for (const { o, from, to } of this.hulls) {
      const old = this.made.get(o), m = old === undefined ? mound(o, o.y, snow, smooth(0, 0.12, Math.min(to, snow.fill) - from), true) ?? null : old
      if (old === undefined) this.made.set(o, m)
      if (m) visit(m)
    }
    if (!trees) return
    for (const o of this.trunks.get(Math.floor(x / cell) * 65536 + Math.floor(z / cell)) ?? []) {
      const m = this.of(o, o)
      if (m) visit(m)
    }
    const { probe } = this
    probe.x = x
    probe.y = altitude(x, z)
    probe.z = z
    this.obstacles.nearby?.(probe, (o) => {
      const m = this.of(Math.round(o.x * 16) * 2 ** 22 + Math.round(o.z * 16), o)
      if (m) visit(m)
      return false
    })
  }
  private of(key: Solid | number, o: Solid) {
    let m = this.made.get(key)
    if (m !== undefined) return m
    // A tree breaks the wind with its trunk, not the reach of its crown. The wild ones share one record, so copy it.
    const { x, y, z, h } = o, tree = treelike(o)
    const trunk = 2 * Math.min(o.w / 2, 0.14 + h * 0.011)
    m = mound(tree || typeof key === 'number' ? { x, y, z, h, w: trunk, d: trunk } : o, altitude(x, z), this.snow) ?? null
    this.made.set(key, m)
    return m
  }

  /** Under a roof, where no snow comes. */
  roofed(x: number, z: number) {
    const list = this.grid.get(Math.floor(x / cell) * 65536 + Math.floor(z / cell))
    if (!list) return false
    for (const o of list) {
      if (o.w < 2 || o.d < 2 || o.y < 1) continue
      const { w, d, heading } = o.turned ?? { w: o.w, d: o.d, heading: 0 }
      const ex = x - o.x, ez = z - o.z, c = Math.cos(heading), s = Math.sin(heading)
      if (Math.abs(ex * c + ez * s) < w / 2 && Math.abs(ez * c - ex * s) < d / 2 && o.y > altitude(x, z) + 1.8) return true
    }
    return false
  }

  /** The snow one mound heaps at a point, for the picture. */
  heaped(m: Mound, x: number, z: number) {
    const { pile } = heap(m, x, z, this.out)
    return pile > 0 && !this.roofed(x, z) ? pile : 0
  }

  /** The bank along one edge of a lived-in strip: 1 where it stands and 0 where it is left open. */
  bank(s: Strip, side: number): Bank | undefined {
    if (!kept.has(s.type) || s.staked) return
    const key = s.name + side
    let bank = this.banks.get(key)
    if (bank) return bank
    // Its shape follows the ground beside the strip, so it waits until that land is here.
    if (region && !landAt(s.x, s.z)) return
    const n = Math.floor(s.length / bankStep) + 1, open = new Uint8Array(n)
    for (let i = 0; i < n; i++) open[i] = +this.clearHere(s, side, (i + 0.5) * bankStep - s.length / 2)
    const share = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      // It eases down over two steps beside every gap.
      let away = 3
      for (let k = -2; k <= 2; k++) if (open[i + k] !== 0) away = Math.min(away, Math.abs(k))
      share[i] = away / 3
    }
    this.banks.set(key, bank = { s, side, share })
    return bank
  }
  private clearHere(s: Strip, side: number, along: number) {
    // The runway's ends stay clear, and so does the way into the yard.
    if (Math.abs(along) > s.length / 2 - 15 || (side < 0 && Math.abs(along) < yard.half)) return true
    const { x, z } = localPoint(s, side * (s.width / 2 + bankWide / 2), along)
    if (apron(x, z) < 10 || wayGap(x, z) < 5 || townGap(x, z) < 3 || Math.abs(altitude(x, z) - s.y) > 0.6) return true
    return (this.grid.get(Math.floor(x / cell) * 65536 + Math.floor(z / cell)) ?? []).some(o =>
      Math.abs(x - o.x) < o.w / 2 + 6 && Math.abs(z - o.z) < o.d / 2 + 6)
  }
  /** How high the plough has heaped the snow at a point, m. */
  banked(x: number, z: number) {
    const height = bankHeight(this.snow.fresh)
    if (!height) return 0
    for (const s of stripsBy(x, z)) {
      const dx = x - s.x, dz = z - s.z, across = dx * s.cos + dz * s.sin, out = Math.abs(across) - s.width / 2
      if (out <= 0 || out >= bankWide || stripDistance(s, x, z) > bankWide) continue
      const bank = this.bank(s, Math.sign(across))
      if (!bank) continue
      const at = (dz * s.cos - dx * s.sin + s.length / 2) / bankStep - 0.5, i = Math.floor(at)
      const a = bank.share[i] ?? 0, b = bank.share[i + 1] ?? 0
      return height * lumpy(x, z) * bankShape(out) * (a + (b - a) * (at - i))
    }
    return 0
  }

  /** The snow lying at a point beyond the even cover: how high it is heaped, m, and the share of the cover that is dug away. */
  at(x: number, z: number, out = { pile: 0, dug: 0 }) {
    out.pile = out.dug = 0
    if (!(this.snow.fresh > 0.03)) return out
    out.pile = this.banked(x, z)
    this.around(x, z, m => {
      const { pile, dug } = heap(m, x, z, this.out)
      out.pile = Math.max(out.pile, pile)
      out.dug = Math.max(out.dug, dug)
    })
    if ((out.pile || out.dug) && this.roofed(x, z)) out.pile = out.dug = 0
    return out
  }
}
