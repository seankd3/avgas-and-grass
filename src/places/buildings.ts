import * as T from 'three'
import { finish as f } from './materials'
import { black, cream, iron, red, sides, timber, Yard } from './yard'

export type Flue = [number, number, number]

export function sign(
  yard: Yard,
  id: number,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
) {
  yard.box(iron, x, y, z, 0.1, height + 0.1, width + 0.1)
  yard.shape(0xffffff, new T.PlaneGeometry(width, height), x + 0.056, y, z, id).rotation.y = Math.PI / 2
}

// Ridge along the local X axis, front elevation facing the strip.
function gable(
  yard: Yard,
  x: number,
  z: number,
  depth: number,
  width: number,
  eave: number,
  rise: number,
  wall: number,
  roof: number,
  tile: number = f.tin,
) {
  const half = width / 2,
    over = half + 0.36,
    pitch = Math.atan2(rise, half)
  for (const side of sides) {
    const end = x + (side * depth) / 2
    const tri = new T.BufferGeometry()
    tri.setAttribute(
      'position',
      new T.Float32BufferAttribute([0, 0, side * half, 0, 0, -side * half, 0, rise, 0], 3),
    )
    tri.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2))
    tri.setIndex([0, 1, 2])
    tri.computeVertexNormals()
    yard.shape(wall, tri, end, eave, z, f.ply)
    if (tile === f.tin) {
      const inside = tri.clone().setIndex([2, 1, 0])
      inside.computeVertexNormals()
      yard.shape(wall, inside, end - side * 0.05, eave, z, f.ply)
    }
    const y = eave + rise * (1 - over / width)
    const slope = over / Math.cos(pitch)
    yard.box(roof, x, y, z + (side * over) / 2, depth + 1, 0.145, slope, tile).rotation.x = side * pitch
    for (const k of sides)
      yard.box(
        cream,
        x + k * (depth / 2 + 0.45),
        y - 0.085,
        z + (side * over) / 2,
        0.13,
        0.19,
        slope,
      ).rotation.x = side * pitch
    yard.box(roof, x, eave - 0.15, z + side * over, depth + 1, 0.19, 0.1)
  }
  yard.box(roof, x, eave + rise + 0.05, z, depth + 1, 0.14, 0.32)
}

function windowFrame(
  yard: Yard,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  side = 0,
) {
  function pane(
    c: number,
    offset: number,
    u: number,
    v: number,
    w: number,
    h: number,
    d: number,
    tile?: number,
  ) {
    if (side) yard.box(c, x + u, y + v, z + side * offset, w, h, d, tile)
    else yard.box(c, x + offset, y + v, z + u, d, h, w, tile)
  }
  pane(black, 0.03, 0, 0, width + 0.21, height + 0.22, 0.09)
  pane(cream, 0.065, 0, 0, width + 0.15, height + 0.14, 0.08)
  pane(0xb9c4ce, 0.109, 0, 0, width, height, 0.025, f.glass)
  pane(cream, 0.13, 0, 0, 0.045, height, 0.05)
  pane(cream, 0.13, 0, height * 0.18, width, 0.045, 0.05)
  pane(cream, 0.12, 0, -height / 2 - 0.06, width + 0.28, 0.075, 0.25)
}

function door(yard: Yard, x: number, z: number, floor: number, color: number) {
  yard.box(cream, x + 0.06, 1.07 + floor, z, 0.12, 2.14, 1.16)
  yard.box(color, x + 0.13, 1.03 + floor, z, 0.065, 2.06, 0.98, f.paint)
  yard.box(cream, x + 0.17, 1.45 + floor, z, 0.05, 0.79, 0.69)
  yard.box(0xb2c0c1, x + 0.21, 1.45 + floor, z, 0.03, 0.66, 0.57, f.glass)
  yard.rod(0xc3a064, [x + 0.16, 1 + floor, z + 0.39], [x + 0.26, 1 + floor, z + 0.39], 0.045)
}

