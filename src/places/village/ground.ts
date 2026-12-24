import * as T from 'three'
import { finish as f } from '../materials'
import type { Point } from '../solid'
import { black, iron, sides, timber, type Yard } from '../yard'
import { mix, type Land } from './site'
import { Path } from './path'

/** Every upright stands in the ground this deep, so frost, detail and slope never leave it hanging. */
export const buried = 0.5
export type Post = Point & { foot: number; top: number }
export type Node = Point & { top: number }
export type Walk = { nodes: Node[]; width: number; posts: Post[] }

const bay = 2.25
const deck = 0.07

/**
 * A plank walk. Its deck runs straight from post to post and is lifted wherever
 * the ground between them would come through. `from` and `to` set the ends level
 * with a step or another walk.
 */
export function layWalk(path: Path, width: number, land: Land, from = -Infinity, to = -Infinity): Walk {
  const points = path.stations(bay)
  const nodes: Node[] = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)]
    const d = Math.hypot(b.x - a.x, b.z - a.z), nx = (a.z - b.z) / d, nz = (b.x - a.x) / d
    const under = [-0.5, 0, 0.5].map(k => land.ground(p.x + nx * k * width, p.z + nz * k * width))
    return { ...p, top: Math.max(...under) + 0.21 }
  })
  const last = nodes.length - 1
  nodes[0].top = Math.max(nodes[0].top, from)
  nodes[last].top = Math.max(nodes[last].top, to)
  for (let i = 1; i <= last; i++) {
    const a = nodes[i - 1], b = nodes[i], d = Math.hypot(b.x - a.x, b.z - a.z)
    let lift = 0
    for (const t of [0.2, 0.4, 0.6, 0.8])
      for (const k of [-0.5, 0.5]) {
        const x = a.x + (b.x - a.x) * t - (b.z - a.z) / d * k * width
        const z = a.z + (b.z - a.z) * t + (b.x - a.x) / d * k * width
        lift = Math.max(lift, land.ground(x, z) + 0.13 - a.top - (b.top - a.top) * t)
      }
    a.top += lift
    b.top += lift
  }
  // No bay is steeper than a stair, or than the two ends demand.
  const run = path.length / last
  const drop = run * Math.max(0.5, Math.abs(nodes[0].top - nodes[last].top) / path.length)
  for (let i = 1; i <= last; i++) nodes[i].top = Math.max(nodes[i].top, nodes[i - 1].top - drop)
  for (let i = last; i > 0; i--) nodes[i - 1].top = Math.max(nodes[i - 1].top, nodes[i].top - drop)
  const posts = nodes.flatMap((n, i) => {
    const a = nodes[Math.max(0, i - 1)], b = nodes[Math.min(last, i + 1)], d = Math.hypot(b.x - a.x, b.z - a.z)
    return sides.map(k => {
      const x = n.x - (b.z - a.z) / d * k * width * 0.36, z = n.z + (b.x - a.x) / d * k * width * 0.36
      return { x, z, foot: land.ground(x, z) - buried, top: n.top - deck }
    })
  })
  return { nodes, width, posts }
}

/** Height of a walk's deck beside a point. */
export function deckAt(walk: Walk, x: number, z: number) {
  const { s } = new Path(walk.nodes).nearest(x, z)
  let run = 0
  for (let i = 1; i < walk.nodes.length; i++) {
    const a = walk.nodes[i - 1], b = walk.nodes[i], d = Math.hypot(b.x - a.x, b.z - a.z)
    if (s <= run + d || i === walk.nodes.length - 1) return a.top + (b.top - a.top) * Math.min(1, (s - run) / d)
    run += d
  }
  return walk.nodes[0].top
}

