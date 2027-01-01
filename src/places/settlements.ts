import * as T from 'three'
import { altitude, localPoint, random, stripsBy, type Strip } from '../land'
import { inland } from '../worldsim'
import type { Obstacle } from '../world'
import { churn, lay } from './airfield'
import { cabin, darkPane, drums, lampPost, leanTo, litPane, roomLight, sign, type Flue } from './buildings'
import { fuelLoad, ground, woodpile, tarp, fishingNet } from './gear'
import { plankWalls } from './cladding'
import { block, loft, plate, stone, vessel, type Spot } from './loft'
import { finish as f } from './materials'
import { dozer, pickup, runabout } from './vehicles'
import { lookOf } from './village/look'
import { black, cream, iron, red, sides, timber, Yard } from './yard'

// The foot collision probe is at eye level. Low duckboards remain walkable.
function walk(y: Yard, x: number, z: number, length: number, along: boolean) {
  const n = Math.round(length / 0.254),
    pitch = length / n
  const rng = random(Math.floor(193 * length + z))
  for (const k of sides)
    y.box(
      0x47362b,
      x + (along ? k * 0.55 : 0),
      0.072,
      z + (along ? 0 : k * 0.55),
      along ? 0.123 : length,
      0.14,
      along ? length : 0.123,
    )
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * pitch - length / 2,
      span = 1.64 + rng() * 0.075
    const w = pitch - 0.013 - rng() * 0.016
    const board = y.box(
      [0x8f7963, 0x7f6954, 0x90816d, 0x645446, 0x786956][Math.floor(rng() * 5)],
      x + (along ? 0 : t),
      0.171 + rng() * 0.009,
      z + (along ? t : 0),
      along ? span : w,
      0.071,
      along ? w : span,
    )
    board.rotation.y = (rng() - 0.5) * 0.011
  }
}

