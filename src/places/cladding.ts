import * as T from 'three'
import { random } from '../land'
import { finish as f } from './materials'
import { black, cream, iron, sides, type Parts, type Yard } from './yard'

// Work in the face of the wall, +Z out. A tin atlas cell contains 32
// corrugations. Cut seven at a time from inside the padded edges so the
// pressed profile, washers and normal map stay in phase at every lap.
function sheetUV(geo: T.BufferGeometry, start: number) {
  const uv = geo.attributes.uv
  for (let j = 0; j < uv.count; j++)
    uv.setX(j, ((start + 7 * uv.getX(j)) / 32 - 0.02) / 0.96)
}

export function hangarWall(
  shell: Yard, near: Yard, x: number, z: number, yaw: number,
  span: number, height: number, door = false,
) {
  const rng = random(Math.round(x * 14713 + z * 113))
  const count = Math.round(span / 0.78), width = span / count
  shell.place(x, 0, z, yaw, p => {
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) * width - span / 2
      const color = [0xbc5237, 0xba4c32, 0xc05940, 0xb34932, 0xc15c42][Math.floor(rng() * 5)]
      const start = 1 + Math.floor(rng() * 4) * 7
      // The flat liner and returns close the back, ends and top. Drop
      // the front face so only the rolled skin takes the exterior light.
      const liner = new T.BoxGeometry(width, height, 0.2)
      const front = liner.groups[4]
      const ids = liner.index!.array
      liner.setIndex([...ids.slice(0, front.start), ...ids.slice(front.start + front.count)])
      sheetUV(liner, start)
      p.shape(color, liner, u, height / 2, -0.1, f.tin)
      const skin = new T.PlaneGeometry(width, height, 28)
      const { position, uv } = skin.attributes
      for (let j = 0; j < position.count; j++) {
        const phase = uv.getX(j) * 14 * Math.PI
        position.setZ(j, 0.007 * (1 - Math.cos(phase)))
      }
      skin.computeVertexNormals()
      sheetUV(skin, start)
      p.shape(color, skin, u, height / 2, 0, f.tin)
    }
    // A faded belt course lines up across the moving and fixed walls.
    p.box(0xd9c9a7, 0, 3.48, 0.02, span, 0.26, 0.033, f.paint)
    p.box(0x704333, 0, 3.33, 0.021, span, 0.045, 0.048)
    p.box(0x533e34, 0, 0.15, 0.02, span, 0.3, 0.049, f.rust)
  })
  near.place(x, 0, z, yaw, p => {
    // Lapped skirting above the kick rail, with occasional replacement tin.
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) * width - span / 2
      const tall = !door && rng() < 0.11
      const h = (tall ? 1.08 : door ? 0.33 : 0.55) + rng() * 0.026
      p.box(tall ? 0x918678 : rng() < 0.3 ? 0x784631 : 0x8f5036,
        u, 0.125 + h / 2, 0.033, width - 0.004, h, 0.027, f.rust)
    }
    p.box(iron, 0, 0.17, 0.053, span, 0.085, 0.036, f.paint)
    p.box(0xbeaf97, 0, 3.645, 0.035, span, 0.046, 0.071)
    if (!door) {
      for (const k of sides) p.box(0x933c2b, k * (span / 2 - 0.062), height / 2, 0.026, 0.13, height, 0.073, f.paint)
    }
  })
}

/** The tin of the hangar wall carried on up to the roof, behind a strip of flashing at the joint. */
export function hangarGable(shell: Yard, x: number, y: number, z: number, side: number, span: number, rise: number) {
  const rng = random(Math.round(x * 171 + z * 13)), count = Math.round(span / 0.78), width = span / count
  const high = (u: number) => rise * Math.max(0, 1 - Math.abs(2 * u / span))
  shell.place(x, y, z, side * Math.PI / 2, p => {
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) * width - span / 2, start = 1 + Math.floor(rng() * 4) * 7
      const color = [0xbc5237, 0xba4c32, 0xc05940, 0xb34932, 0xc15c42][Math.floor(rng() * 5)]
      // The front is pressed like the wall. The back is seen only from inside the bay.
      for (const face of [0, 1]) {
        const skin = new T.PlaneGeometry(width, 1, face ? 2 : 28), { position, uv } = skin.attributes
        for (let j = 0; j < position.count; j++) {
          const h = (position.getY(j) + 0.5) * high(u + position.getX(j))
          position.setXYZ(j, position.getX(j), h, face ? -0.05 : 0.007 * (1 - Math.cos(uv.getX(j) * 14 * Math.PI)))
          uv.setY(j, h / 6.48)
        }
        if (face) skin.setIndex([...skin.index!.array].reverse())
        skin.computeVertexNormals()
        sheetUV(skin, start)
        p.shape(color, skin, u, 0, 0, f.tin)
      }
    }
    p.box(0x8d3b29, 0, 0.02, 0.022, span + 0.2, 0.17, 0.03, f.paint)
    p.box(0x6f3022, 0, -0.07, 0.034, span + 0.2, 0.02, 0.036, f.rust)
  })
}

