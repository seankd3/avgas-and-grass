import { clamp } from '../../land'
import { kinds, type Exposure } from './exposure'
import { deepest, faintest, snowy as inSnow, surfaces, type Ground } from '../../sim/soft'
import { looks } from './ground'

/** Saved by index: add new shapes at the end. */
export const shapes = ['strip', 'boot', 'pad', 'spade', 'spoil', 'gouge', 'tyre', 'touch', 'ski'] as const
export type Shape = (typeof shapes)[number]
export type Mark = {
  /** Where it begins. It runs `length` along `heading`, atan2(x, z). Metres. */
  x: number
  z: number
  heading: number
  length: number
  width: number
  /** As it was pressed, m. */
  depth: number
  ground: Ground
  shape: Shape
  order: number
  /** The exposure totals when it was made. */
  snow: number
  fill: number
  wear: number
}
export type Press = { width: number; depth: number; ground: Ground }
export type Saved = { v: 1 | 2; minutes: number; fresh: number; soak?: number; kinds?: number[]; marks: string }

export const cell = 64
export const capacity = 16384, cellCapacity = 768
/** A straight run is one mark up to this length. */
export const longest = 4
/** A wheel that comes down at more than this, m/s, sinks in over its first stretch, m, instead of standing in a hole. */
const landing = 3, sinking = 1.5
const bytes = 12
const field = 0.4, widest = 1.2, stretch = 4.5, buried = 0.6
/** Saves from before deep snow kept shallower and narrower marks. */
const before = { field: 0.1, widest: 0.8 }

type Node = { t: number; x: number; y: number; z: number }
/** A contact is kept only once it is both later and further on than the last. Equal is not enough. */
export const moved = (from: Node, to: Node) =>
  to.t - from.t > 1 / 30 && Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) > 0.2

type Stroke = { node: Node; end: Node; shape: Shape; mark?: Mark | undefined; begun?: boolean; ground: Ground; width: number; depth: number; samples: number }

/** Every mark on the ground, by the patch of ground it is on. */
export class Store {
  readonly cells = new Map<number, Mark[]>()
  /** Marks made or lengthened since they were last drawn. */
  readonly fresh = new Set<Mark>()
  /** Something drawn has gone, so what is on screen must be drawn again. */
  stale = false
  count = 0
  private order = 0
  private readonly strokes = new Map<string, Stroke>()
  constructor(readonly exposure: Exposure) {}

  /** What the weather has left of a mark, m. */
  remaining(m: Mark) {
    const e = this.exposure
    if (inSnow(m.ground)) return Math.max(0, m.depth - (e.fill - m.fill))
    return Math.max(0, this.worn(m) - this.covered(m))
  }
  private worn(m: Mark) {
    return m.depth * Math.exp(-looks[m.ground].wear * (this.exposure.wear - m.wear))
  }
  /** New snow lying in it. The mark shows again when that melts. */
  private covered(m: Mark) {
    return Math.min(this.exposure.fresh, this.exposure.snow - m.snow)
  }

  add(x: number, z: number, heading: number, length: number, { width, depth, ground }: Press, shape: Shape) {
    const { snow, fill, wear } = this.exposure
    const mark: Mark = { x, z, heading, length, width: Math.min(widest, width), depth: Math.min(deepest, depth), ground, shape, order: this.order++, snow, fill, wear }
    this.keep(mark)
    this.fresh.add(mark)
    return mark
  }
  private keep(mark: Mark) {
    const id = Math.floor(mark.x / cell) * 65536 + Math.floor(mark.z / cell)
    let list = this.cells.get(id)
    if (!list) this.cells.set(id, (list = []))
    list.push(mark)
    this.count++
    if (list.length > cellCapacity) this.trim([[id, list]], cellCapacity >> 3)
    if (this.count > capacity) this.trim([...this.cells], capacity >> 4)
  }
  /** Drop the oldest and faintest `share` of these cells. */
  private trim(cells: [number, Mark[]][], share: number) {
    const worth = (m: Mark) => this.remaining(m) / (1 + (this.order - m.order) / cellCapacity)
    const sorted = Float64Array.from(cells.flatMap(([, list]) => list.map(worth))).sort()
    const limit = sorted[share - 1]
    let left = share
    for (const [id, list] of cells) {
      const kept = list.filter(m => {
        if (left <= 0 || worth(m) > limit) return true
        left--
        this.fresh.delete(m)
        return false
      })
      this.count -= list.length - kept.length
      if (kept.length) this.cells.set(id, kept)
      else this.cells.delete(id)
    }
    this.stale = true
  }

