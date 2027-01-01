import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { localPoint, smooth, type Strip } from '../land'
import { reflectLayer } from '../render/reflection'
import type { Obstacle } from '../world'
import type { Marks } from './marks'
import { finish, panelUV } from './materials'
import type { Parked } from './parked'
import { solid } from './solid'

export const cream = 0xe6d9bb,
  iron = 0x41484a,
  timber = 0x85634a,
  red = 0xad4229,
  black = 0x222124
export const sides = [-1, 1]
type Part = { pose: T.Object3D; color: number; geo?: T.BufferGeometry; tile: number }
type Point = [number, number, number]
type Lamp = { at: T.Vector3; power: number; aim?: T.Vector3 }
/** How near something must stand to a porch bulb to be lit, and the longest way to a lamp that is kept, m. */
const lampReach = 5
export const lampSpan = 32
/** How many lamps light one place on the ground at most. */
export const shared = 4
export type Parts = Pick<Yard, 'box' | 'rod' | 'shape'>

const instancedDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })

// Author in metres, relative to the centre of each runway. Batch the coarse
// shell separately so it can stay visible after the joinery disappears.
export class Yard {
  private parts: Part[] = []
  private footprints: T.PlaneGeometry[] = []
  private lit: T.BufferGeometry[] = []
  private lamps: Lamp[] = []
  /** Where someone stands to open each door. */
  readonly doors: { x: number; z: number }[] = []
  /** Airplanes tied down here. Each kind is drawn from one shared mesh. */
  readonly parked: Parked[] = []
  constructor(
    readonly s: Pick<Strip, 'x' | 'y' | 'z' | 'cos' | 'sin' | 'type' | 'width' | 'length'> & { outlying?: boolean },
    readonly obstacles: Obstacle[],
  ) {}

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, tile?: number) {
    const pose = new T.Object3D()
    pose.position.set(x, y, z)
    pose.scale.set(w, h, d)
    const geo = tile === undefined ? undefined : new T.BoxGeometry()
    if (tile === finish.beam) alongGrain(geo!, [w, h, d], x * 1.7 + y * 3.1 + z * 2.3)
    this.parts.push({ pose, color, tile: tile ?? 0, geo })
    return pose
  }

  shape(color: number, geo: T.BufferGeometry, x: number, y: number, z: number, tile = 0) {
    const pose = new T.Object3D()
    pose.position.set(x, y, z)
    this.parts.push({ pose, color, geo, tile })
    return pose
  }

  rod(color: number, a: Point, b: Point, r: number, end = r, segments = 8, tile = 0) {
    const dir = new T.Vector3(...b).sub(new T.Vector3(...a))
    const pose = this.shape(
      color,
      new T.CylinderGeometry(end, r, dir.length(), segments),
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      (a[2] + b[2]) / 2,
      tile,
    )
    pose.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize())
    return pose
  }

  // Bake a local assembly into this yard without adding a scene node or draw.
  place(x: number, y: number, z: number, yaw: number, emit: (parts: Parts) => void, tilt = 0) {
    const first = this.parts.length
    emit(this)
    if (!x && !y && !z && !yaw && !tilt) return
    const rotation = new T.Quaternion().setFromEuler(new T.Euler(0, yaw, tilt, 'YXZ'))
    const offset = new T.Vector3(x, y, z)
    for (let i = first; i < this.parts.length; i++) {
      const { pose } = this.parts[i]
      pose.position.applyQuaternion(rotation).add(offset)
      pose.quaternion.premultiply(rotation)
    }
  }

  /** A yard for one building, at a height and heading of its own in the world. */
  stand(x: number, y: number, z: number, heading: number) {
    return new Yard({ ...this.s, x, y, z, cos: Math.cos(heading), sin: Math.sin(heading) }, this.obstacles)
  }

  /** Take in a yard that stands elsewhere, so both draw as one. Its shadows and mud are laid on `ground`, or on a floor at that height. */
  adopt(other: Yard, ground: number | ((x: number, z: number) => number)) {
    const { s } = this, { s: o } = other
    const dx = o.x - s.x, dz = o.z - s.z
    const move = new T.Matrix4().compose(
      new T.Vector3(dx * s.cos + dz * s.sin, o.y - s.y, dz * s.cos - dx * s.sin),
      new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(s.sin, s.cos) - Math.atan2(o.sin, o.cos)),
      new T.Vector3(1, 1, 1),
    )
    const turn = new T.Quaternion().setFromRotationMatrix(move)
    for (const part of other.parts) {
      part.pose.position.applyMatrix4(move)
      part.pose.quaternion.premultiply(turn)
      this.parts.push(part)
    }
    for (const patch of [...other.footprints, ...other.lit]) {
      const p = patch.attributes.position
      if (typeof ground === 'number') patch.userData.floor = true
      for (let i = 0; i < p.count; i++) {
        const at = localPoint(o, p.getX(i), p.getZ(i))
        p.setY(i, p.getY(i) + (typeof ground === 'number' ? ground : ground(at.x, at.z)) - o.y)
      }
      patch.applyMatrix4(move)
    }
    const point = new T.Vector3()
    for (const { attributes: { lampAt, lampAim } } of other.lit) for (let i = 0; i < lampAt.count; i++) {
      point.fromBufferAttribute(lampAt, i).applyMatrix4(move)
      lampAt.setXYZ(i, point.x, point.y, point.z)
      point.fromBufferAttribute(lampAim, i).applyQuaternion(turn)
      lampAim.setXYZ(i, point.x, point.y, point.z)
    }
    this.footprints.push(...other.footprints)
    this.lit.push(...other.lit)
    this.lamps.push(...other.lamps.map(({ at, power, aim }) => ({ at: at.clone().applyMatrix4(move), power, aim: aim?.clone().applyQuaternion(turn) })))
    other.parts = []
    other.footprints = []
    other.lit = []
  }

  solid(x: number, z: number, w: number, h: number, d: number, y = 0, contact = y === 0 && w * d > 1) {
    // The sun shadow only covers 72 m. Keep a soft contact patch under
    // large objects beyond that radius, including in overcast weather.
    // Floor-mounted equipment can also sit on a raised concrete slab.
    if (contact) {
      const fade = y ? Math.min(1.1, w, d) : 1.1
      const footprint = new T.PlaneGeometry(w + fade, d + fade, 4, 4)
      footprint.rotateX(-Math.PI / 2).translate(x, y ? y + 0.003 : 0.023, z)
      const shade = new T.BufferAttribute(new Float32Array(25 * 4), 4)
      for (let j = 0; j < 25; j++) {
        const edge = Math.max(Math.abs((j % 5) - 2), Math.abs(Math.floor(j / 5) - 2))
        shade.setXYZW(j, 0, 0, 0, edge === 2 ? 0 : edge === 1 ? 0.37 : 0.65)
      }
      footprint.setAttribute('color', shade)
      this.footprints.push(footprint)
    }
    const s = this.s, at = localPoint(s, x, z)
    this.obstacles.push(solid(at.x, s.y + y, at.z, w, h, d, Math.atan2(s.sin, s.cos)))
  }

  /** A lamp that lights what stands about it after dark. A porch bulb has a power of 1. A window or open door lights only what lies the way it faces. */
  lamp(x: number, y: number, z: number, power = 1, aim?: Point) {
    this.lamps.push({ at: new T.Vector3(x, y, z), power, aim: aim && new T.Vector3(...aim) })
  }

  /** The light of such a lamp on the ground below it, or on a floor at height `floor`. */
  pool(x: number, y: number, z: number, power = 1, aim?: Point, floor = 0) {
    const r = lampReach * Math.sqrt(power) * 1.3, cells = r > 6 ? 10 : 4
    // What comes out of a wall lies in front of it.
    const patch = new T.PlaneGeometry(aim ? r : 2 * r, 2 * r, aim ? cells / 2 : cells, cells).rotateX(-Math.PI / 2)
    if (aim) patch.translate(r / 2, 0, 0).rotateY(-Math.atan2(aim[2], aim[0]))
    patch.translate(x, floor + 0.03, z)
    const { count } = patch.attributes.position, at = new Float32Array(4 * count), out = new Float32Array(4 * count)
    for (let i = 0; i < count; i++) {
      at.set([x, y, z, r], 4 * i)
      out.set([...aim ?? [0, 0, 0], power], 4 * i)
    }
    patch.deleteAttribute('uv')
    patch.setAttribute('lampAt', new T.BufferAttribute(at, 4))
    patch.setAttribute('lampAim', new T.BufferAttribute(out, 4))
    this.lit.push(patch)
  }

  /** Trodden earth. Under a `roof` the rain never reaches, it is thin and holds no water. */
  mud(x: number, z: number, w: number, d: number, roof = false) {
    const patch = new T.PlaneGeometry(w, d, 12, 12)
    patch.rotateX(-Math.PI / 2).translate(x, 0.015, z)
    const uv = patch.attributes.uv
    const color = new T.BufferAttribute(new Float32Array(uv.count * 4), 4)
    for (let i = 0; i < uv.count; i++) {
      const r = Math.hypot(2 * uv.getX(i) - 1, 2 * uv.getY(i) - 1)
      color.setXYZW(i, 0.078, 0.054, 0.034, Math.min(roof ? 0.5 : 0.94, Math.max(0, (1 - r) * 2.7)))
    }
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  /** Ground trodden bare along a line, ragged at both sides. Colours are linear. */
  path(points: readonly { x: number; z: number }[], width: number, strength: number, tone: readonly [number, number, number] = [0.13, 0.095, 0.062], step = 1.4) {
    const line = new T.CurvePath<T.Vector2>()
    for (let i = 1; i < points.length; i++) line.add(new T.LineCurve(new T.Vector2(points[i - 1].x, points[i - 1].z), new T.Vector2(points[i].x, points[i].z)))
    const length = line.getLength()
    if (length < 0.5) return
    const steps = Math.max(1, Math.ceil(length / step)), across = Math.max(4, Math.ceil(width / Math.min(2, step))), edge = Math.min(0.31 * width, 3)
    const ribbon = new T.PlaneGeometry(1, 1, across, steps), { position, uv } = ribbon.attributes
    const color = new T.BufferAttribute(new Float32Array(position.count * 4), 4), a = new T.Vector2(), b = new T.Vector2()
    for (let j = 0; j <= steps; j++) {
      line.getPointAt(Math.max(0, (j - 0.5) / steps), a)
      line.getPointAt(Math.min(1, (j + 0.5) / steps), b)
      const dx = b.x - a.x, dz = b.y - a.y, d = Math.hypot(dx, dz) || 1, at = line.getPointAt(j / steps)
      // A lane runs on into what it leads to. A whole yard thins out at its ends as at its sides.
      const out = Math.min(j, steps - j) * length / steps, fade = Math.min(1, width > 20 ? out / edge : out / 1.2 + 0.25)
      for (let i = 0; i <= across; i++) {
        const k = j * (across + 1) + i, t = i / across - 0.5
        position.setXYZ(k, at.x + dz / d * t * width, 0.018, at.y - dx / d * t * width)
        uv.setXY(k, 0.5, 0.5)
        color.setXYZW(k, ...tone, strength * fade * Math.min(1, (0.5 - Math.abs(t)) * width / edge))
      }
    }
    ribbon.setAttribute('color', color)
    this.footprints.push(ribbon)
  }

  /** Ground coloured point by point over a plot and `out` metres round it. Colours are linear, with their strength last. */
  sheet(plot: readonly { x: number; z: number }[], out: number, step: number, paint: (x: number, z: number) => [number, number, number, number]) {
    const [x0, x1, z0, z1] = [Math.min(...plot.map(p => p.x)) - out, Math.max(...plot.map(p => p.x)) + out, Math.min(...plot.map(p => p.z)) - out, Math.max(...plot.map(p => p.z)) + out]
    const patch = new T.PlaneGeometry(x1 - x0, z1 - z0, Math.ceil((x1 - x0) / step), Math.ceil((z1 - z0) / step))
    patch.rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0.018, (z0 + z1) / 2)
    const { position, uv } = patch.attributes, color = new T.BufferAttribute(new Float32Array(position.count * 4), 4)
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, 0.5, 0.5)
      color.setXYZW(i, ...paint(position.getX(i), position.getZ(i)))
    }
    patch.setAttribute('color', color)
    // Drop what holds no colour at all.
    const index = patch.index!, kept: number[] = []
    for (let i = 0; i < index.count; i += 3) {
      const face = [0, 1, 2].map(k => index.getX(i + k))
      if (face.some(k => color.getW(k) > 0)) kept.push(...face)
    }
    patch.setIndex(kept)
    this.footprints.push(patch)
  }

  // Follow the axle, offsetting each wheel along the local normal. Keep the
  // curves in the same ground batch as the damp patches and building shadows.
  tracks(path: T.Curve<T.Vector2>, halfAxle: number, strength: number) {
    const length = path.getLength()
    const steps = Math.ceil(length * 1.6)
    const points = path.getSpacedPoints(steps)
    const tangent = new T.Vector2()
    for (const side of sides) {
      const ribbon = new T.PlaneGeometry(1, 1, 4, steps)
      const { position, uv } = ribbon.attributes
      const color = new T.BufferAttribute(new Float32Array(position.count * 4), 4)
      for (let j = 0; j <= steps; j++) {
        tangent.subVectors(points[Math.min(j + 1, steps)], points[Math.max(j - 1, 0)]).normalize()
        const along = j * length / steps
        const fade = Math.min(1, along / .8, (length - along) / 4)
        const wander = .024 * Math.sin(along * .93) + .012 * Math.sin(along * 2.1)
        for (let i = 0; i < 5; i++) {
          const k = 5 * j + i, offset = i - 2
          const across = side * halfAxle + wander + offset * .13
          position.setXYZ(k, points[j].x + tangent.y * across, .012, points[j].y - tangent.x * across)
          // Negative V encodes distance travelled on the wheel strips only.
          uv.setY(k, -1 - along)
          color.setXYZW(k, .023, .016, .011, strength * fade * (1 - .25 * offset ** 2))
        }
      }
      ribbon.setAttribute('color', color)
      this.footprints.push(ribbon)
    }
  }

  /** Lime swept onto the stones by hand, thin where wheels have scattered it. */
  lime(x: number, z: number, w: number, d: number, strength: number) {
    const patch = new T.PlaneGeometry(w + 0.3, d + 0.3, 8, 24)
    patch.rotateX(-Math.PI / 2).translate(x, 0.012, z)
    const { uv } = patch.attributes
    const color = new T.BufferAttribute(new Float32Array(uv.count * 4), 4)
    for (let i = 0; i < uv.count; i++) {
      const edge = Math.min((0.5 - Math.abs(uv.getX(i) - 0.5)) * w, (0.5 - Math.abs(uv.getY(i) - 0.5)) * d)
      color.setXYZW(i, 0.52, 0.505, 0.465, strength * Math.min(1, edge / 0.32))
    }
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  shade(parent: T.Group, marks: Marks, near: Yard) {
    this.takeMarks(near)
    layMarks(parent, this.marks(), marks)
  }

  /** Draw another yard's ground marks with this one's. */
  takeMarks(other: Yard) {
    this.footprints.push(...other.footprints)
    this.lit.push(...other.lit)
    other.footprints = []
    other.lit = []
  }

  /** Mud, tracks and contact shadows as one geometry, and lamplight as another. */
  marks(): Laid {
    const join = (patches: T.BufferGeometry[]) => {
      if (!patches.length) return
      // What lies on the land rides it. What lies on a floor stays there.
      for (const patch of patches) patch.setAttribute('onLand', new T.BufferAttribute(new Uint8Array(patch.attributes.position.count).fill(patch.userData.floor ? 0 : 1), 1))
      const merged = mergeGeometries(patches)
      for (const patch of patches) patch.dispose()
      // They take the light of flat ground.
      const { normal } = merged.attributes
      for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0)
      return merged
    }
    const laid = { ground: join(this.footprints), pools: join(shareLight(this.lit)) }
    this.footprints = []
    this.lit = []
    return laid
  }

  bake(parent: T.Group, material: T.Material, trim: T.Material, cast: boolean) {
    dress(parent, this.pieces(), material, trim, cast)
  }

  /** Finds the lamps that may reach a box. A town has hundreds, and tens of thousands of parts. */
  private lampsBy() {
    const cell = 12, near = new Map<string, Lamp[]>()
    for (const l of this.lamps) {
      const r = lampReach * Math.sqrt(l.power)
      for (let i = Math.floor((l.at.x - r) / cell); i <= Math.floor((l.at.x + r) / cell); i++)
        for (let j = Math.floor((l.at.z - r) / cell); j <= Math.floor((l.at.z + r) / cell); j++) {
          const list = near.get(i + ',' + j)
          if (list) list.push(l)
          else near.set(i + ',' + j, [l])
        }
    }
    return ({ min, max }: T.Box3) => {
      const [a, b, c, d] = [min.x, max.x, min.z, max.z].map(n => Math.floor(n / cell))
      if (a === b && c === d) return near.get(a + ',' + c) ?? []
      const found = new Set<Lamp>()
      for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) near.get(i + ',' + j)?.forEach(l => found.add(l))
      return found
    }
  }

  /** Everything built here as bare numbers, which a worker can hand over. */
  pieces(): Pieces {
    const boxes = this.parts.filter((p) => !p.geo), out: Pieces = {}
    if (boxes.length) {
      const matrices = new Float32Array(16 * boxes.length), colors = new Float32Array(3 * boxes.length), color = new T.Color()
      boxes.forEach(({ pose, color: tint }, i) => {
        pose.updateMatrix()
        pose.matrix.toArray(matrices, 16 * i)
        color.setHex(tint).toArray(colors, 3 * i)
      })
      out.boxes = { matrices, colors }
    }
    const lampsBy = this.lampsBy()
    const parts: T.BufferGeometry[] = [], panes: T.BufferGeometry[] = [], middle = new T.Vector3(), way = new T.Vector3()
    for (const { pose, color, geo, tile } of this.parts) {
      if (!geo) continue
      pose.updateMatrix()
      geo.applyMatrix4(pose.matrix)
      if (tile === finish.pane) {
        panes.push(geo)
        continue
      }
      panelUV(tile, geo.attributes.uv)
      const count = geo.attributes.position.count
      const colors = new T.BufferAttribute(new Uint8Array(count * 3), 3, true)
      const tint = new T.Color(color)
      for (let i = 0; i < count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b)
      geo.setAttribute('color', colors)
      geo.setAttribute('finishId', new T.BufferAttribute(new Uint8Array(count).fill(tile), 1))
      // The way to the nearest lamp, from each corner. Between corners it stays exact, so a wall
      // needs no more of them to carry a pool of light.
      const reach = new Int16Array(count * 4), p = geo.attributes.position
      if (this.lamps.length) {
        geo.computeBoundingBox()
        geo.boundingBox!.getCenter(middle)
        const strength = ({ at, power, aim }: Lamp) => aim && way.subVectors(middle, at).dot(aim) < 0.3 ? 0 : power / at.distanceToSquared(middle)
        let most = 0, best = this.lamps[0]
        for (const l of lampsBy(geo.boundingBox!)) {
          const own = strength(l)
          if (own > most) [most, best] = [own, l]
        }
        const { at: lamp, power } = best
        if (most && geo.boundingBox!.distanceToPoint(lamp) < lampReach * Math.sqrt(power))
          for (let i = 0; i < count; i++)
            reach.set([lamp.x - p.getX(i), lamp.y - p.getY(i), lamp.z - p.getZ(i), power].map(n => Math.round((32767 * Math.max(-lampSpan, Math.min(lampSpan, n))) / lampSpan)), 4 * i)
      }
      geo.setAttribute('lamp', new T.BufferAttribute(reach, 4, true))
      parts.push(geo)
    }
    if (parts.length) {
      out.merged = mergeGeometries(parts)
      for (const part of parts) part.dispose()
    }
    if (panes.length) {
      out.panes = mergeGeometries(panes)
      for (const pane of panes) pane.dispose()
    }
    this.parts = []
    return out
  }
}