const planks = [0x8f7963, 0x7f6954, 0x90816d, 0x645446, 0x786956]
export function buildWalk(yard: Yard, walk: Walk) {
  const { nodes, width, posts } = walk
  for (const p of posts) {
    const y = yard.stand(p.x, 0, p.z, 0)
    y.box(timber, 0, (p.foot + p.top) / 2, 0, 0.11, p.top - p.foot, 0.11)
    yard.adopt(y, flat)
  }
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1], b = nodes[i], run = Math.hypot(b.x - a.x, b.z - a.z), rise = b.top - a.top
    // Local z runs along the bay, from a to b.
    const y = yard.stand((a.x + b.x) / 2, (a.top + b.top) / 2, (a.z + b.z) / 2, Math.atan2(a.x - b.x, b.z - a.z))
    const pitch = Math.atan2(-rise, run), steps = Math.abs(rise) / run > 0.19
    const treads = Math.max(1, Math.ceil(Math.abs(rise) / (steps ? 0.18 : 0.1)))
    for (const k of sides)
      y.box(0x47362b, k * width * 0.36, -deck - 0.06, 0, 0.09, 0.13, Math.hypot(run, rise)).rotation.x = pitch
    const n = steps ? treads : Math.max(1, Math.round(run / 0.28)), size = run / n
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n - 0.5, roll = mix(mix(Math.round(a.x * 50), Math.round(a.z * 50)), j)
      const board = y.box(planks[roll % 5], 0, rise * t - deck / 2, run * t, width + (roll % 7) * 0.012, deck, size - 0.016)
      if (!steps) board.rotation.x = pitch
    }
    for (let j = 0; j < treads; j++) {
      const t = (j + 0.5) / treads - 0.5
      y.solid(0, run * t, width, 0.2, run / treads, rise * t - 0.2, false)
    }
    yard.adopt(y, flat)
  }
}
const flat = () => 0

export type Fence = { posts: Post[]; bays: [number, number][]; height: number; style: 'picket' | 'wire' }

/**
 * A fence with three heights: post feet follow the ground, rails run straight
 * from post to post, and each picket is cut to the ground beneath it.
 */
export function layFence(outline: readonly Point[], gate: Point, height: number, style: Fence['style'], land: Land): Fence {
  const posts: Post[] = [], bays: Fence['bays'] = []
  const add = (p: Point) => {
    const y = land.ground(p.x, p.z)
    return posts.push({ x: p.x, z: p.z, foot: y - buried, top: y + height + 0.1 }) - 1
  }
  const first = add(outline[0])
  let from = first
  for (let i = 0; i < outline.length; i++) {
    const side = new Path([outline[i], outline[(i + 1) % outline.length]]), to = side.nearest(gate.x, gate.z)
    const stops = to.distance < 0.6 ? [to.s - 1.1, to.s + 1.1] : []
    const cuts = [0, ...stops, side.length]
    for (let j = 1; j < cuts.length; j++) {
      const open = stops.length > 0 && j === 2, size = cuts[j] - cuts[j - 1]
      const n = open ? 1 : Math.max(1, Math.round(size / bay))
      for (let k = 1; k <= n; k++) {
        const end = i === outline.length - 1 && j === cuts.length - 1 && k === n
        const next = end ? first : add(side.point(cuts[j - 1] + size * k / n))
        if (!open) bays.push([from, next])
        from = next
      }
    }
  }
  return { posts, bays, height, style }
}

export function buildFence(yard: Yard, fence: Fence, land: Land) {
  const { posts, bays, height, style } = fence, picket = style === 'picket'
  for (const p of posts) {
    const y = yard.stand(p.x, 0, p.z, 0)
    y.box(picket ? 0xc9c3b2 : iron, 0, (p.foot + p.top) / 2, 0, picket ? 0.1 : 0.06, p.top - p.foot, picket ? 0.1 : 0.06)
    y.solid(0, 0, 0.1, p.top - p.foot, 0.1, p.foot, false)
    yard.adopt(y, flat)
  }
  for (const [i, j] of bays) {
    const a = posts[i], b = posts[j], run = Math.hypot(b.x - a.x, b.z - a.z)
    const ya = a.top - 0.1 - height, yb = b.top - 0.1 - height, mid = (ya + yb) / 2, rise = yb - ya
    const y = yard.stand((a.x + b.x) / 2, mid, (a.z + b.z) / 2, Math.atan2(a.x - b.x, b.z - a.z))
    const rail = (h: number, size: number, color: number) => {
      y.box(color, 0, h * height, 0, size * 0.6, size, Math.hypot(run, rise)).rotation.x = Math.atan2(-rise, run)
    }
    let low = Math.min(ya, yb)
    const n = Math.max(1, Math.floor(run / 0.19))
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t
      const ground = land.ground(x, z)
      low = Math.min(low, ground)
      if (!picket) continue
      const foot = ground + 0.05 - mid, top = Math.max(foot + 0.1, rise * (t - 0.5) + height * (0.96 + 0.05 * Math.sin(k * 7 + a.x)))
      y.box(k % 4 ? 0xcfc9b8 : 0xb3ac9b, 0.05, (foot + top) / 2, run * (t - 0.5), 0.022, top - foot, 0.095)
    }
    if (picket) for (const h of [0.26, 0.82]) rail(h, 0.08, 0xbab3a2)
    else {
      for (const h of [0.08, 0.3, 0.52, 0.74]) rail(h, 0.014, 0x7d8480)
      rail(1, 0.05, iron)
    }
    y.solid(0, 0, picket ? 0.12 : 0.07, height + Math.abs(rise) / 2 + mid - low, run, low - mid, false)
    yard.adopt(y, flat)
  }
}

