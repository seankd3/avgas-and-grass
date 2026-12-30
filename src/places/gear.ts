import * as T from 'three'
import { turned } from './hardware'
import { altitude, localPoint, random } from '../land'
import { loft, type Spot } from './loft'
import { finish as f } from './materials'
import { black, cream, iron, red, sides, timber, type Parts, Yard } from './yard'

// The cover pulls tight at the lashings, slack between them. Wrap the
// cut edge down over the load so it can be seen from below at the sides.
export function tarp(y: Parts, x: number, top: number, z: number, w: number, d: number) {
  const sheet = new T.PlaneGeometry(1, 1, 10, 12)
  sheet.rotateX(-Math.PI / 2)
  const p = sheet.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i),
      v = p.getZ(i)
    const edge = Math.max(0, Math.abs(u) - 0.38, Math.abs(v) - 0.38)
    const fold = Math.sin(32 * v + 7 * u) + 0.54 * Math.cos(56 * u - 6 * v)
    p.setXYZ(i, w * u, top + 0.027 * fold - 0.15 * (u * u + v * v) - edge * (2.15 + fold * 0.45), d * v)
  }
  sheet.computeVertexNormals()
  y.shape(0x356895, sheet, x, 0, z, f.tarp)
  for (const k of sides) {
    const v = z + d * k * 0.19
    y.rod(0xb1966a, [x - w * 0.39, top + 0.014, v], [x + w * 0.39, top + 0.014, v], 0.014)
    for (const j of sides)
      y.rod(0xb1966a, [x + j * w * 0.39, top + 0.014, v], [x + j * w * 0.51, top - 0.31, v], 0.014)
  }
}

/** A salmon split and scored, hung by the tail over a pole that runs along Z. */
export function salmon(y: Parts, rng: () => number, x: number, h: number, z: number) {
  const long = 0.42 + rng() * 0.16, turn = (rng() - 0.5) * 0.7, meat = [0x8f3c28, 0x853423, 0x74291c, 0x97452f][Math.floor(rng() * 4)]
  // Two sides joined at the tail, meat outward. Each hangs slack, curls as it dries and gapes where it was scored.
  for (const k of sides) {
    const curl = 0.012 + 0.022 * rng(), wring = (rng() - 0.5) * 0.7, drop = long * (0.94 + 0.1 * rng())
    const ring = ([t, wide]: readonly number[], across: [number, number][]) => across.map(([v, o]): Spot => {
      const w = v * wide / 2, off = k * (0.036 * Math.min(1, t * 14) + (0.03 + curl * v * v) * t + o), a = turn + wring * t
      return [off * Math.cos(a) + w * Math.sin(a), 0.036 - t * drop, w * Math.cos(a) - off * Math.sin(a)]
    })
    // Down the side: how far, how wide, how thick.
    const cut = [[0, 0.03, 0.006], [0.12, 0.048, 0.012], [0.32, 0.09, 0.022], [0.37, 0.086, 0.01], [0.42, 0.106, 0.024], [0.68, 0.118, 0.024], [0.92, 0.092, 0.017], [1, 0.045, 0.008]] as const
    y.shape(meat, loft(cut.map(c => ring(c, [[-1, 0], [0, c[2]], [1, 0], [0, -0.004]]))), x, h, z)
    y.shape(0x55574f, loft([1, 2, 5, 6, 7].map(i => ring(cut[i], [[-0.97, -0.008], [0, -0.008], [0.97, -0.008], [0, -0.013]])), false), x, h, z)
  }
}

export function fuelLoad(y: Yard, x: number, z: number, covered = false, floor = 0) {
  y.place(0, floor, 0, 0, (parts) => pallet(parts, x, z, covered))
  y.solid(x, z, 1.12, covered ? 0.99 : 0.72, 1.18, floor)
}

function pallet(y: Parts, x: number, z: number, covered: boolean) {
  for (const i of [-1, 0, 1]) y.box(0x604a39, x + 0.45 * i, 0.071, z, 0.104, 0.142, 1.18, f.ply)
  for (let i = 0; i < 7; i++)
    y.box(i === 3 ? 0xbe9966 : 0x89765e, x, 0.159, z - 0.51 + i * 0.17, 1.12, 0.049, 0.139, f.ply)
  if (covered) {
    y.box(0x795b3c, x, 0.552, z, 0.94, 0.745, 1.05, f.boards)
    tarp(y, x, 0.99, z, 1.36, 1.46)
  } else {
    // A slatted oil case tucked beside the three jerry cans.
    y.box(0x715137, x - 0.3, 0.372, z, 0.37, 0.38, 0.9, f.boards)
    for (const k of sides) {
      y.box(iron, x - 0.3, 0.377, z + k * 0.31, 0.384, 0.39, 0.035, f.rust)
      y.box(0xb38a5a, x - 0.3, 0.37, z + k * 0.454, 0.391, 0.073, 0.023, f.ply)
    }
    y.shape(cream, new T.PlaneGeometry(0.21, 0.116), x - 0.3, 0.47, z + 0.457, f.packing)
    for (let i = 0; i < 3; i++) {
      const v = z - 0.35 + 0.315 * i,
        c = i === 1 ? 0x566049 : red
      const u = x + 0.119
      y.box(c, u, 0.398, v, 0.347, 0.415, 0.195, f.paint)
      y.box(c, u, 0.603, v, 0.332, 0.045, 0.181, f.paint)
      y.box(iron, u, 0.199, v, 0.354, 0.022, 0.202)
      y.box(c, u, 0.409, v, 0.356, 0.432, 0.012)
      for (const k of [-1, 0, 1]) {
        const t = v + k * 0.051
        y.rod(c, [u - 0.046, 0.62, t], [u - 0.01, 0.695, t], 0.015)
        y.rod(c, [u - 0.01, 0.695, t], [u + 0.132, 0.695, t], 0.014)
        y.rod(c, [u + 0.132, 0.695, t], [u + 0.15, 0.613, t], 0.015)
      }
      for (const k of sides)
        for (const j of sides)
          y.rod(
            c,
            [u - 0.125, 0.4 - k * 0.157, v + j * 0.1],
            [u + 0.125, 0.4 + k * 0.157, v + j * 0.1],
            0.012,
            0.012,
            6,
          )
      y.shape(
        iron,
        turned(
          [
            [0.051, 0],
            [0.046, 0.026],
            [0.036, 0.033],
            [0.046, 0.038],
            [0.046, 0.053],
            [0.038, 0.058],
            [0, 0.058],
          ],
          12,
        ),
        u - 0.097,
        0.621,
        v,
      ).rotation.z = 0.42
      y.box(0x997c4c, u - 0.117, 0.682, v, 0.058, 0.011, 0.013).rotation.z = 0.42
    }
  }
}