export function village(shell: Yard, near: Yard, smoke: Flue[]) {
  const look = (kind: string, seed: number) => ({ ...lookOf({ kind, seed: 40503 * seed }, 'interior'), sign: true })
  // Ground beside the walk and about each door is trodden to dirt, and a lane runs along the store fronts.
  const dirt = [0.16, 0.13, 0.095] as const
  lay(shell, [{ x: -40, z: -108 }, { x: -40.4, z: 0 }, { x: -40, z: 108 }], 6, 0.72, dirt)
  lay(shell, [{ x: -24, z: -82 }, { x: -24.6, z: -30 }, { x: -24, z: 20 }, { x: -24.4, z: 68 }], 7.5, 0.8)
  for (let i = 0; i < 10; i++) {
    const z = i * 21 - 97,
      x = -51 + (i % 3), own = look('house', i + 1)
    cabin(
      shell,
      near,
      smoke,
      x,
      z,
      own.wall,
      own.roof,
      6 + (i % 3),
      8 + (i % 2),
      'house',
      i % 3 === 0,
      own,
    )
    const entry = x + (6 + (i % 3)) / 2 + 1.74 + 0.8
    walk(near, (entry - 40.83) / 2, z, -40.83 - entry, false)
    lay(shell, [{ x: x + 1, z }, { x: -41, z }], 13, 0.74, dirt)
    lay(shell, [{ x: entry - 1, z: z + 1 }, { x: x + 4.4, z: z + 5.6 }, { x: x - 1, z: z + 6.6 }, { x: x - 5, z: z + 3 }], 1.3, 0.75)
    const v = z + 2.15
    near.rod(cream, [x + 4.77, 0, v], [x + 4.77, 0.434, v], 0.135, 0.17, 12)
    near.rod(0x395678, [x + 4.77, 0.434, v], [x + 4.77, 0.471, v], 0.18)
    if (i % 2 === 0) {
      // Small off-air dish, feed arm and bracket on the south corner.
      near.rod(iron, [x + 2, 2.13, z + 4], [x + 2, 4.45, z + 4.68], 0.04)
      near.rod(cream, [x + 2, 4.32, z + 4.68], [x + 2.12, 4.41, z + 4.75], 0.239, 0.466, 16)
      near.rod(iron, [x + 2, 4.03, z + 4.71], [x + 2.54, 4.6, z + 5], 0.023)
    }
    if (i % 3 !== 1) runabout(near, -43, z - 4.62, i % 2 === 0, i === 6)
    if (i % 3 === 1) woodpile(near, x + 4.71, z - 2.87)
    if (i % 4 === 0) fuelLoad(near, -43, z + 3.83, true)
  }
  // Raised plank walk and short spurs along the houses.
  walk(near, -40, 0, 210, true)
  for (const [kind, x, z, depth, width] of [['store', -31, 0, 8, 14], ['clinic', -31, -29, 7, 12], ['school', -32, -68, 10, 23], ['church', -32, 63, 11, 8]] as const) {
    const own = look(kind, 50)
    cabin(shell, near, smoke, x, z, own.wall, own.roof, depth, width, kind, kind !== 'church', own)
  }
  sign(shell, f.village, -26.8, 4.81, -68, 6.4, 0.87)
  drums(shell, near, -25, 10, 6)
  fishingNet(near, -46, 16)
  fuelLoad(near, -25, 15)
  shell.shape(cream, vessel(1.22, 6), -31, 1.789, 13, f.body)
  for (const z of [10.89, 15.1]) {
    // Saddles cut to the round of the tank, with a strap over it.
    near.shape(0x5d5f5c, plate([[-1.2, 0], [1.2, 0], ...Array.from({ length: 9 }, (_, i): [number, number] => {
      const t = (-0.16 - 0.68 * (i / 8)) * Math.PI
      return [1.23 * Math.cos(t), 1.789 + 1.23 * Math.sin(t)]
    })], 0.24), -31, 0, z, f.paint)
    near.shape(iron, new T.CylinderGeometry(1.232, 1.232, 0.08, 28, 1, true), -31, 1.789, z).rotation.x = Math.PI / 2
  }
  near.rod(0x8b8d86, [-31, 2.98, 13], [-31, 3.12, 13], 0.27, 0.27, 16, f.paint)
  near.rod(iron, [-31, 2.95, 11.4], [-31, 3.45, 11.4], 0.035)
  near.rod(iron, [-31, 3.45, 11.4], [-31, 3.45, 11.18], 0.035)
  shell.solid(-31, 13, 2.5, 3.04, 6)
  runabout(near, -26, 4, false)
  runabout(near, -25.3, -5, true)
  for (let j = -3; j <= 3; j++) {
    const z = j * 32 + 5
    shell.rod(timber, [-38, 0, z], [-38, 8.7, z], 0.166, 0.099)
    shell.solid(-38, z, 0.28, 8.7, 0.28)
    near.box(timber, -38, 8.15, z, 2.85, 0.144, 0.155)
    for (const k of sides) {
      const x = -38 + k * 1.16
      near.rod(0x394d47, [x, 8.2, z], [x, 8.43, z], 0.078)
      if (j === 3) continue
      const line = new T.QuadraticBezierCurve3(
        new T.Vector3(x, 8.43, z),
        new T.Vector3(x, 6.59, z + 16),
        new T.Vector3(x, 8.43, z + 32),
      )
      near.shape(black, new T.TubeGeometry(line, 7, 0.018, 4), 0, 0, 0)
    }
  }
}