export function cabin(
  shell: Yard,
  near: Yard,
  smoke: Flue[],
  x: number,
  z: number,
  wall: number,
  roof: number,
  depth = 7,
  width = 9,
  kind: 'house' | 'log' | 'store' | 'clinic' | 'school' | 'church' | 'shed' = 'house',
  lit = false,
) {
  const log = kind === 'log',
    entry = kind === 'house',
    church = kind === 'church'
  const front = x + depth / 2,
    half = width / 2
  const floor = kind === 'shed' ? 0.18 : 0.64,
    eave = church ? 4.9 : floor + 2.85,
    rise = width * (church ? 0.47 : 0.21)
  shell.box(0x49382d, x, floor - 0.1, z, depth + 0.2, 0.24, width + 0.2)
  shell.box(wall, x, (eave + floor) / 2, z, depth, eave - floor, width, log ? f.logs : f.ply)
  gable(shell, x, z, depth, width, eave, rise, wall, roof, kind === 'shed' ? f.tar : f.roof)
  shell.solid(x, z, depth, eave, width)
  for (let i = 0; i < 3; i++)
    shell.solid(x, z, depth, rise / 3, width * (1 - (i + 0.5) / 3), eave + (i * rise) / 3)
  for (const side of sides) {
    const end = z + side * half
    for (const k of sides) {
      shell.box(
        log ? timber : cream,
        x + depth * 0.5 * k,
        (floor + eave) / 2,
        end,
        0.16,
        eave - floor,
        0.16,
      )
      windowFrame(
        near,
        x + k * depth * 0.26,
        floor + 1.59,
        end + (log ? 0.127 * side : 0),
        1.33,
        church ? 2.25 : 1.14,
        side,
      )
      if (side === 1)
        for (let i = -1; i <= 1; i++)
          shell.box(
            0x554339,
            x + k * (depth / 2 - 0.28),
            floor * 0.42,
            z + i * (half - 0.27),
            0.25,
            floor + 0.28,
            0.25,
          )
    }
    if (log)
      for (let i = 0; i < 13; i++) {
        const y = floor + 0.1 + i * 0.218
        near.rod(
          i % 2 ? 0x937253 : 0x856144,
          [x - depth / 2 - 0.17, y, end],
          [front + 0.17, y, end],
          0.125,
        )
        if (side === 1)
          near.rod(0x875f43, [front, y, z - half - 0.23], [front, y, z + half + 0.23], 0.118)
      }
    if (width > 5.4)
      windowFrame(
        near,
        front + (log ? 0.121 : 0),
        floor + 1.55,
        z + side * width * 0.32,
        width > 10 ? 2.55 : 1.42,
        1.23,
      )
    if (width > 14)
      windowFrame(near, front + (log ? 0.121 : 0), floor + 1.55, z + side * width * 0.15, 1.9, 1.23)
  }
  if (entry) {
    shell.box(wall, front + 0.87, floor + 1.2, z, 1.74, 2.4, 2.38, f.ply)
    shell.box(roof, front + 0.86, floor + 2.46, z, 2.19, 0.13, 2.81, f.roof).rotation.z = -0.12
    shell.solid(front + 0.87, z, 1.74, floor + 2.51, 2.38)
    for (const k of sides) near.box(cream, front + 1.74, floor + 1.19, z + k * 1.17, 0.13, 2.36, 0.11)
  }
  const step = front + (entry ? 1.74 : log ? 0.12 : 0)
  door(near, step, z, floor, kind === 'clinic' ? red : 0x385449)
  for (let j = 0; j < 4; j++)
    near.box(timber, step + 0.25 + j * 0.33, floor * (0.89 - j * 0.235), z, 0.39, 0.15, 1.65, f.boards)
  if (kind === 'store' || kind === 'school' || kind === 'clinic')
    sign(shell, f[kind], front + 0.14, 3.45, z, 5.6, 0.78)
  if (church) {
    shell.box(cream, front - 1, 6.3, z, 2.4, 4.6, 2.6, f.ply)
    shell.rod(iron, [front - 1, 8.55, z], [front - 1, 11, z], 2.19, 0.04, 4).rotation.y = Math.PI / 4
    near.box(iron, front + 0.23, 7.71, z, 0.1, 1.24, 1.1)
    shell.box(cream, front - 1, 11.45, z, 0.155, 1.84, 0.155)
    shell.box(cream, front - 1, 11.75, z, 0.155, 0.155, 1.06)
    shell.solid(front - 1, z, 2.4, 12.38 - eave, 2.6, eave)
  } else if (kind !== 'shed') {
    const sx = x - depth * 0.24,
      sz = z - half * 0.39,
      top = eave + rise + 0.83
    shell.rod(iron, [sx, eave, sz], [sx, top, sz], 0.12)
    near.rod(iron, [sx, top, sz], [sx, top + 0.14, sz], 0.23, 0.115)
    shell.solid(sx, sz, 0.25, top - eave, 0.25, eave)
    if (lit) smoke.push([sx, top, sz])
  }
}