type Pool = { at: T.Vector4; aim: T.Vector4; level: number | undefined; cells: T.Vector3[][]; faces: boolean }
/** What a lamp throws on level ground at a place, as the pools' own shader reckons it. */
function glow({ at, aim, faces }: Pool, p: T.Vector3) {
  const x = at.x - p.x, y = at.y - p.y, z = at.z - p.z, gap = x * x + y * y + z * z, far = Math.sqrt(gap), up = y / far
  const lit = Math.max(0, up) * (faces ? Math.max(0, -(x * aim.x + y * aim.y + z * aim.z) / far / Math.hypot(aim.x, aim.y, aim.z)) : smooth(-0.18, 0.12, up))
  return (lit * aim.w) / (0.16 + gap) * (1 - smooth(0.45, 1, Math.hypot(x, z) / at.w))
}

/**
 * Pools of light make what lies under them brighter, so two that overlap would do it twice over. Each
 * piece is told what other lamps reach it, and is drawn only where its own is the strongest.
 */
function shareLight(patches: T.BufferGeometry[]) {
  const pools = patches.map((patch): Pool => {
    const { position, lampAt, lampAim } = patch.attributes, index = patch.index!, cells: T.Vector3[][] = []
    const corner = (i: number) => new T.Vector3().fromBufferAttribute(position, index.getX(i))
    // A plane's cells are two triangles each: a b d, b c d.
    for (let i = 0; i < index.count; i += 6) cells.push([corner(i), corner(i + 1), corner(i + 4), corner(i + 2)])
    const aim = new T.Vector4().fromArray(lampAim.array)
    return { at: new T.Vector4().fromArray(lampAt.array), aim, faces: Math.hypot(aim.x, aim.y, aim.z) > 0.1, cells, level: patch.userData.floor ? position.getY(0) : undefined }
  })
  const out: T.BufferGeometry[] = []
  pools.forEach((own, n) => {
    const near = pools.filter((o) => o !== own && Math.hypot(o.at.x - own.at.x, o.at.z - own.at.z) < o.at.w + own.at.w &&
      (own.level === undefined ? o.level === undefined : o.level !== undefined && Math.abs(o.level - own.level) < 0.3))
    const points: number[] = [], lamps = Array.from({ length: 2 * shared }, () => [] as number[]), index: number[] = []
    for (const cell of own.cells) {
      const spots = [...cell, cell[0].clone().add(cell[2]).multiplyScalar(0.5)], here = spots.map(p => glow(own, p))
      if (here.every(l => l < 0.0004)) continue
      const others = near.map(pool => { const there = spots.map(p => glow(pool, p)); return { pool, most: Math.max(...there), over: there.every((l, k) => l > 1.3 * here[k]) } })
        .filter(o => o.most > 0.0004).sort((a, b) => b.most - a.most)
      // Another lamp outshines it all over this piece.
      if (others.some(o => o.over)) continue
      const first = points.length / 3, lit = [own, ...others.slice(0, shared - 1).map(o => o.pool)]
      for (const p of cell) {
        points.push(p.x, p.y, p.z)
        for (let i = 0; i < shared; i++) {
          lamps[2 * i].push(...lit[i]?.at ?? [0, 0, 0, 0])
          lamps[2 * i + 1].push(...lit[i]?.aim ?? [0, 0, 0, 0])
        }
      }
      index.push(first, first + 1, first + 3, first + 1, first + 2, first + 3)
    }
    if (!points.length) return
    const piece = new T.BufferGeometry()
    piece.setAttribute('position', new T.Float32BufferAttribute(points, 3))
    piece.setAttribute('normal', new T.Float32BufferAttribute(points.length, 3))
    for (let i = 0; i < shared; i++) {
      piece.setAttribute('lamp' + i, new T.Float32BufferAttribute(lamps[2 * i], 4))
      piece.setAttribute('aim' + i, new T.Float32BufferAttribute(lamps[2 * i + 1], 4))
    }
    piece.setIndex(index)
    piece.userData.floor = patches[n].userData.floor
    out.push(piece)
  })
  for (const patch of patches) patch.dispose()
  return out
}