/** Waste rock as trucks leave it: straight sides at the angle it slides at, a trodden top, and blocks round the foot. */
function spoil(shell: Yard, near: Yard, rng: () => number, x: number, z: number, h: number, color: number) {
  const around = 36, up = 9, foot = 1 + h * 1.3, turn = rng() * 6, long = 0.75 + rng() * 0.5
  const swell = (t: number) => 1 + 0.09 * Math.sin(2 * t + turn) + 0.06 * Math.sin(5 * t + 2 * turn) + 0.035 * Math.sin(11 * t - turn)
  const rings = Array.from({ length: up + 1 }, (_, j) => Array.from({ length: around }, (_, i): Spot => {
    const t = (i / around) * 2 * Math.PI, v = j / up, r = (foot * (1 - v) + (1.1 + long * Math.abs(Math.cos(t - turn))) * v) * (1 + (swell(t) - 1) * (1 - 0.4 * v))
    // Slumps leave shallow runnels from the top down.
    const rough = 0.16 * (rng() - 0.5) * (1 - v * 0.5) - 0.12 * Math.max(0, Math.sin(7 * t + turn + 2 * v)) * Math.sin(Math.PI * v)
    return [x + (r + rough) * Math.cos(t), -0.5 + (h + 0.5) * v + (j < up ? 0 : 0.2 * Math.sin(3 * t + turn)), z + (r + rough) * Math.sin(t)]
  }))
  shell.shape(color, loft(rings), 0, 0, 0, f.spoil)
  for (let i = 0; i < 260; i++) {
    // Most lie about the foot. Smaller ones have lodged all the way up.
    const t = rng() * 2 * Math.PI, low = i < 110 ? rng() ** 2.2 : rng() ** 0.8, size = (i < 110 ? 0.12 + 0.55 * rng() ** 3 : 0.07 + 0.2 * rng() ** 2) * (1.15 - 0.6 * low), r = foot * swell(t) * (1.04 - 0.75 * low) + (rng() - 0.3) * 0.7 * (1 - low)
    const rock = (size > 0.3 ? shell : near).shape(new T.Color(color).multiplyScalar(0.72 + 0.4 * rng()).getHex(), stone(rng),
      x + r * Math.cos(t), Math.max(0.02, (1 - r / (foot * swell(t))) * h * 1.04) + size * 0.12, z + r * Math.sin(t), f.rock)
    rock.scale.set(size, size * (0.55 + 0.4 * rng()), size * (0.7 + 0.5 * rng()))
    rock.rotation.set(rng() * 6, rng() * 6, rng() * 6)
  }
  for (const [low, high] of [[0, 0.3], [0.3, 0.65], [0.65, 1]]) {
    const wide = 1.75 * foot * (1 - (low + high) / 2) + 0.9
    shell.solid(x, z, wide, h * (high - low), wide, h * low)
  }
}

