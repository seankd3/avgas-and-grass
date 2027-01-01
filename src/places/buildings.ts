import * as T from 'three'
import { localPoint, random } from '../land'
import { gableEnd, hangarGable, hangarWall, louver, plankWalls, rainwater, serviceDrop, slidingGear } from './cladding'
import { hangarBay, pendants, shopStations } from './hangar'
import { emitShopMachine } from './machines'
import { barrel, lid, turned } from './hardware'
import { rack, fuelLoad, ground, splitLogs, woodpile } from './gear'
import { finish as f } from './materials'
import type { Look } from './village/look'
import { black, cream, iron, red, sides, timber, type Parts, Yard } from './yard'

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
  straight = false,
  siding: number = f.ply,
  trim = cream,
) {
  const half = width / 2,
    over = half + 0.36,
    pitch = Math.atan2(rise, half)
  // The sheet, fascia and ridge settle together between the gable walls.
  const bay = tile === f.tin
  const sag = bay || straight ? 0 : Math.min(0.17, depth * 0.016) * (0.72 + 0.28 * Math.sin(z))
  function sheet(color: number, y: number, dz: number, h: number, d: number, angle: number, id: number) {
    const geo = new T.BoxGeometry(depth + 1, h, d, 10)
    geo.rotateX(angle)
    const pos = geo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getX(i) * 2) / (depth + 1)
      pos.setY(i, pos.getY(i) - sag * (1 - t * t))
    }
    geo.computeVertexNormals()
    // Water runs down the ribs, so they lie from ridge to eave. U climbs from the eave.
    if (id === f.roof || id === f.shake) {
      const { uv } = geo.attributes
      for (let i = 0; i < uv.count; i++) uv.setXY(i, dz > 0 ? uv.getY(i) : 1 - uv.getY(i), uv.getX(i))
    }
    yard.shape(color, geo, x, y, z + dz, id)
  }
  for (const side of sides) {
    const end = x + (side * depth) / 2
    if (!bay) gableEnd(yard, end, eave, z, side, width, rise, wall, siding)
    else hangarGable(yard, end, eave, z, side, width, rise)
    const y = eave + rise * (1 - over / width)
    const slope = over / Math.cos(pitch)
    if (bay) {
      // Break on the exact skylight curbs so seams run continuously
      // downhill past the two openings in the north slope.
      const edges = [-10, -7.56, -5.115, -3.195, 0, 3.195, 5.115, 7.56, 10]
      const courses = [0, 1.96, 4.64, 8.24, over]
      for (let i = 1; i < edges.length; i++) {
        const a = edges[i - 1], b = edges[i]
        const shade = new T.Color(roof).multiplyScalar(1 + 0.14 * Math.sin(i * 13.7 + side))
        for (let j = 1; j < courses.length; j++) {
          if (side < 0 && j === 2 && (i === 3 || i === 6)) continue
          const lo = courses[j - 1], hi = courses[j], v = (lo + hi) / 2
          yard.box(shade.getHex(), x + (a + b) / 2, eave + rise - (v * rise) / half,
            z + side * v, b - a, 0.145, (hi - lo) / Math.cos(pitch), tile).rotation.x = side * pitch
        }
      }
    } else sheet(roof, y, (side * over) / 2, 0.145, slope, side * pitch, tile)
    for (const k of sides)
      yard.box(
        trim,
        x + k * (depth / 2 + 0.45),
        y - 0.085,
        z + (side * over) / 2,
        0.13,
        0.19,
        slope,
      ).rotation.x = side * pitch
    sheet(roof, eave - 0.15, side * over, 0.19, 0.1, 0, f.paint)
  }
  sheet(roof, eave + rise + 0.05, 0, 0.14, 0.32, 0, f.paint)
  return { pitch, over, sag }
}

// Kept houses get true eaves and a painted fascia board whose shadow lies in
// one straight line on the siding. Worn ones keep their settled sheets and
// carry a few mismatched flashing patches where the edge has leaked.
function eaves(
  shell: Yard,
  near: Yard,
  x: number,
  z: number,
  depth: number,
  eave: number,
  rise: number,
  width: number,
  roof: { pitch: number; over: number; sag: number },
  rng: () => number,
  trim: number,
) {
  const { pitch, over, sag } = roof
  const edge = eave - (rise * 0.36) / (width / 2)
  if (!sag) {
    for (const side of sides)
      shell.box(trim, x, eave - 0.18, z + side * (over + 0.066), depth + 1.02, 0.24, 0.032, f.paint)
    return
  }
  const sin = Math.sin(pitch),
    cos = Math.cos(pitch)
  const metals = [
    [0xa9ada8, f.tin],
    [0x8d918c, f.paint],
    [0x8a5a3e, f.rust],
    [0x2c2a29, f.tar],
  ] as const
  const count = 2 + Math.floor(rng() * 3)
  for (let i = 0; i < count; i++) {
    const side = rng() < 0.5 ? -1 : 1
    const len = 0.45 + rng() * 1.05,
      up = 0.3 + rng() * 0.4
    const u = x + (rng() - 0.5) * (depth - len)
    const t = (2 * (u - x)) / (depth + 1)
    const y = edge - sag * (1 - t * t)
    const [color, tile] = metals[Math.floor(rng() * metals.length)]
    // Lie on the sheet with the lower edge at the eave, a little proud.
    const lift = rng() < 0.35 ? (rng() - 0.5) * 0.06 : 0
    const s = up / 2 - 0.02
    const piece = near.box(
      color,
      u,
      y + 0.0725 * cos + s * sin + 0.008,
      z + side * (over + 0.0725 * sin - s * cos),
      len,
      0.006,
      up,
      tile,
    )
    piece.rotation.set(side * pitch, 0, lift)
    // Bent down over the fascia to a drip below it, then a tar bead along the upper lap.
    near.box(color, u, y - 0.045, z + side * (over + 0.057), len, 0.2, 0.006, tile).rotation.z = lift * 0.5
    const bead = up - 0.03
    near.box(
      0x1d1b1a,
      u,
      y + 0.0725 * cos + bead * sin + 0.012,
      z + side * (over + 0.0725 * sin - bead * cos),
      len + 0.04,
      0.008,
      0.035,
    ).rotation.x = side * pitch
    for (let j = 0; j < Math.floor(len / 0.2); j++) {
      const v = u - len / 2 + 0.1 + j * 0.2 + (rng() - 0.5) * 0.04
      near.box(0x5d5f5c, v, y - 0.02, z + side * (over + 0.061), 0.013, 0.013, 0.004)
    }
  }
}

