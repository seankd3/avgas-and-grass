import * as T from 'three'
import { random, surveyAltitude } from '../land'
import survey from '../survey.json'
import type { Obstacle } from '../world'
import { inland, wayGap } from '../worldsim'
import { finish as f } from './materials'
import { sides, Yard } from './yard'

const log = 0x6f553f, deck = [0x93816b, 0x877460, 0x9d8a72]
const reach = 1600

type Spot = { x: number; z: number; y: number; turn: number; roll: number }
type Way = { slope: number; y: number; ground: (x: number, z: number) => number; ramps: { k: number; run: number; path: Spot[] }[] }
type Crossing = { x: number; z: number; span: number; half: number; heading: number }

/** Where a deck lies and how its planks run on to the road, clear of the ground all the way. In the local frame z runs along the
 * road, x across it and y up from the deck, which climbs `slope`. */
export function layout(b: Crossing): Way {
  const sin = Math.sin(b.heading), cos = Math.cos(b.heading), end = b.span / 2, { half } = b
  const spot = (x: number, z: number) => [b.x + x * cos - z * sin, b.z + x * sin + z * cos] as const
  // What the deck has to clear: the bank beside it, the spring flood, and at each end the road a few metres back from the edge.
  const need = sides.map(k => ({ z: k * end, y: surveyAltitude(...spot(0, k * (end + 4))) + 0.08 }))
  const rows = 2 * Math.ceil(b.span / 2)
  for (let i = 0; i <= rows; i++) for (const x of [-half - 0.6, -half / 2, half / 2, half + 0.6]) {
    const z = (i / rows - 0.5) * b.span, p = spot(x, z), wet = inland(...p)
    need.push({ z, y: surveyAltitude(...p) + (wet > 0 ? wet + 1 : 0.2) })
  }
  // Of all straight decks that do, the lowest over the middle.
  let y = -Infinity, slope = 0
  for (const p of need) for (const q of need) if (p.z <= 0 && q.z > 0) {
    const lean = (q.y - p.y) / (q.z - p.z), high = p.y - lean * p.z
    if (high > y) [y, slope] = [high, lean]
  }
  const ground = (x: number, z: number) => surveyAltitude(...spot(x, z)) - y - slope * z
  const ramps = sides.map(k => {
    // The road bends where it leaves the bridge. Down the gap to its nearest edge is the way to its middle.
    const gap = (x: number, z: number) => wayGap(...spot(x, z))
    const middle = [0]
    for (let r = 1; r <= 23; r++) {
      let x = middle[r - 1]
      const z = k * (end + r), way = gap(x + 0.25, z) < gap(x, z) ? 0.25 : -0.25
      for (let n = 0; n < 8 && gap(x + way, z) < gap(x, z); n++) x += way
      middle.push(x)
    }
    // Come down on the road, soon, where it is dry and lies fairly level, and not steeply.
    let best = Infinity, run = 1, to = 0
    for (let r = 2; r <= 22; r++) for (let off = -4; off <= 4; off += 0.5) {
      const x = middle[r] + off, z = k * (end + r), far = 0.05 * r + 0.6 * Math.abs(off)
      if (Math.abs(x) > 0.45 * r || far > best) continue
      const feet = [-half, 0, half].map(d => ground(x + d, z)), high = Math.max(...feet), tip = high - Math.min(...feet)
      // The planks can lean a metre across. On steeper ground the low side would hang.
      const uneven = far + 1.5 * tip * Math.max(1, tip) + 12 * Math.max(0, Math.abs(high + slope * k * r) / r - 0.12)
      if (uneven > best) continue
      const wet = Math.max(...[-half, 0, half].map(d => inland(...spot(x + d, z)))), cost = uneven + (wet > 0.02 ? 1 + 6 * wet : 0)
      if (cost < best) [best, run, to] = [cost, r, x]
    }
    const bend = Math.max(-0.5, Math.min(0.5, (middle[run + 1] - middle[run - 1]) / 2))
    const at = (r: number) => {
      const t = r / run
      return { x: to * t * t * (3 - 2 * t) + bend * run * t * t * (t - 1), lean: 6 * to * t * (1 - t) / run + bend * t * (3 * t - 2) }
    }
    // Its foot lies along the slope of the road there. From the deck to it the planks turn over little by little.
    const last = k * (end + run), side = half + 0.15
    const across = Math.max(-0.2, Math.min(0.2, (ground(to + half, last) - ground(to - half, last)) / (2 * half)))
    const count = Math.ceil(run / 0.5), path: Spot[] = []
    for (let i = 0; i <= count; i++) {
      const r = (i / count) * run, { x, lean } = at(r), z = k * (end + r), roll = across * (i / count) ** 2
      const foot = Math.max(...[-1, -0.5, 0, 0.5, 1].map(d => ground(x + d * side, z - d * side * k * lean) - roll * d * side))
      path.push({ x, z, y: i ? foot + (i < count ? 0.1 : 0.04) : 0, turn: k * Math.atan(lean), roll })
    }
    // Stringers rest on the high places and reach straight between them.
    for (let i = 0; i < count;) {
      let next = i + 1
      const rise = (j: number) => (path[j].y - path[i].y) / (j - i)
      for (let j = next; j <= count; j++) if (rise(j) >= rise(next)) next = j
      const pace = rise(next)
      for (let j = i + 1; j < next; j++) path[j].y = path[i].y + pace * (j - i)
      i = next
    }
    return { k, run, path }
  })
  return { slope, y, ground, ramps }
}