export type Pieces = { boxes?: { matrices: Float32Array; colors: Float32Array }; merged?: T.BufferGeometry; panes?: T.BufferGeometry }
export type Laid = { ground?: T.BufferGeometry; pools?: T.BufferGeometry }

/** Lay out a box of solid timber so its grain runs the long way, each stick cut from a log of its own. A sawn end starts at 100. */
function alongGrain(geo: T.BufferGeometry, size: Point, seed: number) {
  const { position, normal, uv } = geo.attributes, long = size.indexOf(Math.max(...size)), log = 1e4 + 37.7 * seed
  const [u0, v0] = [log % 23, (log * 1.37) % 17]
  for (let i = 0; i < uv.count; i++) {
    const at = [position.getX(i) * size[0], position.getY(i) * size[1], position.getZ(i) * size[2]]
    const face = [normal.getX(i), normal.getY(i), normal.getZ(i)].findIndex(n => Math.abs(n) > 0.5)
    const [a, b] = [0, 1, 2].filter(k => k !== face)
    if (face === long) uv.setXY(i, 100 + at[a], v0 + at[b])
    else uv.setXY(i, u0 + at[long], v0 + at[a === long ? b : a] + 0.61 * face)
  }
}

/** Draw what a yard holds, in one batch of boxes and one of everything else. */
export function dress(parent: T.Group, { boxes, merged, panes }: Pieces, material: T.Material, trim: T.Material, cast: boolean) {
  const add = (mesh: T.Mesh) => {
    mesh.receiveShadow = true
    mesh.castShadow = cast
    if (cast) mesh.layers.enable(reflectLayer)
    parent.add(mesh)
  }
  if (boxes) {
    const instances = new T.InstancedMesh(new T.BoxGeometry(), trim, boxes.matrices.length / 16)
    instances.instanceMatrix = new T.InstancedBufferAttribute(boxes.matrices, 16)
    instances.instanceColor = new T.InstancedBufferAttribute(boxes.colors, 3)
    instances.geometry.addEventListener('dispose', () => instances.dispose())
    if (cast) instances.customDepthMaterial = instancedDepthMaterial
    add(instances)
  }
  if (merged) add(new T.Mesh(merged, material))
  if (panes && material.userData.panes) {
    // Over the water behind them.
    const mesh = new T.Mesh(panes, material.userData.panes)
    mesh.renderOrder = 3.5
    parent.add(mesh)
  }
}

export function layMarks(parent: T.Group, { ground, pools }: Laid, materials: Marks) {
  if (ground) {
    const mesh = new T.Mesh(ground, materials.ground)
    mesh.receiveShadow = true
    parent.add(mesh)
  }
  if (pools) {
    // It lights the marks too, so it is drawn after them.
    const mesh = new T.Mesh(pools, materials.pools)
    mesh.receiveShadow = true
    mesh.renderOrder = 1
    parent.add(mesh)
  }
}