// Bypass track with a weather hood, end stops and paired roller straps.
// Local +X faces the apron. Keep the moving hardware outside the opening.
export function slidingGear(p: Parts, side: number) {
  const darkRed = 0x873a29
  for (let j = 0; j < 4; j++) {
    const v = side * (3.47 + j * 2.25)
    const dir = j % 2 ? -side : side
    // Gusseted braces stop at the waist rail, below the high lights.
    p.box(darkRed, 0.156, 1.94, v, 0.068, 0.124, Math.hypot(2.17, 2.86), f.paint)
      .rotation.x = dir * Math.atan2(2.86, 2.17)
    for (const k of sides) {
      const u = v + k * 1.034
      const y = 1.94 - dir * k * 1.37
      p.box(0x773e2c, 0.192, y, u, 0.022, 0.25, 0.164, f.rust)
      for (const t of sides) p.box(0xb5a48c, 0.212, y + t * 0.074, u, 0.026, 0.032, 0.032)
    }
    if (j === 1 || j === 2) continue
    for (const k of sides) {
      const u = v + k * 0.76
      p.box(0x703e2b, 0.148, 5.916, u, 0.108, 0.55, 0.19, f.rust)
      p.box(iron, 0.219, 6.045, u, 0.056, 0.73, 0.123, f.paint)
      p.rod(black, [0.203, 6.37, u], [0.269, 6.37, u], 0.128, 0.128, 12)
      p.rod(0xa08f79, [0.27, 6.37, u], [0.303, 6.37, u], 0.053, 0.053, 6)
      for (const y of [5.78, 5.98]) p.box(0xb6aa98, 0.253, y, u, 0.026, 0.041, 0.041)
    }
  }
  // Bent steel pull with a polished grip and a scuffed backing plate.
  const v = side * 2.73
  p.box(0x6b4736, 0.145, 1.28, v, 0.044, 0.79, 0.206, f.rust)
  for (const k of sides) {
    const y = 1.28 + k * 0.293
    p.rod(iron, [0.164, y, v], [0.31, y, v], 0.041, 0.033)
    for (const t of sides) p.rod(0xa99780, [0.166, y, v + t * 0.069], [0.18, y, v + t * 0.069], 0.015, 0.015, 6)
  }
  p.rod(iron, [0.306, 0.95, v], [0.306, 1.61, v], 0.033, 0.033, 12)
  p.rod(0x938976, [0.306, 1.077, v], [0.306, 1.483, v], 0.034, 0.034, 12, f.paint)
}

function flip(geo: T.BufferGeometry) {
  const { uv } = geo.attributes
  for (let j = 0; j < uv.count; j++) uv.setX(j, 1 - uv.getX(j))
}

/** The part of a flat outline above a height, or below it with `up` -1. */
function above(height: number, up: number, outline: [number, number][]) {
  return outline.flatMap(([x, y], i): [number, number][] => {
    const [u, v] = outline[(i + 1) % outline.length], here = (y - height) * up >= 0, there = (v - height) * up >= 0
    const cut: [number, number][] = here === there ? [] : [[x + ((u - x) * (height - y)) / (v - y), height]]
    return here ? [[x, y], ...cut] : cut
  })
}