export function woodpile(y: Yard, x: number, z: number, far?: Yard) {
  // One dark block inside the stack stands for it from afar.
  far?.box(0x7d6040, x, 0.33, z, 0.62, 0.64, 1.45, f.logs)
  splitLogs(y, x, z)
  y.solid(x, z, 0.76, 0.81, 1.77)
}

export function splitLogs(y: Parts, x: number, z: number) {
  const rng = random(Math.floor(x * 13 + z * 100))
  for (let j = 0; j < 5; j++)
    for (let i = 0; i < 10 - j; i++) {
      const v = z + (i - (9 - j) / 2) * 0.178,
        h = 0.086 + j * 0.154,
        end = x + 0.34 + rng() * 0.084
      y.rod(i % 3 === 0 ? 0x71604a : 0x523723, [x - 0.34, h, v], [end, h, v], 0.092, 0.089, 9, f.bark)
      const cut = new T.CircleGeometry(0.077, 9)
      cut.rotateZ(rng() * 6.28).rotateY(Math.PI / 2)
      y.shape(rng() > 0.5 ? 0xf3dca5 : 0xd2b580, cut, end + 0.001, h, v, f.endGrain)
    }
}

// Sample in world space, build in the strip's frame. Beyond the graded
// apron even the four feet of a small shed can be at different heights.
export function ground(y: Yard, x: number, z: number) {
  const p = localPoint(y.s, x, z)
  return altitude(p.x, p.z) - y.s.y
}

export function rack(y: Yard, x: number, h: number, z: number) {
  y.box(0x483323, x, h, z, 0.088, 0.23, 0.29, f.boards)
  for (const k of sides) {
    const point = (u: number, v: number, d: number): [number, number, number] => [
      x + d,
      h + v,
      z + u * k,
    ]
    const horn = [
      point(0.025, 0, 0.07),
      point(0.16, 0.14, 0.21),
      point(0.44, 0.17, 0.28),
      point(0.65, 0.35, 0.2),
      point(0.69, 0.52, 0.14),
      point(0.63, 0.63, 0.17),
    ]
    for (let i = 1; i < horn.length; i++)
      y.rod(0xbda27b, horn[i - 1], horn[i], 0.041 - i * 0.004, 0.034 - i * 0.005, 6)
    for (const [i, u, v, d] of [
      [1, 0.2, 0.08, 0.42],
      [2, 0.39, 0.39, 0.32],
      [3, 0.52, 0.56, 0.26],
      [4, 0.79, 0.67, 0.13],
    ])
      y.rod(cream, horn[i], point(u, v, d), 0.023, 0.005, 5)
  }
}

// Cork line hanging slack between two posts, a mending net below it.
export function fishingNet(y: Yard, x: number, z: number) {
  for (const k of sides) y.box(timber, x, 1.09, z + 1.85 * k, 0.115, 2.18, 0.12)
  const at = (u: number, v: number): [number, number, number] => [
    x + 0.067 * Math.sin(u * 12 + v * 4),
    2.04 - 0.34 * (1 - u * u) - v * 1.32,
    z + u * 1.85,
  ]
  for (let i = 0; i <= 32; i++) {
    const u = i / 16 - 1
    y.rod(0x51544a, at(u, 0), at(u, 1), 0.007, 0.007, 3)
    if (i % 3 === 1) y.rod(i % 2 ? 0xc5682e : cream, at(u - 0.024, 0), at(u + 0.024, 0), 0.056)
  }
  for (let j = 0; j <= 11; j++)
    for (let i = -4; i < 4; i++) {
      const a = at(i / 4, j / 11),
        b = at((i + 1) / 4, j / 11)
      y.rod(j === 0 ? timber : 0x464839, a, b, j === 0 ? 0.019 : 0.007, j === 0 ? 0.019 : 0.007, 4)
    }
  y.solid(x, z, 0.15, 2.16, 3.8)
}