export type Wire = { from: T.Vector3Tuple; to: T.Vector3Tuple; sag: number }

/** Poles in the ground, tall enough that the slack wire clears it by 5.5 m everywhere. */
export function layPoles(at: readonly Point[], land: Land): Post[] {
  const poles = at.map(p => {
    const y = land.ground(p.x, p.z)
    return { ...p, foot: y - 1.3, top: y + 8.2 }
  })
  for (let i = 1; i < poles.length; i++) {
    const a = poles[i - 1], b = poles[i], sag = slack(a, b)
    let lift = 0
    for (let t = 0.1; t < 0.95; t += 0.1)
      lift = Math.max(lift, land.ground(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) + 5.5 - (a.top + (b.top - a.top) * t - 4 * sag * t * (1 - t)))
    a.top += lift
    b.top += lift
  }
  return poles
}
const slack = (a: Point, b: Point) => 0.022 * Math.hypot(b.x - a.x, b.z - a.z)

export function buildPoles(shell: Yard, near: Yard, poles: readonly Post[], drops: readonly Wire[]) {
  if (!poles.length) return
  const origin = near.stand(poles[0].x, 0, poles[0].z, 0)
  const wire = ({ from, to, sag }: Wire) => {
    const a = new T.Vector3(from[0] - poles[0].x, from[1], from[2] - poles[0].z)
    const b = new T.Vector3(to[0] - poles[0].x, to[1], to[2] - poles[0].z)
    const line = new T.QuadraticBezierCurve3(a, a.clone().add(b).multiplyScalar(0.5).setY((a.y + b.y) / 2 - 2 * sag), b)
    origin.shape(black, new T.TubeGeometry(line, 7, 0.018, 4), 0, 0, 0)
  }
  const arms = poles.map((p, i) => {
    const a = poles[Math.max(0, i - 1)], b = poles[Math.min(poles.length - 1, i + 1)]
    return Math.atan2(a.x - b.x, b.z - a.z)
  })
  poles.forEach((p, i) => {
    const s = shell.stand(p.x, p.foot, p.z, arms[i]), n = near.stand(p.x, p.foot, p.z, arms[i]), h = p.top - p.foot
    s.rod(timber, [0, 0, 0], [0, h, 0], 0.166, 0.099)
    s.solid(0, 0, 0.28, h, 0.28)
    n.box(timber, 0, h - 0.5, 0, 2.6, 0.144, 0.155)
    for (const k of sides) n.rod(0x394d47, [k * 1.16, h - 0.43, 0], [k * 1.16, h - 0.2, 0], 0.078)
    shell.adopt(s, flat)
    near.adopt(n, flat)
    if (!i) return
    for (const k of sides) {
      const tip = (q: Post, a: number): T.Vector3Tuple => [q.x + k * 1.16 * Math.cos(a), q.top - 0.2, q.z + k * 1.16 * Math.sin(a)]
      wire({ from: tip(poles[i - 1], arms[i - 1]), to: tip(p, arms[i]), sag: slack(poles[i - 1], p) })
    }
  })
  for (const drop of drops) wire(drop)
  near.adopt(origin, flat)
}

/** Extend a building's corner posts from its sill down into falling ground. */
export function footings(yard: Yard, spots: readonly [number, number][], size: number, land: Land, at: (u: number, v: number) => Point) {
  for (const [u, v] of spots) {
    const p = at(u, v), foot = land.ground(p.x, p.z) - buried - yard.s.y
    yard.box(0x554339, u, (foot + 0.12) / 2, v, size, 0.12 - foot, size, f.boards)
  }
}