function build(yard: Yard, span: number, half: number, { slope, ground, ramps }: Way, roll: () => number) {
  const wide = half + 0.45, end = span / 2
  // Whole spruce laid from bank to bank, thick end to thin end by turns.
  const stringers = half > 2 ? [-1, -0.36, 0.36, 1] : [-0.8, 0.8]
  stringers.forEach((k, i) => {
    const thick = 0.17 + 0.008 * span, thin = thick * 0.78, x = k * (wide - 0.35), y = -0.1 - thick
    yard.rod(log, [x, y, -end - 0.6], [x, y, end + 0.6], i % 2 ? thick : thin, i % 2 ? thin : thick, 9, f.bark)
  })
  // Cribs of notched logs filled with stone carry each end.
  for (const k of sides)
    for (let layer = 0; layer < 5; layer++) {
      const y = -0.62 - layer * 0.3
      for (const j of sides)
        if (layer % 2) yard.rod(log, [j * (wide - 0.1), y, k * (end + 0.75)], [j * (wide - 0.1), y, k * (end - 1.05)], 0.16, 0.14, 7, f.bark)
        else yard.rod(log, [-wide - 0.3, y, k * (end - 0.15 + j * 0.62)], [wide + 0.3, y, k * (end - 0.15 + j * 0.62)], 0.15, 0.16, 7, f.bark)
    }
  const plank = 0.24
  for (let z = -end; z < end; z += plank) {
    const skew = 0.05 * (roll() - 0.5)
    yard.box(deck[Math.floor(roll() * 3)], 0.12 * (roll() - 0.5), -0.05, z + plank / 2, 2 * wide, 0.09, plank - 0.018, f.boards).rotation.y = skew
  }
  // Kerb logs, spiked down, keep a wheel from going over the side.
  for (const k of sides) yard.rod(log, [k * (wide - 0.12), 0.1, -end], [k * (wide - 0.12), 0.1, end], 0.11, 0.1, 8, f.bark)
  for (const { k, run, path } of ramps) {
    // Planks run on from the end of the deck to where they meet the road, and turn with it.
    const at = (t: number): Spot => {
      const i = Math.min(path.length - 2, Math.floor(t * (path.length - 1))), f = t * (path.length - 1) - i, p = path[i], q = path[i + 1]
      const mix = (key: keyof Spot) => p[key] + (q[key] - p[key]) * f
      return { x: mix('x'), z: mix('z'), y: mix('y'), turn: mix('turn'), roll: mix('roll') }
    }
    const beside = (p: Spot, d: number, drop: number): [number, number, number] => [p.x + d * Math.cos(p.turn), p.y + d * p.roll - drop, p.z - d * Math.sin(p.turn)]
    const count = Math.ceil(Math.hypot(run, path.at(-1)!.x) / plank)
    for (let i = 0; i < count; i++) {
      const { x, y, z, turn, roll: tip } = at((i + 0.5) / count), [p, q] = [at(i / count), at((i + 1) / count)], long = Math.hypot(q.x - p.x, q.z - p.z)
      // Round a bend the planks lap at the inside to close the gap at the outside.
      const wedge = Math.abs(q.turn - p.turn) * (half + 0.15)
      yard.box(deck[Math.floor(roll() * 3)], x + 0.1 * (roll() - 0.5), y - 0.05 + (wedge > 0.01 ? 0.006 * (i % 2) : 0), z, 2 * half + 0.3, 0.09, long + wedge - 0.018, f.boards)
        .rotation.set(-k * Math.atan2(q.y - p.y, long), turn, Math.atan(tip), 'YXZ')
    }
    const spans = Math.ceil(run / 2)
    for (let i = 0; i < spans; i++) {
      const a = at(i / spans), b = at((i + 1) / spans)
      for (const j of sides) yard.rod(log, beside(a, j * (half - 0.3), 0.24), beside(b, j * (half - 0.3), 0.24), 0.14, 0.14, 7, f.bark)
      // Where they hang above the ground, a log across on two posts bears them.
      const posts = sides.map(j => beside(b, j * (half - 0.35), 0.5)), feet = posts.map(([x, , z]) => ground(x, z))
      if (posts.every((p, j) => p[1] - feet[j] < 0.25)) continue
      yard.rod(log, beside(b, -half - 0.15, 0.5), beside(b, half + 0.15, 0.5), 0.13, 0.13, 7, f.bark)
      posts.forEach(([x, y, z], j) => yard.rod(log, [x, feet[j] - 0.4, z], [x, y, z], 0.13, 0.12, 7, f.bark))
    }
    const steps = Math.ceil(run * 1.5)
    for (let i = 0; i < steps; i++) {
      const p = at((i + 0.5) / steps)
      for (const d of [-0.75, -0.25, 0.25, 0.75]) {
        const [x, y, z] = beside(p, d * half, 0)
        yard.solid(x, z, half / 2, 0.3, run / steps, y + slope * z - 0.3, false)
      }
    }
  }
  // The deck may lean. What bears a wheel is laid in level steps.
  const steps = Math.max(1, Math.ceil(Math.abs(slope) * span / 0.08))
  for (let i = 0; i < steps; i++) {
    const z = ((i + 0.5) / steps - 0.5) * span
    yard.solid(0, z, 2 * wide, 0.4, span / steps, slope * z - 0.4, false)
  }
}

/** Log bridges wherever a road or trail meets a stream too deep to ford. */
export function bridges(scene: T.Scene, obstacles: Obstacle[], materials: { material: T.Material; trim: T.Material }) {
  const roots = survey.bridges.map((b, i) => {
    const root = new T.Group()
    const way = layout(b), { y, slope } = way
    root.name = `Bridge ${i + 1}`
    root.position.set(b.x, y, b.z)
    root.rotation.set(-Math.atan(slope), -b.heading, 0, 'YXZ')
    const yard = new Yard({ x: b.x, y, z: b.z, type: 'bridge', sin: Math.sin(b.heading), cos: Math.cos(b.heading), width: 2 * b.half, length: b.span }, obstacles)
    build(yard, b.span, b.half, way, random(Math.round(b.x * 7 + b.z * 13)))
    yard.bake(root, materials.material, materials.trim, true)
    root.visible = false
    scene.add(root)
    return root
  })
  return (eye: T.Vector3) => {
    for (const root of roots) root.visible = root.position.distanceToSquared(eye) < reach ** 2
  }
}