export function mine(shell: Yard, near: Yard) {
  // Tracks and boots have torn the whole camp down to grey muck, and trucks cut the way in from the strip.
  const muck = [0.15, 0.128, 0.105] as const, rut = [0.083, 0.066, 0.05] as const
  churn(shell, muck, 1.25)
  for (const z of [-12, 13]) {
    const haul = [[-12, z * 1.9], [-20, z * 1.5], [-27, z], [-37, z * 1.03], [-46, z * 1.15], [-50, z * 1.6]].map(([x, z]) => ({ x, z }))
    lay(shell, haul, 6.5, 0.9, muck, 1.8)
    for (const k of sides) lay(shell, haul.map(p => ({ x: p.x, z: p.z + k * 1.05 })), 0.9, 0.62, rut, 1.4)
  }
  lay(shell, [{ x: -25.5, z: -40 }, { x: -25, z: -10 }, { x: -25, z: 34 }], 4.4, 0.55, rut, 1.8)
  for (const z of [-36, -26, 22, 31]) {
    plankWalls(shell, -35, z, 13.45, 3.72, 0.34, 2.82, cream, f.clad)
    shell.box(iron, -35, 3.24, z, 13.75, 0.21, 3.91, f.tar)
    shell.box(0x2a2624, -35, 0.2, z, 13.2, 0.3, 3.4)
    shell.solid(-35, z, 13.45, 3.36, 3.72)
    shell.mud(-33, z, 21, 8)
    for (const side of sides) {
      near.box(red, -35, 2.86, z + side * 1.88, 13.48, 0.33, 0.065)
      near.box(iron, -35, 0.244, z + side * 1.26, 13.4, 0.32, 0.25)
      for (const u of [-40, -37, -34, -31]) {
        near.box(iron, u, 1.91, z + side * 1.89, 1.51, 1.05, 0.092)
        const lit = roomLight(shell, near, u, 1.91, z + side * 1.95, 1.35, 0.91, side)
        near.box((((170 + 9 * u + 7 * z + side) & 127) << 16) | (lit ? litPane : darkPane), u, 1.91, z + side * 1.95, 1.35, 0.91, 0.05, f.curtain)
      }
    }
    near.box(iron, -28.23, 1.42, z, 0.135, 2.13, 1.07, f.paint)
    near.box(timber, -27.93, 0.17, z, 0.54, 0.36, 1.41)
  }
  const steel = 0x6f5241, rail = 0xb08a34
  // An ore bin of welded plate on four legs, stiffened outside, over a pair of belts.
  for (const k of sides) {
    const x = -38 + 3 * k
    for (const j of sides) {
      // Wide-flange columns on concrete feet.
      for (const w of sides) shell.box(steel, x, 4.45, j * 3 + w * 0.14, 0.3, 8.9, 0.035, f.rust)
      shell.box(steel, x, 4.45, j * 3, 0.035, 8.9, 0.27, f.rust)
      near.shape(0x8d877b, block(0.8, 0.3, 0.8, 0.05), x, 0.12, j * 3, f.gravel)
    }
    for (let j = 0; j < 3; j++) {
      for (const d of sides) near.rod(steel, [x, 3 * j, d * 3], [x, 3 * j + 3, -d * 3], 0.05, 0.05, 6, f.rust)
      near.box(steel, x, 3 * j + 3, 0, 0.16, 0.2, 6, f.rust)
    }
    for (let j = 1; j < 3; j++) near.box(steel, -38, 3 * j, k * 3, 6, 0.2, 0.16, f.rust)
  }
  const corners = 8, girth = (r: number, y: number, i: number): Spot => {
    const t = ((i + 0.5) / corners) * 2 * Math.PI
    return [-38 + r * Math.cos(t), y, r * Math.sin(t)]
  }
  const tiers: [number, number][] = [[0.95, 5.75], [2.45, 7.35], [3.95, 8.95], [4.0, 9.86]]
  for (let j = 1; j < tiers.length; j++) for (let i = 0; i < corners; i++) {
    const [r0, y0] = tiers[j - 1], [r1, y1] = tiers[j]
    const face = [girth(r0, y0, i), girth(r0, y0, i + 1), girth(r1, y1, i + 1), girth(r1, y1, i)]
    const tone = new T.Color(steel).multiplyScalar(0.88 + 0.24 * ((i * 7 + j * 3) % 5) / 5)
    const inner = face.map(([x, y, z]): Spot => [-38 + (x + 38) * 0.985, y + 0.02, z * 0.985])
    shell.shape(tone.getHex(), loft([inner, face]), 0, 0, 0, f.rust)
    shell.rod(steel, face[0], face[3], 0.055, 0.055, 5, f.rust)
    if (j < 3) near.rod(steel, face[3], face[2], 0.05, 0.05, 5, f.rust)
    if (j < 3) near.rod(steel, face[0].map((n, k) => (n + face[1][k]) / 2) as Spot, face[3].map((n, k) => (n + face[2][k]) / 2) as Spot, 0.04, 0.04, 5, f.rust)
  }
  // Muck standing in it, just under the grate.
  shell.shape(0x756a5c, new T.ConeGeometry(3.7, 0.9, 16), -38, 9.4, 0, f.spoil)
  shell.box(0x3d3834, -38, 5.45, 0, 2.6, 0.7, 2.6, f.rust)
  shell.solid(-38, 0, 6.55, 9.93, 6.54)
  sign(shell, f.mine, -34.66, 6.89, 0, 5.88, 0.88)
  // Feed grate, catwalk and safety rail around the top of the hopper.
  for (let j = -5; j <= 5; j++)
    near.box(iron, -38 + j * 0.59, 10, 0, 0.06, 0.148, 2 * Math.sqrt(14.6 - (j * 0.59) ** 2))
  for (const k of sides) {
    near.box(iron, -38 + k * 3.63, 8.34, 0, 0.95, 0.08, 7.78, f.rust)
    near.box(rail, -38 + k * 4.05, 8.46, 0, 0.012, 0.14, 7.4)
    for (let j = -3; j <= 3; j++) near.box(rail, -38 + k * 4.05, 8.9, j * 1.217, 0.045, 1.13, 0.045)
    for (const y of [8.94, 9.42]) near.rod(rail, [-38 + k * 4.05, y, -3.68], [-38 + k * 4.05, y, 3.68], 0.026)
    near.box(iron, -34.88, 6.89, k * 2.83, 0.48, 0.13, 0.146)
  }
  for (const k of sides) {
    // Belts ride in a lattice of angle iron, on a trestle at the low end.
    const z = k * 9, tilt = k * 0.32, slope = new T.Vector2(Math.cos(0.32), Math.sin(0.32))
    const at = (u: number, h: number, w: number): Spot => [-38 + w, 3.1 - u * slope.y + h * slope.x, z + k * (u * slope.x + h * slope.y)]
    shell.box(0x232224, -38, 3.24, z, 1.5, 0.05, 14.21, f.tar).rotation.x = tilt
    shell.box(0x232224, -38, 2.86, z, 1.3, 0.03, 14.1, f.tar).rotation.x = tilt
    for (const w of [-0.92, 0.92]) {
      for (const h of [-0.42, 0.2]) shell.rod(steel, at(-7.1, h, w), at(7.1, h, w), 0.05, 0.05, 5, f.rust)
      for (let i = 0; i < 12; i++) {
        const u = -7.1 + i * 14.2 / 12, d = i % 2 ? 1 : -1
        near.rod(steel, at(u, 0.2, w), at(u, -0.42, w), 0.026, 0.026, 5, f.rust)
        near.rod(steel, at(u, -0.11 - d * 0.31, w), at(u + 14.2 / 12, -0.11 + d * 0.31, w), 0.022, 0.022, 5, f.rust)
      }
    }
    for (let i = -6; i <= 6; i++) {
      near.rod(0x4d4741, at(i * 1.12, 0.07, -0.86), at(i * 1.12, 0.07, 0.86), 0.055, 0.055, 8, f.rust)
      near.rod(0x4d4741, at(i * 1.12, -0.3, -0.7), at(i * 1.12, -0.3, 0.7), 0.045, 0.045, 8, f.rust)
    }
    near.rod(0x4d4741, at(7.1, -0.05, -0.8), at(7.1, -0.05, 0.8), 0.19, 0.19, 14, f.rust)
    const foot = at(4.2, -0.42, 0)
    for (const w of [-0.92, 0.92]) shell.rod(steel, [-38 + w * 1.35, 0, foot[2]], [-38 + w, foot[1], foot[2]], 0.07, 0.07, 6, f.rust)
    // What it spilled, in a cone under the head.
    shell.shape(0x7d7263, new T.ConeGeometry(1.7, 1.0, 14, 3), -38, 0.42, z + k * 7.7, f.spoil)
    for (let j = 0; j < 5; j++) shell.solid(-38, k * (4.5 + 2.5 * j), 2.43, 1, 2.5, 4.13 - 0.79 * j)
  }
  const rng = random(48)
  for (let i = 0; i < 7; i++) {
    const z = -42 + 14 * i,
      h = 3 + rng() * 3,
      x = -53 + rng() * 4
    spoil(shell, near, rng, x, z, h, i % 2 ? 0x8a7d6c : 0x756a5c)
  }
  drums(shell, near, -26, -8, 6)
  fuelLoad(near, -28, -6)
  fuelLoad(near, -28, -8, true)
  dozer(shell, near, -28, 5)
  // Lamps on the bin and a pole for the night shift, and one over each bunkhouse door.
  for (const k of sides) {
    near.box(iron, -34.75, 7.75, k * 2.5, 0.2, 0.3, 0.4, f.paint).rotation.z = -0.5
    shell.box(0xffe8c0, -34.62, 7.68, k * 2.5, 0.05, 0.24, 0.34, f.lamp).rotation.z = -0.5
    for (const yard of [shell, near]) yard.lamp(-33.9, 7.6, k * 2.5)
  }
  lampPost(shell, near, -31.5, 0, 1)
  shell.pool(-30.7, 5, 1, 9)
  for (const z of [-36, -26, 22, 31]) {
    near.box(iron, -28.1, 2.72, z, 0.24, 0.12, 0.16, f.paint)
    shell.box(0xffe2b0, -28.08, 2.64, z, 0.13, 0.05, 0.11, f.lamp)
    for (const yard of [shell, near]) yard.lamp(-27.7, 2.6, z, 1.6)
    shell.pool(-27.7, 2.6, z, 1.6)
  }
}