const surround = 0.065
/** The green and blue of a pane with a lamp behind it, and of one without. Its red picks the curtains. */
export const litPane = 0xc4ce, darkPane = 0xc420
/** Nobody is home behind one window in four. The others light the yard before them. */
export function roomLight(shell: Yard, near: Yard, x: number, y: number, z: number, width: number, height: number, side: number) {
  if (width <= 2 && random(Math.imul(Math.round(x * 91 + z * 37), 2654435761))() < 0.24) return false
  if (y < 3.2) {
    const aim: [number, number, number] = side ? [0, 0, side] : [1, 0, 0], at = [x + 0.14 * aim[0], y, z + 0.14 * aim[2]] as const, power = 0.7 * width * height
    for (const batch of [shell, near]) batch.lamp(...at, power, aim)
    near.pool(...at, power, aim)
  }
  return true
}

export function windowFrame(
  shell: Yard,
  yard: Yard,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  side = 0,
  trim = cream,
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
    // Glass and its painted surround make the face of a house from afar. Only the joinery fades out.
    const batch = tile === f.curtain || tile === f.bayGlass || offset === surround ? shell : yard
    if (side) batch.box(c, x + u, y + v, z + side * offset, w, h, d, tile)
    else batch.box(c, x + offset, y + v, z + u, d, h, w, tile)
  }
  pane(black, 0.03, 0, 0, width + 0.21, height + 0.22, 0.09)
  pane(trim, surround, 0, 0, width + 0.15, height + 0.14, 0.08, f.frame)
  const tint = Math.round(180 + 62 * Math.sin(3.73 * x + 1.63 * z))
  const bay = yard.s.type === 'base', lit = !bay && roomLight(shell, yard, x, y, z, width, height, side)
  pane((tint << 16) | (bay || lit ? litPane : darkPane), 0.109, 0, 0, width, height, 0.025, bay ? f.bayGlass : f.curtain)
  // Projecting stops, putty line and flashing catch the sky at grazing angles.
  for (const k of sides) {
    pane(0x534a3b, 0.124, k * (width / 2 - 0.008), 0, 0.018, height, 0.011)
    pane(trim, 0.132, k * (width / 2 + 0.021), 0, 0.047, height + 0.073, 0.062, f.paint)
    pane(trim, 0.132, 0, k * (height / 2 + 0.014), width, 0.034, 0.058)
  }
  pane(iron, 0.118, 0, height / 2 + 0.081, width + 0.24, 0.024, 0.214)
  pane(0x554937, 0.124, 0, 0, 0.072, height, 0.01)
  pane(trim, 0.13, 0, 0, 0.045, height, 0.05)
  pane(trim, 0.13, 0, height * 0.18, width, 0.045, 0.05)
  pane(trim, 0.12, 0, -height / 2 - 0.06, width + 0.28, 0.075, 0.25, f.paint)
  pane(0x8f8169, 0.202, 0, -height / 2 - 0.11, width + 0.22, 0.03, 0.05)
}