/** The triangle above a wall, cut into sheets as wide as those below so the boards run on up. */
export function gableEnd(shell: Parts, x: number, y: number, z: number, side: number, width: number, rise: number, color: number, siding: number) {
  const n = 2 * Math.max(1, Math.round(width / 5.2)), at: number[] = [], uv: number[] = [], index: number[] = []
  const high = (t: number) => rise * (1 - Math.abs(2 * t - 1)), sheet = 2.85
  for (let i = 0; i < n; i++) {
    const [a, b] = [i / n, (i + 1) / n]
    // Another course of sheets starts above each one, so the boards stay level all the way up.
    for (let foot = 0; foot < Math.max(high(a), high(b)) - 1e-6; foot += sheet) {
      const piece = above(foot, 1, above(foot + sheet, -1, [[a, 0], [b, 0], [b, high(b)], [a, high(a)]]))
        .filter(([t, h], j, all) => Math.hypot((t - all.at(j - 1)![0]) * width, h - all.at(j - 1)![1]) > 1e-5)
      if (piece.length < 3) continue
      const k = at.length / 3
      for (const [t, h] of piece) {
        const u = (t - a) / (b - a)
        at.push(0, h, side * (0.5 - t) * width)
        uv.push(i % 2 ? 1 - u : u, (h - foot) / sheet)
      }
      for (let j = 2; j < piece.length; j++) index.push(k, k + j - 1, k + j)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(at, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  geo.computeVertexNormals()
  shell.shape(color, geo, x, y, z, siding)
}

// The same plywood cell covers sixteen boards. Keep them about 16 cm
// across on a fishing shack and on the long schoolhouse elevation alike.
export function plankWalls(
  shell: Yard, x: number, z: number, depth: number, width: number,
  floor: number, height: number, color: number, siding: number = f.ply,
) {
  const rng = random(Math.round(x * 173 + z * 31))
  // Bare wood greys sheet by sheet. One coat of paint covers a whole wall.
  const uneven = siding === f.ply ? 0.28 : siding === f.lapOld || siding === f.battenOld ? 0.12 : 0.04
  function wall(span: number, p: Parts) {
    const count = Math.max(1, Math.round(span / 2.6)), w = span / count
    for (let i = 0; i < count; i++) {
      const tint = new T.Color(color).multiplyScalar(1 + (rng() - 0.57) * uneven)
      const sheet = new T.BoxGeometry(w, height, 0.12)
      // Turn every other sheet about, so the same knots do not march along the wall.
      if (i % 2 && siding !== f.ply) flip(sheet)
      p.shape(tint.getHex(), sheet, w * (i + 0.5) - span / 2, height / 2, -0.06, siding)
    }
    p.box(0x644c39, 0, 0.06, 0.006, span, 0.12, 0.047, f.boards)
  }
  for (const k of sides) {
    shell.place(x + k * depth / 2, floor, z, k * Math.PI / 2, p => wall(width, p))
    shell.place(x, floor, z + k * width / 2, k > 0 ? 0 : Math.PI, p => wall(depth - 0.24, p))
  }
}

export function louver(p: Parts, x: number, y: number, z: number, width: number) {
  p.box(cream, x + 0.042, y, z, 0.111, width * 0.85, width, f.paint)
  p.box(black, x + 0.103, y, z, 0.02, width * 0.72, width * 0.87)
  for (let i = -2; i <= 2; i++)
    p.box(0xa69b87, x + 0.144, y + i * width * 0.137, z, 0.11, 0.026, width * 0.865)
      .rotation.z = -0.53
  p.box(iron, x + 0.109, y + width * 0.426, z, 0.24, 0.032, width + 0.08)
}

// Galvanized eavestrough, two dog-legged downpipes and three band
// clamps per pipe. Keep the shoes tucked beneath the roof overhang.
export function rainwater(near: Yard, x: number, z: number, side: number, span: number, outlet: number) {
  const tin = 0x98968a, edge = z + side * 0.49, wall = z + side * 0.154
  near.box(tin, x, 6.309, edge, span + 0.89, 0.15, 0.186, f.paint)
  near.box(iron, x, 6.385, edge, span + 0.85, 0.008, 0.15)
  near.box(0xb9b6a6, x, 6.378, edge + side * 0.095, span + 0.93, 0.034, 0.042)
  for (const k of sides) {
    const u = x + k * outlet
    near.rod(tin, [u, 6.32, edge], [u, 6.1, edge], 0.088, 0.069)
    near.rod(tin, [u, 6.14, edge], [u, 5.78, wall], 0.07)
    near.rod(tin, [u, 5.82, wall], [u, 0.29, wall], 0.07)
    near.rod(0x92745a, [u, 0.32, wall], [u, 0.16, z + side * 0.362], 0.071, 0.079, 8, f.rust)
    near.rod(black, [u, 0.166, z + side * 0.361], [u, 0.155, z + side * 0.368], 0.063)
    for (const y of [0.54, 3.22, 5.65]) {
      near.box(iron, u, y, z + side * 0.078, 0.116, 0.062, 0.153)
      near.rod(iron, [u, y, wall], [u, y + 0.054, wall], 0.085)
    }
  }
}

// A meter can and fused disconnect below the riser. Local +X faces out.
export function serviceDrop(p: Parts, height: number) {
  const metal = 0x85887e
  p.box(0x55564d, 0.071, 1.48, 0, 0.123, 0.81, 0.36, f.paint)
  p.box(metal, 0.144, 1.676, 0, 0.055, 0.39, 0.342, f.paint)
  p.box(0x868578, 0.147, 1.28, 0, 0.076, 0.37, 0.341, f.paint)
  p.box(iron, 0.186, 1.286, 0.13, 0.036, 0.104, 0.033)
  p.rod(iron, [0.171, 1.689, 0], [0.203, 1.689, 0], 0.14, 0.14, 12)
  p.rod(0xb5bbb1, [0.203, 1.689, 0], [0.254, 1.689, 0], 0.13, 0.123, 12, f.lens)
  p.rod(metal, [0.08, 1.88, 0], [0.08, height, 0], 0.035)
  p.rod(metal, [0.08, 1.09, 0], [0.08, -0.02, 0], 0.028)
  for (const y of [0.78, 2.15, height - 0.15])
    p.box(iron, 0.072, y, 0, 0.117, 0.032, 0.085)
}