export function drums(shell: Yard, near: Yard, x: number, z: number, n: number, pump = false) {
  for (let i = 0; i < n; i++) {
    const v = z + i * 0.72
    shell.rod(i % 3 === 1 ? 0x495d61 : red, [x, 0, v], [x, 0.89, v], 0.293, 0.293, 14, f.paint)
    for (const y of [0.02, 0.287, 0.591, 0.875])
      near.rod(iron, [x, y, v], [x, y + 0.022, v], 0.305, 0.305, 14)
    near.rod(cream, [x, 0.36, v], [x, 0.51, v], 0.295, 0.295, 14)
    near.rod(black, [x + 0.19, 0.88, v], [x + 0.19, 0.92, v], 0.044)
  }
  shell.solid(x, z + (n - 1) * 0.36, 0.61, 0.91, (n - 1) * 0.72 + 0.61)
  if (!pump) return
  near.rod(iron, [x, 0.89, z], [x, 1.48, z], 0.036)
  near.rod(red, [x, 1.12, z], [x, 1.38, z], 0.085)
  near.rod(iron, [x - 0.08, 1.42, z], [x + 0.53, 1.61, z], 0.026)
  near.rod(black, [x + 0.35, 1.555, z], [x + 0.54, 1.615, z], 0.043)
  const hose = new T.CatmullRomCurve3(
    [
      [0, 1.26, 0],
      [0.29, 1.27, -0.12],
      [0.51, 0.06, -0.28],
      [0.16, 0.1, -0.61],
      [0.04, 0.91, -0.31],
    ].map((p) => new T.Vector3(...p)),
  )
  near.shape(black, new T.TubeGeometry(hose, 20, 0.024, 6, false), x, 0, z)
}