function door(shell: Yard, yard: Yard, x: number, z: number, floor: number, color: number, trim = cream) {
  shell.box(color, x + 0.08, 1.03 + floor, z, 0.1, 2.06, 0.98, f.frame)
  yard.doors.push(localPoint(yard.s, x + 0.9, z))
  yard.box(trim, x + 0.06, 1.07 + floor, z, 0.12, 2.14, 1.16, f.frame)
  yard.box(color, x + 0.13, 1.03 + floor, z, 0.065, 2.06, 0.98, f.paint)
  yard.box(cream, x + 0.17, 1.45 + floor, z, 0.05, 0.79, 0.69)
  yard.box(0x9c876c, x + 0.17, floor + 0.154, z, 0.021, 0.25, 0.938, f.rust)
  yard.box(iron, x + 0.11, floor + 2.148, z, 0.244, 0.03, 1.28)
  for (const k of sides) {
    yard.box(0x27362f, x + 0.166, floor + 0.655, z + k * 0.196, 0.018, 0.561, 0.331, f.paint)
    yard.box(color, x + 0.178, floor + 0.65, z + k * 0.196, 0.018, 0.506, 0.274, f.paint)
  }
  yard.box(
    0xb2c0c1,
    x + 0.21,
    1.45 + floor,
    z,
    0.03,
    0.66,
    0.57,
    yard.s.type === 'base' ? f.bayGlass : f.curtain,
  )
  for (const k of sides) {
    yard.box(0xa49982, x + 0.224, floor + 1.45, z + k * 0.299, 0.033, 0.726, 0.031, f.paint)
    yard.box(0xa49982, x + 0.224, floor + 1.45 + k * 0.345, z, 0.033, 0.031, 0.57)
    yard.rod(
      iron,
      [x + 0.18, floor + 1 + k * 0.76, z - 0.47],
      [x + 0.18, floor + 1.14 + k * 0.76, z - 0.47],
      0.017,
    )
  }
  yard.box(cream, x + 0.232, floor + 1.45, z, 0.034, 0.024, 0.57)
  yard.box(0x715f40, x + 0.175, floor + 0.966, z + 0.39, 0.032, 0.178, 0.09, f.paint)
  yard.shape(
    0xba9755,
    turned(
      [
        [0.046, 0],
        [0.046, 0.011],
        [0.022, 0.018],
        [0.018, 0.05],
        [0.039, 0.065],
        [0.043, 0.082],
        [0.036, 0.105],
        [0.019, 0.114],
        [0, 0.115],
      ],
      16,
    ),
    x + 0.186,
    1 + floor,
    z + 0.39,
  ).rotation.z = -Math.PI / 2
  yard.rod(black, [x + 0.19, floor + 0.919, z + 0.39], [x + 0.195, floor + 0.919, z + 0.39], 0.011)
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
  look: Partial<Look> = {},
) {
  const trim = look.trim ?? cream, siding = look.siding ?? f.ply
  const log = kind === 'log',
    entry = kind === 'house',
    church = kind === 'church'
  const front = x + depth / 2,
    half = width / 2
  const floor = kind === 'shed' ? 0.18 : 0.64,
    eave = church ? 4.9 : floor + 2.85,
    rise = width * (church ? 0.47 : 0.21)
  shell.box(0x49382d, x, floor - 0.1, z, depth + 0.2, 0.24, width + 0.2)
  if (log) shell.box(wall, x, (eave + floor) / 2, z, depth, eave - floor, width, f.logs)
  else plankWalls(shell, x, z, depth, width, floor, eave - floor, wall, siding)
  // Clinic and church are kept trim. Elsewhere about half the roofs have settled.
  const rng = random(Math.imul(Math.round(x * 7 + z * 13 + width * 3), 2654435761))
  const own = rng() < 0.5
  const kept = look.kept ?? (kind === 'clinic' || church || (kind !== 'shed' && own))
  const sheet = gable(shell, x, z, depth, width, eave, rise, wall, roof, look.roofing ?? (kind === 'shed' ? f.tar : f.roof), kept,
    log ? f.ply : siding, log ? timber : trim)
  if (kind !== 'shed') eaves(shell, near, x, z, depth, eave, rise, width, sheet, rng, log ? timber : trim)
  shell.solid(x, z, depth, eave, width)
  shell.mud(x + 0.8, z, depth + 7, width + 6)
  shell.mud(front + 1.6, z, 7, 3.8)
  for (let i = 0; i < 3; i++)
    shell.solid(x, z, depth, rise / 3, width * (1 - (i + 0.5) / 3), eave + (i * rise) / 3)
  for (const side of sides) {
    const end = z + side * half
    for (const k of sides) {
      shell.box(
        log ? timber : trim,
        x + depth * 0.5 * k,
        (floor + eave) / 2,
        end,
        0.16,
        eave - floor,
        0.16,
        log ? f.boards : f.frame,
      )
      windowFrame(
        shell,
        near,
        x + k * depth * 0.26,
        floor + 1.59,
        end + (log ? 0.127 * side : 0),
        1.33,
        church ? 2.25 : 1.14,
        side,
        trim,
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
          0.125,
          8,
          f.bark,
        )
        if (side === 1)
          near.rod(
            0x875f43,
            [front, y, z - half - 0.23],
            [front, y, z + half + 0.23],
            0.118,
            0.118,
            8,
            f.bark,
          )
      }
    if (width > 5.4)
      windowFrame(
        shell,
        near,
        front + (log ? 0.121 : 0),
        floor + 1.55,
        z + side * width * 0.32,
        width > 10 ? 2.55 : 1.42,
        1.23,
        0,
        trim,
      )
    if (width > 14)
      windowFrame(shell, near, front + (log ? 0.121 : 0), floor + 1.55, z + side * width * 0.15, 1.9, 1.23, 0, trim)
  }
  if (!log && !church && (siding === f.ply || siding === f.lapOld || siding === f.battenOld)) {
    // Tacked-on sheathing below a leaking sill, cut short of the corner trim.
    const v = z + half * (Math.sin(z) > 0.1 ? -0.65 : 0.65)
    near.box(0xb19065, front + 0.032, floor + 0.427, v, 0.056, 0.74, 1.36, f.boards).rotation.x = 0.019
    for (const k of sides)
      near.box(0x745238, front + 0.067, floor + 0.46, v + 0.57 * k, 0.033, 0.82, 0.046)
    if (siding !== f.lapOld) for (let i = -Math.floor(half / 0.53); i <= Math.floor(half / 0.53); i++) {
      const u = i * 0.53
      if (Math.abs(u) < half - 0.15)
        near.box(wall, front + 0.014, floor + 1.42, z + u, 0.032, 2.84, 0.044)
    }
  }
  if (!church && kind !== 'shed') {
    // Ventilate the attic above the entry. Leave room for the lodge and
    // school signs, and put the power service on the side by the boardwalk.
    const h = Math.min(1.05, rise * 0.46)
    louver(near, front, eave + rise * 0.56, z, h)
    if (entry) near.place(front - 0.38, 0, z + half, -Math.PI / 2, p => serviceDrop(p, eave - 0.14))
  }
  if (entry) {
    shell.box(wall, front + 0.87, floor + 1.2, z, 1.74, 2.4, 2.38, siding)
    shell.box(roof, front + 0.86, floor + 2.46, z, 2.19, 0.13, 2.81, look.roofing ?? f.roof).rotation.z = -0.12
    shell.solid(front + 0.87, z, 1.74, floor + 2.51, 2.38)
    for (const k of sides) shell.box(trim, front + 1.74, floor + 1.19, z + k * 1.17, 0.13, 2.36, 0.11)
  }
  const step = front + (entry ? 1.74 : log ? 0.12 : 0)
  if (log && width < 15) rack(near, step + 0.06, floor + 2.29, z)
  if (entry && lit) rack(near, front + 0.063, floor + 2.99, z)
  door(shell, near, step, z, floor, look.door ?? (kind === 'clinic' ? red : 0x385449), trim)
  // Keep the shielded porch light beside the antler mount on log cabins.
  const lamp = log ? z + 0.929 : z
  near.box(iron, step + 0.067, floor + 2.246, lamp, 0.134, 0.145, 0.165)
  near.rod(iron, [step + 0.12, floor + 2.26, lamp], [step + 0.349, floor + 2.26, lamp], 0.026)
  near.rod(0x48564e, [step + 0.346, floor + 2.161, lamp], [step + 0.346, floor + 2.283, lamp], 0.178, 0.049, 10)
  near.rod(cream, [step + 0.346, floor + 2.085, lamp], [step + 0.346, floor + 2.165, lamp], 0.045, 0.074, 8, f.lamp)
  near.pool(step + 0.346, floor + 2.09, lamp)
  for (const yard of [shell, near]) yard.lamp(step + 0.346, floor + 2.09, lamp)
  const count = floor > 0.3 ? 4 : 1
  for (let j = 0; j < count; j++) {
    const u = step + 0.29 + j * 0.33,
      h = floor * (1 - j / count)
    for (const k of sides) {
      near.box(k === 1 ? 0x927253 : timber, u + 0.084 * k, h - 0.043, z, 0.161, 0.086, 1.65, f.porch)
      near.box(iron, u + 0.08, h + 0.001, z + k * 0.645, 0.017, 0.004, 0.017)
    }
    near.box(0x48362a, u + 0.146, h - 0.09, z, 0.026, 0.035, 1.63)
  }
  if (count > 1)
    for (const k of sides)
      near.box(0x5b4637, step + 0.62, 0.245, z + k * 0.645, 1.35, 0.158, 0.098, f.beam).rotation.z = -0.45
  if (look.sign !== false && (kind === 'store' || kind === 'school' || kind === 'clinic'))
    sign(shell, f[kind], front + 0.14, 3.45, z, 5.6, 0.78)
  if (church) {
    shell.box(trim, front - 1, 6.3, z, 2.4, 4.6, 2.6, siding)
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
  const base = shell.s.type === 'base' && !pump ? hangarBay.floor : 0
  drumRow(shell, near, x, z, n, base, pump)
  shell.solid(x, z + (n - 1) * 0.36, 0.61, 0.91, (n - 1) * 0.72 + 0.61, base)
  if (pump) shell.solid(x + 0.2, z, 0.76, 0.75, 0.29, base + 0.91)
}

function drumRow(shell: Yard, near: Yard, x: number, z: number, n: number, base: number, pump: boolean) {
  for (let i = 0; i < n; i++) {
    const v = z + i * 0.72
    const blue = i % 3 === 1,
      angle = pump && !i ? 0 : Math.sin(v * 17) * 1.17
    // A recessed, low-sided core closes the ends in the shadow and
    // distance passes. Only the nearby batch carries the formed sheet.
    shell.rod(blue ? 0x465a60 : red, [x, base, v], [x, base + 0.849, v], 0.263, 0.263, 12, f.paint)
    near.shape(0xffffff, barrel(v, 24), x, base, v, blue ? f.blueDrum : f.drum).rotation.y = angle
    near.shape(blue ? 0x647e85 : 0xbd4831, lid(), x, base, v, f.lid).rotation.y = angle
    for (const k of sides) {
      const u = x + k * 0.193 * Math.cos(angle),
        t = v - k * 0.193 * Math.sin(angle),
        r = k === 1 ? 0.045 : 0.027
      near.shape(
        0x574539,
        turned(
          [
            [r * 1.32, 0],
            [r * 1.2, 0.009],
            [r, 0.015],
            [r * 0.8, 0.015],
          ],
          12,
        ),
        u,
        base + 0.866,
        t,
        f.rust,
      )
      near.rod(0x948473, [u, base + 0.874, t], [u, base + 0.886, t], r, r, 8)
      near.rod(black, [u, base + 0.886, t], [u, base + 0.887, t], r * 0.65, r * 0.65, 12)
      near.box(0x998978, u, base + 0.891, t, r * 1.39, 0.008, r * 0.32, f.plain).rotation.y = angle + 0.4 * k
    }
  }
  if (pump) near.place(0, base, 0, 0, parts => handPump(parts, x, z))
}

function handPump(near: Parts, x: number, z: number) {
  near.rod(iron, [x + 0.19, 0.89, z], [x + 0.19, 0.997, z], 0.035)
  near.rod(iron, [x + 0.19, 0.997, z], [x, 0.997, z], 0.035)
  near.rod(iron, [x, 0.968, z], [x, 1.48, z], 0.036)
  for (const y of [1.119, 1.365]) {
    near.rod(0x957454, [x, y, z], [x, y + 0.018, z], 0.094, 0.094, 12)
    near.rod(0x494747, [x, y + 0.018, z], [x, y + 0.032, z], 0.088, 0.085, 12)
  }
  near.rod(0xb49966, [x, 1.26, z], [x + 0.148, 1.26, z - 0.052], 0.047, 0.035, 10)
  near.rod(0xa59476, [x + 0.04, 0.86, z - 0.31], [x + 0.04, 1.002, z - 0.31], 0.031)
  near.rod(iron, [x + 0.04, 1.002, z - 0.31], [x + 0.04, 1.054, z - 0.195], 0.027, 0.019)
  near.box(black, x + 0.04, 0.849, z - 0.302, 0.064, 0.156, 0.067)
  near.rod(red, [x, 1.12, z], [x, 1.38, z], 0.085, 0.085, 16, f.paint)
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

function partsRack(near: Yard, x: number, z: number, floor: number) {
  for (const a of sides)
    for (const b of sides)
      near.box(iron, x + a * 0.96, floor + 0.97, z + b * 0.27, 0.06, 1.94, 0.06, f.paint)
  for (let row = 0; row < 4; row++) {
    const y = floor + 0.18 + row * 0.47
    near.box(timber, x, y - 0.03, z, 1.93, 0.06, 0.57, f.beam)
    for (let i = 0; i < 5; i++) {
      const u = x + (i - 2) * 0.366
      if (row === 3 && i > 2) continue
      if (row === 2 && i < 3) {
        // Stacked filter tins.
        near.rod(cream, [u, y, z], [u, y + 0.25, z], 0.12, 0.12, 12, f.paint)
        near.rod(red, [u, y + 0.11, z], [u, y + 0.19, z], 0.123, 0.123, 12, f.paint)
      } else {
        const h = 0.21 + ((row + i) % 3) * 0.05
        near.box(row % 2 ? 0x42616a : 0x985534, u, y + h / 2, z, 0.342, h, 0.48, f.paint)
        near.box(cream, u, y + h * 0.62, z + 0.241, 0.174, 0.067, 0.006)
        near.box(black, u, y + h * 0.62, z + 0.245, 0.103, 0.011, 0.003)
      }
    }
  }
  near.solid(x, z, 1.98, 1.94, 0.6, floor)
}

// Crushed stone is swept out of the wheel paths and piles up along the
// sill, especially at either end of the sliding doors. These small chips
// are part of the existing detail batch and stay below the raised slab.
function threshold(near: Yard, front: number, z: number) {
  const rng = random(437), tones = [0x544b43, 0x847363, 0x68605a, 0x928b81, 0x474949]
  for (const side of sides) {
    for (let j = 0; j < 13; j++) {
      const x = front + .31 + rng() ** 3 * 2.7
      const along = z + side * (hangarBay.doorWidth / 2 + .42 + rng() * 8.3)
      for (let k = 0; k < 6; k++) {
        const r = .012 + .064 * rng() ** 3
        const rock = new T.SphereGeometry(1, 5, 3)
        const p = rock.attributes.position
        for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + p.getY(i) * .39)
        rock.computeVertexNormals()
        const chip = near.shape(tones[Math.floor(rng() * tones.length)], rock,
          x + (rng() - .5) * .5, -.002, along + rng() - .5)
        chip.scale.set(r, r * (.38 + .36 * rng()), r * (.51 + .44 * rng()))
        chip.rotation.y = rng() * Math.PI * 2
      }
    }
  }
}

export function hangar(shell: Yard, near: Yard) {
  const { x, z, width, depth, floor } = hangarBay
  const front = x + width / 2,
    metal = 0xb24f35
  shell.mud(front + 1.2, z, 12, 10)
  threshold(near, front, z)
  const point = (u: number, v: number) => new T.Vector2(front + u, z + v)
  for (const side of sides) {
    const path = new T.CubicBezierCurve(point(-.25, 0), point(8, 0),
      point(16, side * .9), point(22, side * 12))
    shell.tracks(path, 1.07, side === 1 ? .62 : .38)
  }
  // Leaks around the service stop and a trail of drops after pull-out.
  for (const [u, v, size] of [[2.7, -.24, 1.4], [2.5, .1, .7], [3.9, -.15, .42], [5.2, -.08, .19]])
    shell.mud(front + u, z + v, size, size * .81)
  for (const k of sides) shell.mud(x, z + 11.4 * k, 24, 5)
  gable(shell, x, z, width, depth, 6.48, 2.74, metal, 0x7d8582)
  // Low ventilator cowls over the shop, on the slope opposite the skylights.
  for (const k of sides) {
    const u = x + k * 4.155
    const v = z + 5.43
    shell.box(0x535752, u, 8.003, v, 1.17, 0.084, 1.28, f.paint).rotation.x = Math.atan2(2.74, 11.5)
    shell.rod(0x888e89, [u, 7.84, v], [u, 8.41, v], 0.391, 0.35, 16, f.paint)
    shell.rod(black, [u, 8.4, v], [u, 8.69, v], 0.452, 0.455, 16)
    shell.rod(0x94968d, [u, 8.66, v], [u, 8.89, v], 0.625, 0.198, 16, f.paint)
    for (const y of [8.397, 8.485, 8.573]) near.rod(0x959892, [u, y, v], [u, y + 0.052, v], 0.514, 0.464, 16)

    const angle = -Math.atan2(2.74, 11.5)
    near.box(0xd0d7d4, u, 8.43, z - 3.3, 1.94, 0.055, 2.79, f.diffuser).rotation.x = angle
    for (const j of [-1, 0, 1])
      shell.box(iron, u + j * 0.96, 8.43, z - 3.3, 0.068, 0.204, 2.84).rotation.x = angle
    for (const j of [-1, 1])
      shell.box(iron, u, 8.43 + j * 0.319, z - 3.3 + j * 1.34, 2.06, 0.204, 0.083).rotation.x = angle
  }
  shell.box(0x867c70, x, floor - 0.045, z, width, 0.09, depth, f.gravel)
  for (let i = -2; i <= 2; i++) near.box(0x423a32, x, 0.086, z + i * 4.3, 19, 0.003, 0.016)
  for (let i = -1; i <= 1; i++) near.box(0x423a32, x + i * 5.3, 0.086, z, 0.018, 0.003, 23)
  for (const k of sides) {
    for (let j = 0; j < 11; j++)
      near.box(0xb78a3f, x + 8 - j * 1.6, 0.087, z + k * 2.09, 1.19, 0.004, 0.082, f.paint)
    shell.solid(-42, z + k * 8, 1.05, 1.04, 1.05)
  }
  hangarWall(shell, near, x - width / 2, z, -Math.PI / 2, depth, 6.48)
  near.place(x - width / 2, 0, z, Math.PI, p => {
    louver(p, 0, 7.64, 0, 1.72)
    for (const k of sides) louver(p, 0, 4.66, k * 6.42, 1.36)
  })
  shell.solid(x - 9.4, z, 0.2, 6.48, 23)
  // Stepped strips follow both slopes above the open, walkable bay.
  for (let i = 0; i < 5; i++) {
    const d = 23 * (1 - (i + 0.5) / 5)
    shell.solid(x, z, 19, 0.55, d, 6.48 + i * 0.55)
  }
  for (const side of sides) {
    const wall = z + side * 11.4
    hangarWall(shell, near, x, z + side * depth / 2, side < 0 ? Math.PI : 0, width, 6.48)
    shell.solid(x, wall, 19, 6.48, 0.2)
    // Put vertical services midway between clerestory windows.
    rainwater(near, x, z + side * depth / 2, side, width, pendants.pitch * 1.25)
    if (side < 0) near.place(x + pendants.pitch * 0.75, 0, z - depth / 2, Math.PI / 2, p => serviceDrop(p, 6.41))
    for (let i = -3; i <= 3; i++) {
      const u = x + i * pendants.pitch / 2
      windowFrame(shell, near, u, 4.72, wall + side * 0.1, 1.99, 1.28, side)
      near.box(iron, u, 3.16, wall - side * 0.23, 0.16, 6.32, 0.22)
      near.box(iron, u, 7.74, z + side * 5.65, 0.15, 0.24, 11.76).rotation.x = side * 0.235
      if (side === 1) near.box(iron, u, 6.25, z, 0.13, 0.17, 22.8)
      for (let j = 0; j < 5; j++) {
        const v = z + side * j * 2.17
        near.rod(iron, [u, 6.25, v], [u, 8.52 - j * 0.517, v + side * 2.17], 0.058, 0.058, 5)
      }
      if (i % 2 === 0) {
        const v = z + side * pendants.row
        near.rod(iron, [u, 6.25, v], [u, 5.79, v], 0.035)
        near.rod(0x676862, [u, 5.63, v], [u, 5.83, v], 0.381, 0.105, 12)
        near.rod(cream, [u, pendants.height, v], [u, 5.639, v], 0.304, 0.304, 12, f.lamp)
        near.shape(iron, new T.TorusGeometry(0.373, 0.018, 5, 16), u, 5.63, v).rotation.x = Math.PI / 2
      }
    }
    // The doors are partly retracted. Leave the opening clear all the way to the back.
    const panelWidth = (depth - hangarBay.doorWidth) / 2
    const center = z + side * (hangarBay.doorWidth + panelWidth) / 2
    hangarWall(shell, near, front + 0.1, center, Math.PI / 2, panelWidth, 6.32, true)
    shell.solid(front, center, 0.25, 6.32, panelWidth)
    for (let j = 0; j < 5; j++)
      near.box(0x692f24, front + 0.115, 3.16, z + side * (2.36 + j * 2.25), 0.09, 6.3, 0.09)
    for (const y of [0.45, 3.68, 5.28]) near.box(0x843628, front + 0.12, y, center, 0.11, 0.11, panelWidth)
    for (let j = 0; j < 4; j++)
      windowFrame(shell, near, front + 0.12, 4.5, z + side * (3.47 + j * 2.25), 1.58, 0.86)
    shell.box(cream, front + 0.15, 3.18, z + side * (hangarBay.doorWidth / 2 + 0.08), 0.16, 6.36, 0.16)
    near.place(front, 0, z, 0, p => slidingGear(p, side))
    for (let j = 0; j < 4; j++) {
      near.box(timber, x - 8.8, 0.155 + j * 0.67, z + side * 3.5, 1.2, 0.124, 5.4, f.boards)
      for (let k = 0; k < 4; k++) {
        const v = z + side * (1.55 + k * 1.21)
        near.box(j % 2 ? 0x916548 : 0x927754, x - 8.8, 0.414 + j * 0.67, v, 0.85, 0.39, 0.868, f.boards)
        for (const dir of sides)
          near.box(0x514736, x - 8.8, 0.414 + j * 0.67, v + 0.327 * dir, 0.873, 0.412, 0.033)
        near.shape(
          0xffffff,
          new T.PlaneGeometry(0.235, 0.16),
          x - 8.372,
          0.438 + j * 0.67,
          v,
          f.packing,
        ).rotation.y = Math.PI / 2
      }
    }
    for (const k of sides) near.box(iron, x - 8.19, 1.29, z + side * 3.5 + k * 2.64, 0.134, 2.58, 0.12)
    for (let j = 0; j < 4; j++)
      near.shape(
        0x393833,
        turned(
          [
            [0.264, 0.189],
            [0.264, 0.02],
            [0.306, 0],
            [0.485, 0],
            [0.523, 0.03],
            [0.527, 0.188],
            [0.503, 0.214],
            [0.412, 0.226],
            [0.361, 0.224],
            [0.35, 0.215],
            [0.323, 0.218],
            [0.275, 0.204],
            [0.264, 0.189],
          ],
          20,
        ),
        -42,
        0.089 + j * 0.224,
        z + side * 8,
        f.rubber,
      )
    shell.solid(x - 8.8, z + side * 3.5, 1.2, 2.66, 5.4)
  }
  sign(near, f.warning, front + 0.158, 2.38, z + 4.02, 0.93, 0.169)
  // After dark the open door throws its light out across the gravel.
  shell.pool(front + 0.3, 3.2, z, 18, [1, 0, 0])
  shell.box(iron, front, 6.4, z, 0.4, 0.22, 23.46)
  near.box(0x8b8172, front + 0.238, 6.222, z, 0.154, 0.058, 23.49, f.rust)
  near.box(0x9fa19a, front + 0.221, 6.554, z, 0.397, 0.064, 23.56, f.paint).rotation.z = -0.125
  for (const k of sides) near.box(iron, front + 0.241, 6.374, z + k * 11.59, 0.129, 0.295, 0.118)
  shell.solid(front, z, 0.4, 0.24, 23.46, 6.28)
  sign(shell, f.hangar, front + 0.23, 7.33, z, 11.6, 1.15)
  for (const i of [-1, 0, 1]) {
    const v = z + i * 4.34
    near.rod(iron, [front, 8, v], [front + 0.86, 8.28, v], 0.042)
    near.rod(iron, [front + 0.86, 8.13, v], [front + 0.86, 8.33, v], 0.25, 0.08)
    near.rod(cream, [front + 0.86, 8.08, v], [front + 0.86, 8.13, v], 0.154, 0.154, 8, f.lamp)
  }
  for (const [id, dx, dz, turns] of shopStations)
    emitShopMachine(near, id, x + dx, floor, z + dz, turns)

  // Rolling chest along the south shop wall east of the used-oil drums, clear of the Cub tail and racks.
  const cx = -28.35, cz = 196.2
  near.box(0x8b3024, cx, 0.683, cz, 2.55, 1.34, 1.13, f.paint)
  for (let i = 0; i < 6; i++) {
    const h = 0.19 + i * 0.196
    near.box(black, cx, h, cz - 0.58, 2.45, 0.193, 0.05)
    near.box(0xa83621, cx, h, cz - 0.61, 2.42, 0.174, 0.044, f.paint)
    near.box(iron, cx, h + 0.027, cz - 0.658, 2.36, 0.042, 0.06)
    near.box(0xb3b2ab, cx, h + 0.042, cz - 0.69, 2.36, 0.021, 0.013, f.chrome)
    near.box(cream, cx - 0.9, h - 0.043, cz - 0.635, 0.24, 0.044, 0.01)
  }
  near.box(black, cx, 1.371, cz, 2.61, 0.057, 1.15)
  // A pair of loose chocks and recessed lashing eyes beside the bay stripe.
  for (const k of sides) {
    const v = z + k * 1.85
    near.rod(iron, [-28.8, 0.087, v], [-28.8, 0.097, v], 0.109, 0.1, 12)
    near.shape(0xa09988, new T.TorusGeometry(0.064, 0.011, 5, 14), -28.8, 0.105, v).rotation.x = 1.23
    const wedge = near.shape(
      0xe3a43b,
      new T.CylinderGeometry(0.114, 0.114, 0.338, 3, 1, false, Math.PI / 2),
      -28.8,
      0.147,
      v - k * 0.26,
      f.paint,
    )
    wedge.rotation.z = Math.PI / 2
    for (const t of sides)
      near.shape(
        black,
        new T.CylinderGeometry(0.116, 0.116, 0.03, 3, 1, false, Math.PI / 2),
        -28.8 + t * 0.102,
        0.147,
        v - k * 0.26,
      ).rotation.z = Math.PI / 2
  }
  shell.solid(cx, cz - 0.05, 2.61, 1.32, 1.31, floor)
  // Keep the avgas and pallet loads in the rear corners, off the bay stripes.
  drums(shell, near, -44.52, z + 6.98, 5)
  fuelLoad(near, -44.42, z - 9.96, true, floor)
  fuelLoad(near, -44.42, z - 8.36, false, floor)
  fuelLoad(near, -42, z + 9.7, true, floor)
  partsRack(near, -30.6, z - 10.36, floor)
  // Used oil, with rolled ribs and scuffed yellow bands instead of fuel stencils.
  for (const u of [-31.1, -30.38]) {
    near.shape(iron, barrel(u, 16), u, floor, z + 10.36, f.paint)
    near.shape(iron, lid(), u, floor, z + 10.36, f.lid)
    near.rod(0xd1a14c, [u, floor + 0.38, z + 10.36], [u, floor + 0.49, z + 10.36], 0.299, 0.299, 16, f.paint)
    shell.solid(u, z + 10.36, 0.62, 0.9, 0.62, floor)
  }
  for (const side of sides) {
    // Services are clipped to the back wall above the racks.
    for (let j = 0; j < 3; j++)
      near.rod(iron, [-45.14, 3 + j * 0.095, z], [-45.14, 3 + j * 0.095, z + side * 10.4], 0.031)
    near.box(0x69695f, -45.13, 1.96, z + side * 7.4, 0.345, 1.08, 0.81, f.paint)
    near.rod(iron, [-45.08, 2.36, z + side * 7.4], [-45.08, 3.23, z + side * 7.4], 0.054)
    for (let j = 0; j < 4; j++)
      near.box(iron, -45.13, 3.15, z + side * (1 + 2.68 * j), 0.126, 0.53, 0.046)
  }
}

/** A yard lamp on a pole, reaching out along +X. */
export function lampPost(shell: Yard, near: Yard, x: number, y: number, z: number) {
  shell.rod(timber, [x, y - 0.5, z], [x, y + 5.4, z], 0.11, 0.085, 8, f.bark)
  near.rod(iron, [x, y + 5.1, z], [x + 0.8, y + 5.3, z], 0.025, 0.025, 6)
  near.shape(0x59625f, turned([[0.17, 0], [0.15, 0.05], [0.05, 0.13], [0.03, 0.2]], 12), x + 0.8, y + 5.12, z, f.paint)
  shell.shape(0xffe2b0, new T.SphereGeometry(0.075, 8, 6), x + 0.8, y + 5.1, z, f.lamp)
  for (const yard of [shell, near]) yard.lamp(x + 0.8, y + 5, z, 9)
  shell.solid(x, z, 0.22, 5.4, 0.22, y, false)
}

/** Boards, corner trim and a tin roof over the bare walls of the air service office. */
export function officeWalls(shell: Yard, near: Yard) {
  // Its back wall is at -3.2 from its front, which stands at the place's own origin.
  const x = -24.5, z = 0.332 * shell.s.length, back = x - 3.2, half = 2.2, wall = 0x93835f, trim = 0xd8cfb8
  const side = (span: number, p: Parts) => {
    const n = Math.round(span / 1.2)
    for (let i = 0; i < n; i++) p.shape(new T.Color(wall).multiplyScalar(0.96 + 0.05 * Math.sin(i * 5 + span)).getHex(), new T.BoxGeometry(span / n, 2.62, 0.04), (i + 0.5) * span / n - span / 2, 1.42, 0.02, f.battenOld)
    p.box(0x5a4a36, 0, 0.2, 0.05, span + 0.08, 0.2, 0.035, f.beam)
    for (const k of sides) p.box(trim, k * (span / 2 - 0.05), 1.42, 0.046, 0.13, 2.62, 0.03, f.frame)
  }
  shell.place(back, 0, z, -Math.PI / 2, p => side(2 * half, p))
  for (const k of sides) shell.place(x - 1.6, 0, z + k * half, k > 0 ? 0 : Math.PI, p => side(3.2, p))
  // The slab beneath falls a tenth toward the porch. Sheets lie over it with a hand's width of eave.
  const tin = new T.BoxGeometry(5.62, 0.035, 5.12), { uv } = tin.attributes
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i))
  shell.shape(0xa9afad, tin, x - 0.75, 2.835, z, f.roof).rotation.z = -0.1
  for (const k of sides) shell.box(trim, x - 0.75, 2.75, z + k * 2.52, 5.6, 0.16, 0.035, f.paint).rotation.z = -0.1
  shell.box(trim, x - 3.55, 3.03, z, 0.035, 0.16, 5.06, f.paint)
  shell.rod(iron, [x - 2.4, 2.9, z + 1.2], [x - 2.4, 3.85, z + 1.2], 0.075, 0.075, 12, f.rust)
  near.rod(iron, [x - 2.4, 3.85, z + 1.2], [x - 2.4, 3.96, z + 1.2], 0.15, 0.03, 12, f.rust)
  near.rod(0x8b9190, [x - 2.4, 2.98, z + 1.2], [x - 2.4, 3.1, z + 1.2], 0.17, 0.09, 12, f.paint)
  near.place(x - 2.7, 0, z + half + 0.05, -Math.PI / 2, p => serviceDrop(p, 2.55))
  near.place(back - 0.07, 0, z - 1.1, Math.PI, p => louver(p, 0, 2.2, 0, 0.55))
  woodpile(near, back - 0.55, z + 0.9)
  shell.mud(x - 1.4, z, 9, 9)
}