export function lodge(shell: Yard, near: Yard, smoke: Flue[]) {
  cabin(shell, near, smoke, -35, 0, 0x89684a, 0x32584b, 11, 17, 'log', true)
  woodpile(near, -28.5, 9.8)
  sign(shell, f.lodge, -29.21, 3.61, 0, 6.63, 0.84)
  for (const k of sides) {
    for (let i = 0; i < 2; i++)
      cabin(shell, near, smoke, -36 - i * 6, k * (21 + i * 15), 0x996e4c, i ? iron : red, 6, 7, 'log', i === 0 && k > 0)
    near.box(timber, -28.31, 0.554, 5 * k, 2.61, 0.21, 6.7, f.porch)
    for (let j = 2; j <= 8; j++) near.box(timber, -27.09, 1.04, j * k, 0.126, 0.95, 0.124)
    near.box(timber, -27.09, 1.54, 5 * k, 0.164, 0.12, 6.23)
    shell.solid(-28.31, k * 5, 2.61, 1.56, 6.7)
  }
  // Walk out to the lake, whatever height it stands at.
  let shore = 0, level = 0
  for (let x = 50; x < 430; x++) {
    const p = localPoint(shell.s, x, 0)
    const bed = altitude(p.x, p.z), depth = bed > 0 ? inland(p.x, p.z) : -bed
    if (depth <= 0.3) continue
    shore = x
    level = bed + depth
    break
  }
  if (!shore) return
  const y = level + 0.55 - shell.s.y
  shell.box(timber, shore + 11, y, 0, 31, 0.29, 2.93, f.boards)
  shell.solid(shore + 11, 0, 31, 0.32, 2.93, y - 0.16)
  for (let i = 0; i < 3; i++) {
    const x = shore + 4 + i * 11
    shell.box(timber, x, y, 6, 1.9, 0.31, 10.1, f.boards)
    shell.solid(x, 6, 1.9, 0.31, 10.1, y - 0.155)
    for (const z of [-1.57, 1.6, 10.64]) {
      mooring(shell, near, x, y, z)
      near.shape(black, new T.TorusGeometry(0.362, 0.107, 7, 16), x + 0.98, y - 0.114, z).rotation.y =
        Math.PI / 2
      near.box(iron, x + 0.57, y + 0.264, z, 0.12, 0.15, 0.443)
    }
  }
}