  /** A wheel, a ski or a bare hull at a point, pressing or lifted. Call it at every physics step. */
  roll(id: string, t: number, x: number, y: number, z: number, on?: Press, shape: Shape = 'strip') {
    let live = this.strokes.get(id)
    // A step this long is the airplane being put somewhere else.
    if (live && (!on || Math.hypot(x - live.end.x, z - live.end.z) > 8 || t < live.end.t)) {
      this.commit(live)
      this.strokes.delete(id)
      live = undefined
    }
    if (!on) return
    if (live && on.ground !== live.ground) {
      this.commit(live)
      live.node = { ...live.end }
      live.ground = on.ground
      live.mark = undefined
      live.width = live.depth = live.samples = 0
    }
    if (!live) {
      const node = { t, x, y, z }
      this.strokes.set(id, { node, end: { ...node }, shape, ground: on.ground, width: on.width, depth: on.depth, samples: 1 })
      return
    }
    Object.assign(live.end, { t, x, y, z })
    live.width += on.width
    live.depth += on.depth
    live.samples++
    if (moved(live.node, live.end)) this.commit(live)
  }
  private commit(s: Stroke) {
    const { node, end, ground } = s
    const dx = end.x - node.x, dz = end.z - node.z, length = Math.hypot(dx, dz)
    if (length < 0.02) return
    const width = s.width / s.samples, depth = s.depth / s.samples
    const m = s.mark
    let joined = false
    const settling = m?.shape === 'touch' && m.length < sinking
    if (m && (settling || Math.abs(depth - m.depth) < Math.max(0.0015, 0.2 * m.depth) && Math.abs(width - m.width) < 0.15 * m.width)) {
      const sin = Math.sin(m.heading), cos = Math.cos(m.heading)
      const u = (end.x - m.x) * sin + (end.z - m.z) * cos, v = (end.x - m.x) * cos - (end.z - m.z) * sin
      if (u > m.length && u <= longest && Math.abs(v) < (settling ? 0.03 : 0.01)) {
        m.length = u
        if (settling) {
          m.depth = Math.min(deepest, Math.max(m.depth, depth))
          m.width = Math.min(widest, Math.max(m.width, width))
        }
        this.fresh.add(m)
        joined = true
      }
    }
    const lands = !s.begun && s.shape === 'tyre' && length > landing * (end.t - node.t)
    s.begun = true
    if (!joined) s.mark = this.add(node.x, node.z, Math.atan2(dx, dz), length, { width, depth, ground }, lands ? 'touch' : s.shape)
    Object.assign(node, end)
    s.width = s.depth = s.samples = 0
  }

  private readonly close: Mark[] = []
  /**
   * Marks that may reach a point, in a list that the next call writes over. Asked for three wheels at every
   * step, so it is a plain walk through the cells, and leaves out the many marks that are nowhere near.
   */
  near(x: number, z: number): readonly Mark[] {
    const { close } = this, reach = longest + 1
    close.length = 0
    for (let i = Math.floor((x - reach) / cell); i <= Math.floor((x + reach) / cell); i++)
      for (let j = Math.floor((z - reach) / cell); j <= Math.floor((z + reach) / cell); j++) {
        const list = this.cells.get(i * 65536 + j)
        if (list) for (let k = 0; k < list.length; k++) {
          const m = list[k], dx = x - m.x, dz = z - m.z
          if (dx < reach && dx > -reach && dz < reach && dz > -reach) close.push(m)
        }
      }
    return close
  }

  /** Marks that may reach into a square, in metres. */
  *within(x0: number, z0: number, x1: number, z1: number) {
    const reach = longest + 1
    for (let i = Math.floor((x0 - reach) / cell); i <= Math.floor((x1 + reach) / cell); i++)
      for (let j = Math.floor((z0 - reach) / cell); j <= Math.floor((z1 + reach) / cell); j++) {
        const list = this.cells.get(i * 65536 + j)
        if (list) yield* list
      }
  }

  /**
   * How deep the snow is already packed at a point, and how deep an old rut in the soil is, m. Also the
   * way the sides of that rut slope down there.
   */
  under(x: number, z: number, out = { packed: 0, rut: 0, wallX: 0, wallZ: 0 }, slack = 0.05) {
    out.packed = out.rut = out.wallX = out.wallZ = 0
    for (const m of this.near(x, z)) {
      // Thrown aside, it lies loose on top.
      if (m.shape === 'spoil') continue
      const dx = x - m.x, dz = z - m.z, sin = Math.sin(m.heading), cos = Math.cos(m.heading), u = dx * sin + dz * cos
      // A wheel a little off its old track still finds most of it.
      const v = dx * cos - dz * sin, half = m.width / 2 + slack
      if (u < 0 || u > m.length || Math.abs(v) > half) continue
      const deep = this.remaining(m)
      if (inSnow(m.ground)) {
        out.packed = Math.max(out.packed, deep)
        continue
      }
      // Soil keeps the round shape of the tyre, so a wheel beside the middle stands part way up the side.
      const here = deep * (1 - (v / half) ** 2)
      if (here <= out.rut) continue
      out.rut = here
      const slope = -2 * deep * v / half ** 2
      out.wallX = slope * cos
      out.wallZ = -slope * sin
    }
    return out
  }
  packed = (x: number, z: number) => this.under(x, z).packed