export function fuelShed(shell: Yard, near: Yard, x: number, z: number) {
  shell.mud(x + 2, z, 10, 9)
  plankWalls(shell, x, z, 3.8, 5.3, 0, 2.7, 0x9d876d)
  shell.box(iron, x + 0.45, 2.84, z, 5.53, 0.14, 5.84, f.roof).rotation.z = -0.074
  shell.solid(x, z, 3.8, 2.82, 5.3)
  for (const k of sides) {
    near.box(timber, x + 3.05, 1.33, z + k * 2.55, 0.105, 2.66, 0.105, f.beam)
    near.rod(timber, [x + 3.05, 2.07, z + k * 2.55], [x + 2.4, 2.64, z + k * 2.55], 0.065, 0.065, 5, f.bark)
    near.box(iron, x + 3.05, 0.147, z + k * 2.55, 0.12, 0.294, 0.12, f.rust)
    shell.solid(x + 3.05, z + k * 2.55, 0.105, 2.66, 0.105)
  }
  door(shell, near, x + 1.9, z - 1.59, 0.03, red)
  sign(shell, f.fuel, x + 3.27, 2.46, z, 4.63, 0.5)
  sign(near, f.warning, x + 2.02, 1.57, z + 1, 1.68, 0.3)
  drums(shell, near, x + 2.68, z - 0.35, 4, true)
  fuelLoad(near, x + 1.5, z + 3.56)
  fuelLoad(near, x - 0.12, z + 3.6, true)
}

