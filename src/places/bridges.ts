import * as T from 'three'
import { random, surveyAltitude } from '../land'
import survey from '../survey.json'
import type { Obstacle } from '../world'
import { inland, squareSize, worldFullyLoaded, worldReady } from '../worldsim'
import { finish as f } from './materials'
import { sides, Yard } from './yard'

const log = 0x6f553f, deck = [0x93816b, 0x877460, 0x9d8a72]
const reach = 1600

/** Local frame: z runs along the road, x across it, y up from the deck. */
function build(yard: Yard, span: number, half: number, rise: number, roll: () => number) {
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
    // A deck built above the flood is reached up a short ramp.
    if (rise > 0.12) {
      const run = Math.min(9, rise * 7)
      const ramp = yard.box(deck[1], 0, -rise / 2 - 0.05, k * (end + run / 2), 2 * half, 0.1, Math.hypot(run, rise), f.boards)
      ramp.rotation.x = k * Math.atan2(rise, run)
      const steps = Math.ceil(run)
      for (let i = 0; i < steps; i++) yard.solid(0, k * (end + (i + 0.5) * run / steps), 2 * half, 0.3, run / steps, -rise * (i + 0.5) / steps - 0.3, false)
    }
  }
  yard.solid(0, 0, 2 * wide, 0.4, span, -0.4, false)
}

/** Log bridges wherever a road or trail meets a stream too deep to ford. */
export function bridges(scene: T.Scene, obstacles: Obstacle[], materials: { material: T.Material; trim: T.Material }) {
  const halfHome = squareSize / 2
  const buildReach = (reach + 500) ** 2
  const showReach = reach ** 2
  const entries = survey.bridges.map((b, i) => ({
    b,
    i,
    inHome: Math.abs(b.x) < halfHome && Math.abs(b.z) < halfHome,
    root: undefined as T.Group | undefined,
  }))
  const realize = (e: (typeof entries)[number]) => {
    const { b, i } = e
    const root = new T.Group()
    const water = surveyAltitude(b.x, b.z) + inland(b.x, b.z)
    // Clear of the spring flood.
    const y = Math.max(b.y + 0.06, water + 1.15)
    root.name = `Bridge ${i + 1}`
    root.position.set(b.x, y, b.z)
    root.rotation.y = -b.heading
    const yard = new Yard(
      { x: b.x, y, z: b.z, type: 'bridge', sin: Math.sin(b.heading), cos: Math.cos(b.heading), width: 2 * b.half, length: b.span },
      obstacles,
    )
    build(yard, b.span, b.half, y - b.y, random(Math.round(b.x * 7 + b.z * 13)))
    yard.bake(root, materials.material, materials.trim, true)
    root.visible = false
    scene.add(root)
    e.root = root
  }
  return (eye: T.Vector3) => {
    const full = !worldReady || worldFullyLoaded()
    for (const e of entries) {
      const dx = e.b.x - eye.x, dz = e.b.z - eye.z
      const d2 = dx * dx + dz * dz
      if (!e.root) {
        if (d2 < buildReach && (full || e.inHome)) realize(e)
        else continue
      }
      e.root!.visible = d2 < showReach
    }
  }
}