export function hangar(shell: Yard, near: Yard) {
  const x = -36,
    z = 186,
    front = x + 9.5,
    metal = 0xb24f35
  gable(shell, x, z, 19, 23, 6.48, 2.74, metal, 0x7d8582)
  shell.box(0x6f6860, x, 0.04, z, 19, 0.09, 23, f.tar)
  shell.box(metal, x - 9.4, 3.24, z, 0.2, 6.48, 23, f.tin)
  shell.solid(x - 9.4, z, 0.2, 6.48, 23)
  // Stepped strips follow both slopes above the open, walkable bay.
  for (let i = 0; i < 5; i++) {
    const d = 23 * (1 - (i + 0.5) / 5)
    shell.solid(x, z, 19, 0.55, d, 6.48 + i * 0.55)
  }
  for (const side of sides) {
    const wall = z + side * 11.4
    shell.box(metal, x, 3.24, wall, 19, 6.48, 0.2, f.tin)
    shell.solid(x, wall, 19, 6.48, 0.2)
    shell.box(0x523b31, x, 0.35, wall + side * 0.11, 19, 0.7, 0.09, f.rust)
    for (let i = -3; i <= 3; i++) {
      const u = x + i * 2.77
      windowFrame(near, u, 4.72, wall + side * 0.1, 1.99, 1.28, side)
      near.box(iron, u, 3.16, wall - side * 0.23, 0.16, 6.32, 0.22)
      near.box(iron, u, 7.74, z + side * 5.65, 0.15, 0.24, 11.76).rotation.x = side * 0.235
      if (side === 1) near.box(iron, u, 6.25, z, 0.13, 0.17, 22.8)
      for (let j = 0; j < 5; j++) {
        const v = z + side * j * 2.17
        near.rod(iron, [u, 6.25, v], [u, 8.85 - j * 0.51, v + side * 2.17], 0.058, 0.058, 5)
      }
      if (i % 2 === 0) {
        const v = z + side * 4.9
        near.rod(iron, [u, 6.25, v], [u, 5.79, v], 0.035)
        near.rod(0x676862, [u, 5.63, v], [u, 5.83, v], 0.381, 0.105, 12)
        near.rod(cream, [u, 5.603, v], [u, 5.639, v], 0.304, 0.304, 12)
      }
    }
    // The doors are partly retracted. Leave the opening clear all the way to the back.
    const center = z + side * 6.9
    shell.box(metal, front, 3.16, center, 0.2, 6.32, 9.2, f.tin)
    shell.solid(front, center, 0.25, 6.32, 9.2)
    for (let j = 0; j < 5; j++)
      near.box(0x692f24, front + 0.115, 3.16, z + side * (2.36 + j * 2.25), 0.09, 6.3, 0.09)
    for (const y of [0.45, 3.68, 5.28]) near.box(0x843628, front + 0.12, y, center, 0.11, 0.11, 9.23)
    for (let j = 0; j < 4; j++)
      windowFrame(near, front + 0.12, 4.5, z + side * (3.47 + j * 2.25), 1.58, 0.86)
    shell.box(cream, front + 0.15, 3.18, z + side * 2.33, 0.16, 6.36, 0.16)
    near.rod(iron, [front + 0.28, 1, z + side * 2.7], [front + 0.28, 1.62, z + side * 2.7], 0.035)
    near.box(iron, front + 0.23, 1.31, z + side * 2.7, 0.12, 0.09, 0.08)
    for (let j = 0; j < 4; j++) {
      near.box(timber, x - 8.8, 0.155 + j * 0.67, z + side * 3.5, 1.2, 0.124, 5.4, f.boards)
      for (let k = 0; k < 4; k++) {
        const v = z + side * (1.55 + k * 1.21)
        near.box(j % 2 ? 0x916548 : 0x927754, x - 8.8, 0.414 + j * 0.67, v, 0.85, 0.39, 0.868, f.paint)
        near.box(cream, x - 8.36, 0.438 + j * 0.67, v, 0.033, 0.123, 0.297)
      }
    }
    for (const k of sides) near.box(iron, x - 8.19, 1.29, z + side * 3.5 + k * 2.64, 0.134, 2.58, 0.12)
    for (let j = 0; j < 4; j++)
      near.shape(
        black,
        new T.TorusGeometry(0.398, 0.131, 7, 20),
        -42,
        0.138 + j * 0.258,
        z + side * 8,
      ).rotation.x = Math.PI / 2
    shell.solid(x - 8.8, z + side * 3.5, 1.2, 2.66, 5.4)
  }
  shell.box(iron, front, 6.4, z, 0.4, 0.22, 23.46)
  shell.solid(front, z, 0.4, 0.24, 23.46, 6.28)
  sign(shell, f.hangar, front + 0.23, 7.33, z, 11.6, 1.15)
  for (const i of [-1, 0, 1]) {
    const v = z + i * 4.34
    near.rod(iron, [front, 8, v], [front + 0.86, 8.28, v], 0.042)
    near.rod(iron, [front + 0.86, 8.13, v], [front + 0.86, 8.33, v], 0.25, 0.08)
    near.rod(cream, [front + 0.86, 8.08, v], [front + 0.86, 8.13, v], 0.154)
  }
  // Tool chest, upper shelves and a trestle bench in the visible bay.
  near.box(0x8b3024, -42.7, 0.683, 189, 1.13, 1.34, 2.55, f.paint)
  for (let i = 0; i < 6; i++) near.box(iron, -42.11, 0.19 + i * 0.196, 189, 0.05, 0.058, 2.39)
  near.box(timber, -42.7, 1.215, 182, 1.36, 0.158, 4.84, f.boards)
  for (const k of sides) near.box(iron, -42.7, 0.59, 182 + k * 2.16, 0.943, 1.18, 0.15)
  shell.solid(-42.7, 189, 1.13, 1.34, 2.55)
  shell.solid(-42.7, 182, 1.36, 1.3, 4.84)
  drums(shell, near, -31, 182, 5)
}

export function fuelShed(shell: Yard, near: Yard, x: number, z: number) {
  shell.box(0x9d876d, x, 1.35, z, 3.8, 2.7, 5.3, f.ply)
  shell.box(iron, x + 0.45, 2.84, z, 5.53, 0.14, 5.84, f.roof).rotation.z = -0.074
  shell.solid(x, z, 3.8, 2.82, 5.3)
  for (const k of sides) {
    near.box(iron, x + 3.05, 1.33, z + k * 2.55, 0.105, 2.66, 0.105)
    shell.solid(x + 3.05, z + k * 2.55, 0.105, 2.66, 0.105)
  }
  door(near, x + 1.9, z - 1.59, 0.03, red)
  sign(shell, f.fuel, x + 3.27, 2.46, z, 4.63, 0.5)
  sign(near, f.warning, x + 2.02, 1.57, z + 1, 1.68, 0.3)
  drums(shell, near, x + 2.68, z - 0.35, 4, true)
}