// A low wood crib or a taller four-drum cache, boarded against the
// prevailing wind. The packed rack and its shelter share one collision box.
export function leanTo(shell: Yard, near: Yard, x: number, z: number, load: 'wood' | 'fuel') {
  const fuel = load === 'fuel'
  const w = fuel ? 1.64 : 1.27, d = fuel ? 3.69 : 2.34
  const feet = sides.flatMap(i => sides.map(j => {
    const u = x + i * (w / 2 - 0.09), v = z + j * (d / 2 - 0.09)
    return { u, v, grade: ground(shell, u, v), i }
  }))
  const base = Math.min(...feet.map(p => p.grade)) - 0.08
  const floor = Math.max(...feet.map(p => p.grade)) + 0.18
  const roof = floor + (fuel ? 2.24 : 1.36)
  const pitch = 0.17
  for (const { u, v, grade, i } of feet) {
    const top = roof + (u - x) * pitch - 0.04, foot = grade - 0.08
    shell.box(timber, u, (foot + top) / 2, v, 0.14, top - foot, 0.14, f.beam)
    near.rod(iron, [u, top - 0.14, v], [u + i * 0.081, top - 0.14, v], 0.023)
  }
  shell.box(0x67503c, x, floor - 0.08, z, w, 0.16, d, f.boards)
  shell.box(0x82715d, x - w / 2 + 0.036, (floor + roof - 0.24) / 2, z, 0.072, roof - floor - 0.24, d, f.ply)
  shell.box(fuel ? 0x758282 : 0x875338, x, roof, z, w + 0.46, 0.094, d + 0.42, f.roof).rotation.z = Math.atan(pitch)
  for (const k of sides) {
    const edge = x + k * (w / 2 - 0.09)
    near.box(0x725339, edge, roof + (edge - x) * pitch - 0.12, z, 0.12, 0.16, d + 0.18)
    const v = z + k * (d / 2 - 0.09)
    near.rod(timber, [edge, roof - 0.69, v], [edge, roof - 0.13, v - k * 0.48], 0.051, 0.051, 5, f.bark)
  }
  if (fuel) {
    drumRow(shell, near, x, z - 0.98, 4, floor, true)
    sign(near, f.warning, x + w / 2 - 0.012, roof - 0.06, z, 1.72, 0.27)
  } else {
    near.place(0, floor, 0, 0, parts => splitLogs(parts, x, z))
  }
  shell.solid(x, z, w + 0.46, roof + (w / 2 + 0.23) * pitch + 0.05 - base, d + 0.42, base)
}