export function homestead(shell: Yard, near: Yard, smoke: Flue[]) {
  cabin(shell, near, smoke, -33, -5, 0x997655, 0x98462c, 7, 9, 'log', true)
  for (const k of sides)
    for (const j of sides) {
      const x = -36 + k * 1.18,
        z = 8 + j * 1.29
      shell.rod(timber, [x, 0, z], [x, 2.42, z], 0.126)
      near.rod(iron, [x, 1.66, z], [x, 1.9, z], 0.414, 0.155)
      shell.solid(x, z, 0.26, 2.4, 0.26)
    }
  shell.box(timber, -36, 3.21, 8, 2.89, 1.93, 3.2, f.boards)
  shell.box(iron, -36, 4.22, 8, 3.55, 0.16, 3.89, f.roof).rotation.z = -0.063
  shell.solid(-36, 8, 2.89, 2.15, 3.2, 2.25)
  near.box(0x644732, -34.51, 3.112, 8, 0.12, 1.62, 1.11, f.ply)
  for (const k of sides) {
    near.box(0xb29878, -34.428, 3.112, 8 + k * 0.533, 0.067, 1.61, 0.104)
    near.box(iron, -34.41, 3.112 + k * 0.52, 8 - 0.36, 0.058, 0.086, 0.61)
  }
  near.box(iron, -34.39, 3.06, 8 + 0.357, 0.091, 0.21, 0.08)
  for (const k of sides) near.box(timber, -34.03, 1.33, 8 + k * 0.32, 0.081, 3, 0.081).rotation.z = 0.361
  for (let j = 0; j < 8; j++) near.box(timber, -33.6 - j * 0.12, 0.21 + j * 0.309, 8, 0.067, 0.094, 0.74)
  shell.box(0x87745a, -43, 1.155, 15, 1.35, 2.31, 1.38, f.ply)
  shell.box(0x4d4238, -43, 2.39, 15, 1.69, 0.14, 1.68, f.tar).rotation.z = 0.133
  near.box(timber, -42.29, 1.04, 15, 0.074, 2.08, 0.938, f.boards)
  near.rod(black, [-42.24, 1.68, 15], [-42.22, 1.68, 15], 0.123)
  shell.solid(-43, 15, 1.35, 2.54, 1.38)
  const rng = random(96)
  for (let j = 0; j < 6; j++)
    for (let i = 0; i < 18 - j; i++) {
      const y = 0.112 + j * 0.177,
        z = -15 + i * 0.205 + j * 0.1
      near.rod(i % 3 ? 0x926b48 : 0x77583a, [-31, y, z], [-30 + rng() * 0.14, y, z], 0.107, 0.101, 7)
    }
  shell.solid(-30.5, -13.25, 1.13, 1.12, 3.67)
  tarp(near, -30.48, 1.18, -13.27, 1.49, 3.57)
  runabout(near, -27.5, -1.3, true, true)
  pickup(shell, near, -26, 6, true)
}

