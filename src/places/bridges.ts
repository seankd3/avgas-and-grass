import * as T from 'three'
import { random, surveyAltitude } from '../land'
import survey from '../survey.json'
import type { Obstacle } from '../world'
import { inland } from '../worldsim'
import { finish as f } from './materials'
import { sides, Yard } from './yard'

const log = 0x6f553f, deck = [0x93816b, 0x877460, 0x9d8a72]
const reach = 1600

/** Local frame: z runs along the road, x across it, y up from the deck, which climbs `slope`. `bed` is the road past its ends. */
function build(yard: Yard, span: number, half: number, slope: number, bed: (z: number) => number, roll: () => number) {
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
  for (const k of sides) {
    // Kerb logs, spiked down, keep a wheel from going over the side.
    yard.rod(log, [k * (wide - 0.12), 0.1, -end], [k * (wide - 0.12), 0.1, end], 0.11, 0.1, 8, f.bark)
    // Planks run on from the end of the deck to where they meet the road.
    let run = 0.6
    while (run < 12 && bed(k * (end + run)) < -run / 7) run += 0.4
    const fall = bed(k * (end + run)) + 0.02, ramp = Math.hypot(run, fall), count = Math.ceil(ramp / plank)
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count
      yard.box(deck[Math.floor(roll() * 3)], 0.1 * (roll() - 0.5), fall * t - 0.05, k * (end + run * t), 2 * half + 0.3, 0.09, ramp / count - 0.018, f.boards).rotation.x = -k * Math.atan2(fall, run)
    }
    for (const j of sides) yard.rod(log, [j * (half - 0.3), -0.24, k * end], [j * (half - 0.3), fall - 0.24, k * (end + run)], 0.15, 0.13, 7, f.bark)
    const steps = Math.ceil(run)
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps, z = k * (end + run * t)
      yard.solid(0, z, 2 * half, 0.3, run / steps, fall * t + slope * z - 0.3, false)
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
    const water = surveyAltitude(b.x, b.z) + inland(b.x, b.z)
    // Clear of the spring flood.
    const sin = Math.sin(b.heading), cos = Math.cos(b.heading), road = (z: number) => surveyAltitude(b.x - z * sin, b.z + z * cos)
    // Each end lies on its own bank, a few metres back from the edge.
    const [from, to] = sides.map(k => road(k * (b.span / 2 + 4)) + 0.08), slope = (to - from) / b.span
    // Where the bank stands higher than that beside the deck, the deck goes up to clear it.
    const low = Math.max((from + to) / 2, water + 1)
    let y = low
    for (let i = 2; i <= 22; i++) for (const x of [-b.half - 0.6, 0, b.half + 0.6]) {
      const z = (i / 24 - 0.5) * b.span
      y = Math.max(y, surveyAltitude(b.x + x * cos - z * sin, b.z + x * sin + z * cos) + 0.2 - slope * z)
    }
    y = Math.min(y, low + 1.3)
    root.name = `Bridge ${i + 1}`
    root.position.set(b.x, y, b.z)
    root.rotation.set(-Math.atan(slope), -b.heading, 0, 'YXZ')
    const yard = new Yard({ x: b.x, y, z: b.z, type: 'bridge', sin, cos, width: 2 * b.half, length: b.span }, obstacles)
    build(yard, b.span, b.half, slope, z => road(z) - y - slope * z, random(Math.round(b.x * 7 + b.z * 13)))
    yard.bake(root, materials.material, materials.trim, true)
    root.visible = false
    scene.add(root)
    return root
  })
  return (eye: T.Vector3) => {
    for (const root of roots) root.visible = root.position.distanceToSquared(eye) < reach ** 2
  }
}