  clear() {
    this.cells.clear()
    this.fresh.clear()
    this.strokes.clear()
    this.count = 0
    this.stale = true
  }

  /** Twelve bytes a mark, with its wear so far already taken off. */
  serialize(): Saved {
    const groups: [number, number, Mark[]][] = []
    let size = 0
    for (const list of this.cells.values()) {
      const kept = list.filter(m => (inSnow(m.ground) ? this.remaining(m) : this.worn(m)) >= faintest)
      if (!kept.length) continue
      groups.push([Math.floor(list[0].x / cell), Math.floor(list[0].z / cell), kept])
      size += 6 + bytes * kept.length
    }
    const data = new DataView(new ArrayBuffer(size))
    let o = 0
    for (const [i, j, list] of groups) {
      data.setInt16(o, i)
      data.setInt16(o + 2, j)
      data.setUint16(o + 4, list.length)
      o += 6
      for (const m of list) {
        const snowy = inSnow(m.ground)
        const turn = m.heading / (2 * Math.PI)
        data.setUint16(o, Math.round(clamp(m.x / cell - i) * 65535))
        data.setUint16(o + 2, Math.round(clamp(m.z / cell - j) * 65535))
        data.setUint16(o + 4, Math.round((turn - Math.floor(turn)) * 65535))
        data.setUint8(o + 6, Math.round(clamp(m.length / stretch) * 255))
        data.setUint8(o + 7, Math.round(clamp(m.width / widest) * 255))
        data.setUint16(o + 8, Math.round(clamp((snowy ? this.remaining(m) : this.worn(m)) / field) * 65535))
        data.setUint8(o + 10, surfaces.indexOf(m.ground) | (shapes.indexOf(m.shape) << 4))
        data.setUint8(o + 11, snowy ? 0 : Math.round(clamp(this.covered(m) / buried) * 255))
        o += bytes
      }
    }
    let text = ''
    for (let k = 0; k < size; k += 8192) text += String.fromCharCode(...new Uint8Array(data.buffer, k, Math.min(8192, size - k)))
    return { v: 2, minutes: this.exposure.minutes, fresh: this.exposure.fresh, soak: this.exposure.soak, kinds: kinds.map(k => this.exposure[k]), marks: btoa(text) }
  }

  /** Put saved marks back. Anything unreadable leaves clean ground. */
  restore(saved: unknown) {
    this.clear()
    const e = this.exposure
    e.minutes = NaN
    e.fresh = e.soak = 0
    for (const k of kinds) e[k] = 0
    const s = saved as Partial<Saved> | null | undefined
    if ((s?.v !== 1 && s?.v !== 2) || typeof s.marks !== 'string' || !Number.isFinite(s.minutes)) return false
    let text: string
    try {
      text = atob(s.marks)
    } catch {
      return false
    }
    e.minutes = s.minutes!
    e.fresh = Number.isFinite(s.fresh) ? Math.min(buried, Math.max(0, s.fresh!)) : 0
    e.soak = Number.isFinite(s.soak) ? clamp(s.soak!) : 0
    kinds.forEach((k, i) => { e[k] = Number.isFinite(s.kinds?.[i]) ? Math.max(-1, Math.min(1, s.kinds![i])) : 0 })
    const scale = s.v === 1 ? before : { field, widest }
    const data = new DataView(Uint8Array.from(text, c => c.charCodeAt(0)).buffer)
    for (let o = 0; o + 6 <= data.byteLength;) {
      const i = data.getInt16(o), j = data.getInt16(o + 2), n = data.getUint16(o + 4)
      o += 6
      for (let k = 0; k < n && o + bytes <= data.byteLength; k++, o += bytes) {
        const kind = data.getUint8(o + 10), ground = surfaces[kind & 15], shape = shapes[kind >> 4]
        if (!ground || !shape) continue
        this.keep({
          // The far edge of a patch belongs to the next one.
          x: (i + Math.min(65534, data.getUint16(o)) / 65535) * cell,
          z: (j + Math.min(65534, data.getUint16(o + 2)) / 65535) * cell,
          heading: data.getUint16(o + 4) / 65535 * 2 * Math.PI,
          length: data.getUint8(o + 6) / 255 * stretch,
          width: data.getUint8(o + 7) / 255 * scale.widest,
          depth: Math.min(deepest, data.getUint16(o + 8) / 65535 * scale.field),
          ground, shape, order: this.order++,
          snow: e.snow - data.getUint8(o + 11) / 255 * buried, fill: e.fill, wear: e.wear,
        })
      }
    }
    return true
  }
}
