import * as T from 'three'
import { random } from '../../land'
import { cabin, drums, type Flue } from '../buildings'
import { fishingNet, woodpile } from '../gear'
import { finish as f } from '../materials'
import type { Point } from '../solid'
import { runabout } from '../vehicles'
import { black, cream, iron, red, sides, timber, type Yard } from '../yard'
import { footings } from './ground'
import type { PropKind } from './plan'
import type { Land } from './site'

type Emit = (shell: Yard, near: Yard, seed: number, land: Land, at: (u: number, v: number) => Point, smoke: Flue[]) => void
const grid = (w: number, d: number) => sides.flatMap(i => sides.map((j): [number, number] => [i * w, j * d]))

/** Each stands at its middle with y = 0 on the highest ground under it. Local +X is its front. */
export const props: Record<PropKind, Emit> = {
  // Salmon split and hung to dry under a scrap of roof.
  rack(shell, near, seed, land, at) {
    const rng = random(seed), legs = grid(0.95, 2.1)
    footings(shell, legs, 0.12, land, at)
    for (const [x, z] of legs) {
      shell.box(timber, x, 1.2, z, 0.11, 2.4, 0.11, f.boards)
      shell.solid(x, z, 0.12, 2.4, 0.12, 0, false)
    }
    for (const k of sides) shell.box(iron, k * 0.62, 2.58, 0, 1.36, 0.05, 4.7, f.tin).rotation.z = -k * 0.3
    for (const x of [-0.75, 0, 0.75]) {
      near.rod(0x8a7355, [x, 1.9, -2.2], [x, 1.9, 2.2], 0.035, 0.03, 6)
      for (let i = 0; i < 17; i++) if (rng() < 0.8) {
        const z = -1.85 + i * 0.23
        near.box(rng() < 0.6 ? 0xb85836 : 0x8f3d28, x, 1.63, z, 0.15, 0.52, 0.025).rotation.y = rng() - 0.5
      }
    }
  },
  // Meat kept on legs, sheathed in tin so nothing climbs them.
  cache(shell, near, _seed, land, at) {
    const legs = grid(0.95, 1.05)
    footings(shell, legs, 0.16, land, at)
    for (const [x, z] of legs) {
      shell.rod(timber, [x, 0, z], [x, 2.3, z], 0.1)
      near.rod(iron, [x, 1.4, z], [x, 1.8, z], 0.125, 0.125, 8, f.tin)
      shell.solid(x, z, 0.22, 2.3, 0.22)
    }
    shell.box(timber, 0, 3.05, 0, 2.3, 1.5, 2.5, f.logs)
    shell.box(iron, 0, 3.92, 0, 2.95, 0.12, 3, f.roof).rotation.z = -0.08
    shell.solid(0, 0, 2.3, 1.75, 2.5, 2.25)
    near.box(0x644732, 1.17, 3.03, 0, 0.06, 1.1, 0.75, f.ply)
    for (const k of sides) near.box(timber, 1.42, 1.15, k * 0.26, 0.07, 2.38, 0.07).rotation.z = 0.16
    for (let j = 0; j < 7; j++) near.box(timber, 1.58 - j * 0.05, 0.25 + j * 0.31, 0, 0.05, 0.06, 0.56)
  },
  // The maqi: a low hut with a barrel stove. Its door is no taller than it needs to be.
  steam(shell, near, seed, land, at, smoke) {
    footings(shell, grid(1.4, 1.05), 0.16, land, at)
    shell.box(0x8d7a5d, 0, 0.88, 0, 3, 1.85, 2.3, f.ply)
    shell.box(0x3f3c38, 0, 1.92, 0, 3.4, 0.13, 2.7, f.tar).rotation.z = -0.07
    shell.solid(0, 0, 3, 2, 2.3)
    near.box(0x4a4036, 1.53, 0.75, 0.3, 0.06, 1.25, 0.72, f.boards)
    near.box(iron, 1.57, 0.78, 0.56, 0.03, 0.12, 0.05)
    shell.rod(black, [-0.95, 1.85, -0.5], [-0.95, 3.05, -0.5], 0.085, 0.085, 8, f.rust)
    if (seed % 5 === 0) smoke.push([-0.95, 3.05, -0.5])
    for (const k of sides) near.box(timber, 1.75, 0.2, 0.3 + k * 0.4, 0.4, 0.4, 0.06)
    near.box(timber, 1.75, 0.42, 0.3, 0.42, 0.05, 0.9, f.boards)
  },
  outhouse(shell, near, _seed, land, at) {
    footings(shell, grid(0.55, 0.55), 0.12, land, at)
    shell.box(0x87745a, 0, 1.1, 0, 1.3, 2.25, 1.35, f.ply)
    shell.box(0x4d4238, 0, 2.31, 0, 1.65, 0.12, 1.65, f.tar).rotation.z = 0.13
    shell.solid(0, 0, 1.3, 2.4, 1.35)
    near.box(timber, 0.68, 1.04, 0, 0.06, 1.95, 0.88, f.boards)
    near.rod(black, [0.7, 1.68, 0], [0.72, 1.68, 0], 0.09)
  },
  shed(shell, near, seed, land, at) {
    footings(shell, grid(1.45, 1.8), 0.2, land, at)
    cabin(shell, near, [], -0.4, 0, [0x8d8266, 0x7b7f7a, 0x98644c][seed % 3], 0x4d4238, 3.2, 4.2, 'shed')
  },
  // Stove oil on a stand, tall enough to feed by gravity.
  tank(shell, near, _seed, land, at) {
    const legs = grid(0.35, 0.6)
    footings(shell, legs, 0.09, land, at)
    for (const [x, z] of legs) near.box(timber, x, 0.6, z, 0.09, 1.2, 0.09, f.boards)
    shell.rod(red, [0, 1.55, -0.85], [0, 1.55, 0.85], 0.4, 0.4, 14, f.rust)
    shell.solid(0, 0, 0.85, 1.95, 1.75)
    near.rod(iron, [0, 1.9, 0.4], [0, 2.1, 0.4], 0.04)
    near.rod(iron, [0, 1.17, -0.7], [0, 0.95, -0.7], 0.025)
  },
  wood: (_shell, near) => woodpile(near, 0, 0),
  drums: (shell, near) => drums(shell, near, 0, -0.72, 3),
  snowmachine: (_shell, near, seed) => runabout(near, -0.28, 0, true, seed % 6 === 0),
  fourwheeler: (_shell, near) => runabout(near, 0, 0, false),
  net: (_shell, near) => fishingNet(near, 0, 0),
  // An aluminium river skiff hauled out bow first.
  skiff(shell, near, seed) {
    const paint = [0x9aa3a4, 0x5b7a6a, 0x8a9499][seed % 3]
    shell.box(paint, 0, 0.17, 0, 4.7, 0.09, 1.3, f.tin)
    for (const k of sides) {
      shell.box(paint, -0.35, 0.45, k * 0.76, 4.3, 0.62, 0.05, f.tin).rotation.x = k * 0.2
      shell.box(paint, 2.33, 0.5, k * 0.4, 1.25, 0.6, 0.05, f.tin).rotation.y = k * 0.68
      near.box(iron, -0.35, 0.77, k * 0.83, 4.35, 0.05, 0.08)
    }
    shell.box(paint, -2.48, 0.44, 0, 0.06, 0.58, 1.5, f.tin)
    for (const x of [-1.5, -0.1, 1.2]) near.box(timber, x, 0.52, 0, 0.32, 0.05, 1.5, f.boards)
    near.box(black, -2.68, 0.98, 0, 0.42, 0.5, 0.36, f.paint)
    near.box(iron, -2.66, 0.45, 0, 0.12, 0.75, 0.16)
    near.box(cream, -2.62, 1.02, 0, 0.32, 0.07, 0.37)
    shell.solid(0, 0, 5.1, 0.8, 1.7)
  },
}

/** A fuel tank on two saddles: the summer barge fills enough for the year. */
export function fuelTank(shell: Yard, near: Yard, land: Land, at: (u: number, v: number) => Point) {
  footings(shell, grid(1.6, 0.6), 0.3, land, at)
  shell.rod(cream, [-2.4, 1.45, 0], [2.4, 1.45, 0], 1, 1, 18, f.paint)
  for (const x of [-1.6, 1.6]) near.box(iron, x, 0.33, 0, 0.3, 0.66, 1.8)
  near.rod(iron, [2.42, 0.75, 0], [2.65, 0.75, 0], 0.06)
  near.rod(red, [2.6, 0.75, 0], [2.6, 0.95, 0], 0.07)
  near.shape(iron, new T.CylinderGeometry(0.28, 0.28, 0.08, 14), 0, 2.48, 0)
  shell.solid(0, 0, 4.8, 2.45, 2)
}