// Drive cedar piles into the sampled bed, with a painted tide cap,
// rusted through-pin and a few turns of manila line for the skiff.
function mooring(shell: Yard, near: Yard, x: number, y: number, z: number) {
  const foot = ground(shell, x, z) - 0.42
  shell.rod(timber, [x, foot, z], [x, y + 1, z], 0.172, 0.16, 10, f.bark)
  near.rod(cream, [x, y + 0.78, z], [x, y + 1.04, z], 0.175)
  near.rod(iron, [x - 0.29, y + 0.71, z], [x + 0.29, y + 0.71, z], 0.038, 0.038, 8, f.rust)
  for (let i = 0; i < 3; i++)
    near.shape(0xb19c75, new T.TorusGeometry(0.186, 0.025, 5, 12), x, y + 0.39 + 0.05 * i, z)
      .rotation.x = Math.PI / 2
  shell.solid(x, z, 0.35, y + 1.04 - foot, 0.35, foot)
}

function jetty(shell: Yard, near: Yard, side: number) {
  // Clear of the 0.85 m spring breakup flood, which backs up along the shore.
  const y = 1.2 - shell.s.y
  // Stop on firm ground at deck height. A steep bank or short slough
  // without room for the outer pair of pilings gets no dock.
  let start = 65
  const bed = (u: number) => ground(shell, side * u, 0)
  while (start < 235 && bed(start + 0.5) > y) start += 0.5
  const length = 14
  if (start === 235 || bed(start) < y - 0.16 || bed(start + length) > y - 1.25) return
  const x = side * (start + length / 2)
  for (const k of sides) {
    shell.box(0x513c2c, x, y - 0.09, k * 0.76, length, 0.28, 0.18, f.beam)
    for (const u of [0.6, 6.9, 13.4])
      mooring(shell, near, side * (start + u), y, 1.01 * k)
  }
  for (let i = 0; i < 56; i++) {
    const u = side * (start + 0.125 + i * 0.25)
    shell.box(i % 7 ? 0x93816b : 0x776659, u, y + 0.093, 0, 0.237, 0.086, 2.08, f.beam)
    for (const k of sides) near.box(iron, u, y + 0.137, k * 0.76, 0.027, 0.005, 0.027)
  }
  shell.solid(x, 0, length, 0.37, 2.08, y - 0.23)
}

// Keep outlying freight beyond the approach reserve, off the graded strip.
const supplyShelters: Record<string, [number, number, 'wood' | 'fuel'][]> = {
  outpost: [[-66, -6, 'fuel']],
  village: [[-66, -33, 'wood'], [-66, 23, 'fuel']],
  port: [[-66, -24, 'fuel'], [-66, 14, 'wood']],
  mine: [[-66, -11, 'fuel']],
  lodge: [[-66, 30, 'wood']],
  sandbar: [[-66, 4, 'fuel']],
  mountain: [[-66, -7, 'fuel']],
  beach: [[66, -12, 'wood']],
  homestead: [[-66, -9, 'wood']],
}

export function supplies(shell: Yard, near: Yard) {
  const type = shell.s.type
  for (const [x, z, load] of supplyShelters[shell.s.outlying ? 'port' : type] ?? []) leanTo(shell, near, x, z, load)
  if (type === 'glacier') fuelLoad(near, -66, 0, true, ground(shell, -66, 0))
  if (type === 'outpost' || type === 'beach' || type === 'sandbar')
    jetty(shell, near, type === 'sandbar' ? -1 : 1)
}

// Single authoritative footprint reserve for every outlying supply cache and dock,
// derived directly from supplies() so terrain props and riverbank turf never drift.
const supplyBoxes = new Map<Strip, readonly Obstacle[]>()
function boxesOf(s: Strip) {
  let boxes = supplyBoxes.get(s)
  if (!boxes) {
    const out: Obstacle[] = []
    supplies(new Yard(s, out), new Yard(s, out))
    supplyBoxes.set(s, boxes = out)
  }
  return boxes
}

export function nearSupply(x: number, z: number, radius = 0): boolean {
  const pad = radius + 0.5
  for (const s of stripsBy(x, z)) {
    // The longest jetty ends 250 m from the middle of its strip.
    if (Math.abs(x - s.x) > 400 + radius || Math.abs(z - s.z) > 400 + radius) continue
    for (const o of boxesOf(s))
      if (Math.abs(x - o.x) < o.w / 2 + pad && Math.abs(z - o.z) < o.d / 2 + pad) return true
  }
  return false
}
