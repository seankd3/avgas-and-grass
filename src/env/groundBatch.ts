import * as T from 'three'
import {
  altitude,
  apron,
  bank,
  barren,
  clamp,
  noise,
  random,
  smooth,
  stripDistance,
  stripsBy,
} from '../land'
import { trailGap } from '../wildlife/trails'
import { clearFootprint } from './alpine/footprint'
import { driftwood, type Timber } from './driftwood'
import { nearSupply } from '../places/settlements'
import { dressShore, lakeMargin } from './water/lakeMargin'
import { ecology, inland, runoff } from '../worldsim'
import { soilless } from './ecology'
import { dryPlant } from './flora/clearance'
import { canopy } from './canopy'
import { bedStone, scatterStone, talus } from './alpine/talus'
import { brokenStone } from './alpine/fracture'
import { shade } from './alpine/stone'

// Height of the finest (32 m, 2 m pitch) terrain mesh triangle at (x, z),
// matching patch.ts. `node` samples the 2 m lattice.
function terrainMeshY(x: number, z: number, node = altitude) {
  const x0 = Math.floor(x / 2) * 2, z0 = Math.floor(z / 2) * 2
  const u = (x - x0) / 2, v = (z - z0) / 2
  const h00 = node(x0, z0), h11 = node(x0 + 2, z0 + 2)
  return u <= v
    ? h00 + (node(x0, z0 + 2) - h00) * v + (h11 - node(x0, z0 + 2)) * u
    : h00 + (node(x0 + 2, z0) - h00) * u + (h11 - node(x0 + 2, z0)) * v
}

// One ground-matched micro-terrain piece. `rim` is the visible foot that
// meets the terrain line, `skirt` the buried ring beneath it.
export type MicroPiece = {
  kind: 'cobble' | 'shingle' | 'hummock' | 'root'
  x: number
  y: number
  z: number
  vertices: [number, number]
  triangles: [number, number]
  rim: number[]
  skirt: number[]
}

type Tint = readonly [number, number, number]
const mix = (a: Tint, b: Tint, t: number): Tint =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
// Muted linear earth albedos calibrated for the unlit understory batch so
// mounds blend with shaded tundra and forest floor rather than glowing.
const moss: Tint = [0.044, 0.066, 0.024], sedge: Tint = [0.098, 0.072, 0.032],
  lichen: Tint = [0.108, 0.112, 0.084], feather: Tint = [0.038, 0.056, 0.024],
  peat: Tint = [0.022, 0.020, 0.016], humus: Tint = [0.046, 0.035, 0.023]
const sides = 7

// The survey marks where rivers dropped gravel and carried on. 0 for none.
function riverBar(x: number, z: number) {
  const bare = ecology(x, z)?.scree ?? 0
  return bare > 0.35 && runoff(x, z)!.area > 300 ? smooth(0.35, 0.9, bare) : 0
}
// How far the crowns close overhead, from the survey where there is one.
const crowns = (x: number, z: number) => ecology(x, z)?.canopy ?? canopy(x, z)
const along = (x: number, z: number) => runoff(x, z)?.angle ?? 0

export function groundBatch(left: number, top: number, size: number, pieces?: MicroPiece[]) {
  const rng = random(Math.imul(left, 49653) ^ Math.imul(top, 97441) ^ 941)
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const color = new T.Color()
  const pads = stripsBy(left, top).filter(
    (s) =>
      !s.staked &&
      Math.abs(s.x - left - size / 2) < size / 2 + 430 &&
      Math.abs(s.z - top - size / 2) < size / 2 + 430,
  )
  function vertex(
    x: number,
    y: number,
    z: number,
    value: number,
    u = 0,
    v = 0,
    nx = 0,
    ny = 1,
    nz = 0,
  ) {
    positions.push(x, y, z)
    normals.push(nx, ny, nz)
    colors.push(color.r * value, color.g * value, color.b * value)
    uv.push(u, v)
    return positions.length / 3 - 1
  }
  const nodes = new Map<number, number>()
  const node = (x: number, z: number) => {
    const key = x * 100000 + z
    let y = nodes.get(key)
    if (y === undefined) nodes.set(key, (y = altitude(x, z)))
    return y
  }
  const meshY = (x: number, z: number) => terrainMeshY(x, z, node)
  // Charge the original per-limb allowance during placement. Emit the
  // detailed shapes after scattering so they cannot starve later props.
  const wood: { shape: Timber; branch: boolean }[] = []
  const vertexCount = () => positions.length / 3 + wood.length * 10
  const indexCount = () => indices.length + wood.length * 48
  // Admit complete pieces only. Reserve space for later brush cards while
  // staying in the existing 16-bit plot batch, even on a crowded fan.
  const fits = (vertices: number, triangles: number) =>
    vertexCount() + vertices <= 54000 && indexCount() + triangles * 3 <= 72000
  const sink = { color, vertex, indices, fits }
  const stones = random(Math.imul(left, 2971) ^ Math.imul(top, 6113) ^ 389)
  function brush(
    x: number,
    y: number,
    z: number,
    h: number,
    tile: number,
    draw = rng,
    midRange = false,
  ) {
    const angle = draw() * Math.PI
    const radius = h * (0.48 + draw() * 0.53)
    // Keep the plot seed stable, even when a spray would overhang water.
    const shape = draw(), turn = draw()
    if (!dryPlant(x, z) || nearSupply(x, z)) return
    if (vertexCount() + 8 >= 65536 || indexCount() + 12 > 96000) return
    const u = tile / 4, i = positions.length / 3
    // Mid-range forest-floor grass tussocks encode their 14..120 m fade window
    // via a unit tilted normal (ny = 0.8 < 0.9), keeping full-range brush intact.
    const ny = midRange ? 0.8 : 1, nz = midRange ? 0.6 : 0
    function card(a: number, rise: number, spread: number, lean: number) {
      // A narrow base opens into an inclined fan. The opposite face
      // grows away from the same root at a different height and azimuth.
      const dx = Math.cos(a) * radius, dz = Math.sin(a) * radius
      const width = tile === 1 ? .74 : .49
      const tipX = x - dz * lean, tipZ = z + dx * lean
      const j = positions.length / 3
      // The tips keep their height in the spare X of the normal, for understory.ts to press them down by.
      vertex(x - dx * width, y, z - dz * width, .39, u + .012, .014, 0, ny, nz)
      vertex(x + dx * width, y, z + dz * width, .45, u + .238, .014, 0, ny, nz)
      vertex(tipX + dx * spread, y + h * rise, tipZ + dz * spread, 1.44, u + .238, .489, h * rise, ny, nz)
      vertex(tipX - dx * spread, y + h * rise, tipZ - dz * spread, 1.7, u + .012, .489, h * rise, ny, nz)
      indices.push(j, j + 1, j + 2, j, j + 2, j + 3)
    }
    card(angle, 1, .85, .4 + .24 * shape)
    card(angle + 1.96 + .72 * turn, .71 + .23 * shape, .74, .65 + .18 * turn)
    // Check the final footprint at GPU precision. Roll back both fans
    // together if a single corner enters a channel or supply shelter.
    for (let j = i * 3; j < positions.length; j += 3) {
      const px = Math.fround(positions[j]), pz = Math.fround(positions[j + 2])
      if (!dryPlant(px, pz) || nearSupply(px, pz)) {
        positions.length = normals.length = colors.length = i * 3
        uv.length = i * 2
        indices.length -= 12
        return
      }
    }
  }
  // Driftwood lodged along the wash line and occasional leaning sweepers.
  function limb(
    x: number, y: number, z: number, a: number, len: number, r: number, rise: number, branch = false,
  ) {
    if (!fits(10, 16)) return
    const shape = driftwood(meshY, color, x, y, z, a, len, r, rise, branch)
    if (shape) wood.push({ shape, branch })
    return shape
  }
  // Rock fall below cliffs and on bare shoulders, also above the brush line.
  const dryRockSite = (u: number, v: number) =>
    bank(u, v) > 25 && !pads.some((s) => stripDistance(s, u, v) < 45)
  const fall = talus(left, top, size, sink, dryRockSite)
  const advance = (n: number) => {
    for (let i = 0; i < n; i++) rng()
  }
  const margin = lakeMargin(left, top, size)
  // Each dressShore call emits the trunk before its optional root fan.
  let shoreTrunk: Timber | undefined | false
  const shoreSink = {
    ...sink, brush,
    limb(...args: Parameters<typeof limb>) {
      if (shoreTrunk === undefined) shoreTrunk = limb(...args) ?? false
      else if (shoreTrunk) {
        const [, , , a, len, r, rise] = args
        if (!limb(...shoreTrunk.joint(0), a, len, r, rise, true)) shoreTrunk = false
      }
    },
  }
  const deposits = random(Math.imul(left, 1171) ^ Math.imul(top, 8713) ^ 229)
  const candidates = Math.ceil((size * size) / 18)
  for (let k = 0; k < candidates; k++) {
    const x = left + rng() * size,
      z = top + rng() * size
    const d = bank(x, z)
    if (d < 0 || apron(x, z) < 4 || pads.some((s) => stripDistance(s, x, z) < 8)) continue
    const y = altitude(x, z)
    const high = y > 575 && soilless(y, ecology(x, z)?.scree, 575)
    if (y < 0.08 || (high && !fall)) continue
    const shore = margin?.(x, z, d)
    if (!shore) {
      scatter(x, y, z, d, high)
      gravelBar(x, y, z)
    } else {
      // Replay the original candidate so variable-size stones, talus and
      // brush keep their exact draw sequences at all subsequent sites.
      const start = positions.length, first = indices.length, limbs = wood.length
      scatter(x, y, z, d, high)
      positions.length = normals.length = colors.length = start
      uv.length = start / 3 * 2
      indices.length = first
      wood.length = limbs
      shoreTrunk = undefined
      if (!pads.some(s => stripDistance(s, x, z) < 12)) dressShore(shoreSink, x, y, z, shore)
    }
  }
  // Physicalized 3D foreground props (mossy granite erratic clusters and fallen
  // spruce deadfall) on a dedicated RNG stream so brush placement stays exact.
  const propRng = random(Math.imul(left, 19423) ^ Math.imul(top, 53173) ^ 719)
  const erratics: { x: number; z: number; r: number }[] = []
  const propSafe = (u: number, v: number) =>
    bank(u, v) > 2.2 &&
    !inland(u, v) &&
    apron(u, v) > 7 &&
    !barren(u, v) &&
    !pads.some((s) => stripDistance(s, u, v) < 18)
  // Old forest is strewn with timber, so try more often where the trees close.
  const littered = [.25, .75].some(u => [.25, .75].some(v => crowns(left + u * size, top + v * size) > .4))
  for (let k = 0; k < (littered ? 84 : 28) && vertexCount() < 54000; k++) {
    const x = left + propRng() * size
    const z = top + propRng() * size
    if (!propSafe(x, z)) continue
    const y = altitude(x, z)
    if (y < 1.6 || y > 430) continue
    if (propRng() < 0.58 && k < 28) {
      const r = 0.62 + propRng() * 0.78
      if (!brokenStone(sink, propRng, x, z, r)) continue
      erratics.push({ x, z, r })
      const sat = 1 + Math.floor(propRng() * 2)
      for (let j = 0; j < sat; j++) {
        const a = propRng() * Math.PI * 2
        const dist = r + 0.35 + propRng() * 0.85
        const u = x + Math.cos(a) * dist
        const v = z + Math.sin(a) * dist
        const cr = 0.16 + propRng() * 0.28
        if (propSafe(u, v)) scatterStone(sink, propRng, u, v, cr, 'cobble')
      }
    } else if (y < 360 && bank(x, z) > 6 && crowns(x, z) > 0.12) {
      const a = propRng() * Math.PI * 2
      const len = 3.2 + propRng() * 3.4
      const dx = Math.cos(a) * len
      const dz = Math.sin(a) * len
      const mx = x + dx * 0.5
      const mz = z + dz * 0.5
      const ex = x + dx
      const ez = z + dz
      if (!propSafe(mx, mz) || !propSafe(ex, ez)) continue
      const ey = altitude(ex, ez)
      const my = altitude(mx, mz)
      if (Math.abs(ey - y) > 0.85 || Math.abs(my - 0.5 * (y + ey)) > 0.35) continue
      color.setHex(propRng() < 0.5 ? 0x5c4b37 : 0x4c4a34)
      const trunk = limb(x, y + 0.12, z, a, len, 0.13 + len * 0.012, ey - y)
      if (!trunk) continue
      for (let j = 0; j < 2; j++) {
        const t = 0.28 + j * 0.38 + propRng() * 0.12
        const sa = a + (j ? -1 : 1) * (0.45 + propRng() * 0.65)
        const slen = 0.45 + propRng() * 0.65
        // Keep the draw on the original straight footprint. Recheck the
        // shifted tip separately once the branch follows the curved bole.
        const ux = Math.cos(sa) * slen, uz = Math.sin(sa) * slen
        if (!propSafe(x + dx * t + ux, z + dz * t + uz)) continue
        const rise = 0.12 + propRng() * 0.36
        const [sx, sy, sz] = trunk.joint(t)
        if (propSafe(sx + ux, sz + uz)) limb(sx, sy, sz, sa, slen, 0.05, rise, true)
      }
    }
  }
  // A wide willow fan can cross a boulder even with its root clear.
  // Test the lower stems against the rock core. Drop just that fan's
  // triangles, keeping the other spray and all placement draws intact.
  if (erratics.length) {
    let write = 0
    for (let read = 0; read < indices.length;) {
      const i = indices[read]
      if (uv[i * 2] < .5) {
        for (let k = 0; k < 3; k++) indices[write++] = indices[read++]
        continue
      }
      const p = i * 3
      const ax = positions[p] + .25 * (positions[p + 9] - positions[p])
      const az = positions[p + 2] + .25 * (positions[p + 11] - positions[p + 2])
      const dx = positions[p + 3] + .25 * (positions[p + 6] - positions[p + 3]) - ax
      const dz = positions[p + 5] + .25 * (positions[p + 8] - positions[p + 5]) - az
      const blocked = erratics.some(({ x, z, r }) => {
        const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), .14, .86)
        return (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2 < (.8 * r) ** 2
      })
      if (blocked) read += 6
      else for (let k = 0; k < 6; k++) indices[write++] = indices[read++]
    }
    indices.length = write
  }
  // Ground-matched micro-terrain on two more streams, appended after the
  // brush so it neither shifts a plant nor starves the brush cards.
  const seat = (x: number, z: number) => Math.min(meshY(x, z), altitude(x, z))
  const open = (x: number, z: number, margin: number) =>
    !pads.some((s) => stripDistance(s, x, z) < margin)
  function record(kind: MicroPiece['kind'], x: number, y: number, z: number,
    v0: number, i0: number, rim: number[], skirt: number[]) {
    pieces?.push({ kind, x, y, z, vertices: [v0, positions.length / 3],
      triangles: [i0 / 3, indices.length / 3], rim, skirt })
  }
  // Half-buried cobble clusters and imbricated shingle pockets on dry banks
  // and gravel bars. Each stone sinks a little into the 2 m mesh.
  const beds = random(Math.imul(left, 30553) ^ Math.imul(top, 81239) ^ 1777)
  function bed(kind: 'cobble' | 'shingle', x: number, z: number, r: number, flow: number) {
    if (!open(x, z, 18)) return
    const depth = r * (0.08 + 0.12 * beds())
    const ground = (u: number, v: number) => seat(u, v) - depth
    const v0 = positions.length / 3, i0 = indices.length
    const n = bedStone(sink, beds, x, z, r, kind === 'cobble' ? 'cobble' : 'slab', flow, ground)
    if (!n || !pieces) return
    // block() closes every stone with one buried quad per side.
    const skirt: number[] = []
    for (let q = positions.length / 3 - 4 * n; q < positions.length / 3; q += 4) skirt.push(q, q + 1)
    record(kind, x, ground(x, z), z, v0, i0, [], skirt)
  }
  for (let k = 0; k < 40; k++) {
    const x = left + beds() * size, z = top + beds() * size
    const roll = beds(), pick = beds(), count = beds(), r = beds()
    const d = bank(x, z), bar = riverBar(x, z)
    if (!bar && (d < 2.5 || d > 22 || altitude(x, z) > 12)) continue
    const chance = bar ? 0.35 + 0.5 * bar : 0.4 * smooth(0.42, 0.72, noise(x / 9 + 3, z / 11 - 5))
    if (roll > chance) continue
    const flow = bar ? along(x, z) : Math.atan2(bank(x + 1, z) - d, d - bank(x, z + 1))
    const ca = Math.cos(flow), sa = Math.sin(flow)
    if (pick < (bar ? 0.45 : 0.3)) {
      // Flow sorts the long axes, but deposits spread in uneven pockets.
      const s = 0.16 + 0.14 * r
      for (let j = 0, n = 4 + Math.floor(count * 4); j < n; j++) {
        const along = (j + .6 * noise(x + j, z)) * s * .93, across = (beds() - 0.5) * s * 3.8
        bed('shingle', x + along * ca - across * sa, z + along * sa + across * ca,
          s * (0.54 + 0.67 * beds()), flow + .72 * (noise(x, z + j) - .5))
      }
    } else {
      const s = 0.14 + 0.2 * r
      bed('cobble', x, z, s, flow)
      for (let j = 0, n = 3 + Math.floor(count * 4); j < n; j++) {
        const a = beds() * Math.PI * 2, dist = s + 0.12 + beds() * 0.6
        bed('cobble', x + Math.cos(a) * dist, z + Math.sin(a) * dist, s * (0.35 + 0.5 * beds()), flow)
      }
    }
  }
  // A closed, outward-wound mound: irregular organic crown, flank, a rim
  // seated on the 2 m mesh along each edge, and a dark peat skirt beneath it.
  function mound(kind: 'hummock' | 'root', cx: number, cz: number, angle: number,
    rx: number, rz: number, h: number, tints: readonly Tint[], value: number, draw: () => number) {
    const turn = Array.from({ length: sides }, () => draw()), swell = turn.map(() => draw())
    const lean = draw()
    if (!fits(1 + 4 * sides, 7 * sides) || !open(cx, cz, 18) || !clearFootprint(cx, cz, rx * 1.08 + 0.02)) return
    const lump = swell.map((s, k) => (s * 3.7 + turn[k] * 2.3) % 1)
    const ca = Math.cos(angle), sa = Math.sin(angle)
    const ring = (f: number) => turn.map((j, k) => {
      const t = (k + 0.3 * (j - 0.5)) * 2 * Math.PI / sides, s = f * (0.82 + 0.24 * swell[k])
      const u = Math.cos(t) * rx * s, v = Math.sin(t) * rz * s
      return [Math.fround(cx + u * ca - v * sa), Math.fround(cz + u * sa + v * ca)]
    })
    const o = 0.16 * rx * (lean - 0.5)
    const apex = [Math.fround(cx + o * ca), Math.fround(cz + o * sa)]
    const rings = [ring(0.45), ring(0.78), ring(1), ring(0.86)]
    for (const [x, z] of [apex, ...rings.flat()]) if (!dryPlant(x, z) || nearSupply(x, z)) return
    // Lower the rim only where a chord bridges a dip in the 2 m mesh.
    // Because terrainMeshY is piecewise linear on 2 m cells and their x - z = 2d
    // diagonals, checking those exact crossings finds the true maximum height above terrain.
    const rim = rings[2], foot = rim.map(([x, z]) => meshY(x, z) - 0.015)
    for (let k = 0; k < sides; k++) {
      const j = (k + 1) % sides
      const [ax, az] = rim[k], [bx, bz] = rim[j]
      const dx = bx - ax, dz = bz - az
      let worst = -Infinity
      const probe = (t: number) => {
        if (t <= 0 || t >= 1) return
        const y = meshY(ax + dx * t, az + dz * t)
        worst = Math.max(worst, foot[k] + (foot[j] - foot[k]) * t - y)
      }
      const crossings = (a: number, d: number) => {
        if (!d) return
        const lo = Math.floor(Math.min(a, a + d) / 2) + 1
        const hi = Math.ceil(Math.max(a, a + d) / 2) - 1
        for (let m = lo; m <= hi; m++) probe((2 * m - a) / d)
      }
      crossings(ax, dx)
      crossings(az, dz)
      crossings(ax - az, dx - dz)
      if (worst > -0.005) {
        foot[k] -= worst + 0.005
        foot[j] -= worst + 0.005
      }
    }
    // Mounds heave on benches. Leave the steeper pitches of a field bare.
    if (Math.max(...foot) - Math.min(...foot) > 0.68 * rx) return
    const heights = [
      rings[0].map(([x, z], k) => meshY(x, z) + (0.72 + 0.2 * lump[k]) * h),
      rings[1].map(([x, z], k) => meshY(x, z) + (0.34 + 0.22 * lump[(k + 2) % sides]) * h),
      foot,
      rings[3].map(([x, z], k) => Math.min(seat(x, z), foot[k] + 0.015) - 0.05),
    ]
    // Radial normals for the crown, flank and rim. The skirt stays dark.
    const slopes = [[0.38, 0.92], [0.72, 0.69], [0.86, 0.5], [0.95, 0.31]]
    const v0 = positions.length / 3, i0 = indices.length
    color.setRGB(...tints[0])
    const top = vertex(apex[0], meshY(apex[0], apex[1]) + h, apex[1], value * shade(0, 1, 0), 0, 0, 0, 1, 0)
    rings.forEach((points, ring) => {
      color.setRGB(...tints[ring])
      const [out, up] = slopes[ring]
      points.forEach(([x, z], k) => {
        const m = Math.hypot(x - cx, z - cz) || 1
        const nx = (out * (x - cx)) / m, nz = (out * (z - cz)) / m
        const lit = ring === 3 ? 0.35 : shade(nx, up, nz) * (0.86 + 0.24 * lump[k])
        vertex(x, heights[ring][k], z, value * lit, 0, 0, nx, up, nz)
      })
    })
    for (let k = 0; k < sides; k++) {
      const j = (k + 1) % sides
      indices.push(top, v0 + 1 + j, v0 + 1 + k)
    }
    // Rings run crown, flank, rim, then the skirt under the rim.
    for (const [upper, lower] of [[0, 1], [1, 2], [2, 3]]) {
      const U = v0 + 1 + upper * sides, L = v0 + 1 + lower * sides
      for (let k = 0; k < sides; k++) {
        const j = (k + 1) % sides
        indices.push(L + j, L + k, U + k, L + j, U + k, U + j)
      }
    }
    if (pieces) {
      const span = (ring: number) => Array.from({ length: sides }, (_, k) => v0 + 1 + ring * sides + k)
      record(kind, cx, meshY(cx, cz), cz, v0, i0, span(2), span(3))
    }
  }
  // Frost-heave hummock fields in open tundra and along muskeg margins, and
  // moss-covered root flares on forest benches, below the barren rock line.
  const heave = random(Math.imul(left, 62989) ^ Math.imul(top, 24697) ^ 2381)
  for (let k = 0; k < 44; k++) {
    const x = left + heave() * size, z = top + heave() * size, roll = heave()
    const y = altitude(x, z)
    if (y < 2 || soilless(y, ecology(x, z)?.scree, 540) || bank(x, z) < 9 || apron(x, z) < 9 || !open(x, z, 20) || barren(x, z)) continue
    const gx = (altitude(x + 1.5, z) - altitude(x - 1.5, z)) / 3
    const gz = (altitude(x, z + 1.5) - altitude(x, z - 1.5)) / 3
    const grade = Math.hypot(gx, gz)
    if (grade > 0.34) continue
    const eco = ecology(x, z)
    const woods = eco ? eco.canopy : canopy(x, z), wet = eco ? eco.wetness : 0
    // Saturated flats belong to the muskeg pools, not their margins.
    if (wet > 0.75 && grade < 0.08) continue
    const forest = woods > 0.35
    const tundra = eco
      ? clamp(eco.tussock + 0.6 * eco.permafrost + 0.4 * eco.heath + 0.3 * wet)
      : smooth(0.3, 0.75, noise(x / 31 + 9, z / 27 - 4))
    const chance = forest ? (grade < 0.22 ? 0.06 + 0.12 * woods : 0) : tundra * (1 - woods)
    if (roll > chance) continue
    const invN = 1 / Math.hypot(gx, 1, gz)
    const aspect = clamp(shade(-gx * invN, invN, -gz * invN) / shade(0, 1, 0), 0.58, 1.05)
    const base = heave() * Math.PI * 2, value = (0.74 + 0.22 * heave()) * aspect, bloom = heave()
    if (forest) {
      // A rotted stump hump with radial root flares under the feather moss.
      const crown = mix(mix(feather, moss, 0.55), lichen, 0.12 * bloom)
      const tints = [crown, feather, mix(humus, feather, 0.3), mix(peat, humus, 0.25)]
      const hump = 0.28 + 0.14 * heave()
      mound('root', x, z, base, hump, hump * 0.85, 0.14 + 0.07 * heave(), tints, value, heave)
      for (let j = 0, n = 3 + Math.floor(heave() * 3); j < n; j++) {
        const a = base + (j + 0.4 * (heave() - 0.5)) * 2 * Math.PI / n, dist = 0.55 + 0.3 * heave()
        const rx = 0.38 + 0.18 * heave(), rz = rx * (0.4 + 0.14 * heave()), h = 0.085 + 0.05 * heave()
        mound('root', x + Math.cos(a) * dist, z + Math.sin(a) * dist, a, rx, rz, h, tints, value, heave)
      }
    } else {
      // Low frost-heave earth pillows: muted moss, sedge and wet peat seams.
      const tints = [mix(mix(moss, sedge, 0.55), lichen, 0.35 * bloom), mix(peat, moss, 0.55), mix(peat, humus, 0.45), peat]
      for (let j = 0, n = 4 + Math.floor(heave() * 6); j < n; j++) {
        const a = base + j * 2.39996, dist = 0.95 * Math.sqrt(j + 0.35)
        const rx = 0.26 + 0.2 * heave() ** 1.25, rz = rx * (0.76 + 0.22 * heave())
        const h = 0.085 + 0.03 * (rx - 0.26) / 0.2 + 0.025 * heave()
        mound('hummock', x + Math.cos(a) * dist, z + Math.sin(a) * dist, heave() * Math.PI,
          rx, rz, h, tints, value * (0.92 + 0.3 * heave()), heave)
      }
    }
  }
  function gravelBar(x: number, y: number, z: number) {
    const bar = riverBar(x, z)
    if (!bar) return
    const tangent = along(x, z)
    if (deposits() < 0.02) {
      const a = tangent + (deposits() - 0.5) * 0.46
      const len = 3 + deposits() * 5, r = 0.12 + deposits() * 0.12
      const end = altitude(x + Math.cos(a) * len, z + Math.sin(a) * len)
      color.setHex(deposits() < 0.7 ? 0xdbc4a0 : 0xc2b497)
      const trunk = limb(x, y + 0.7 * r, z, a, len, r, end - y - 0.4 * r)
      if (trunk) {
        color.multiplyScalar(0.65)
        limb(...trunk.joint(0), a + 2.4, 0.6 + deposits(), r * 0.54, 0.26, true)
      }
    } else if (deposits() < 0.3 * bar) {
      // A coarse nose tails off along the flow, leaving the sand spit bare.
      const r = 0.21 + 0.52 * bar * deposits()
      for (let k = 0; k < 4; k++) {
        const t = k * (r + 0.3), offset = (deposits() - 0.5) * r
        scatterStone(sink, deposits, x + t * Math.cos(tangent) - offset * Math.sin(tangent),
          z + t * Math.sin(tangent) + offset * Math.cos(tangent), r / (1 + k * 0.67), 'cobble')
      }
    }
  }
  function scatter(x: number, y: number, z: number, d: number, high: boolean) {
    const patch = noise(x / 14 + 2, z / 19)
    if (d < 14 && y < 4) {
      let butt: number | undefined
      if (d < 8 && rng() < 0.17 && !pads.some((s) => stripDistance(s, x, z) < 17)) {
        const a = Math.atan2(bank(x + 1, z) - d, d - bank(x, z + 1)) + (rng() - 0.5) * 1.56
        const len = 3.5 + rng() * 7.8
        const dx = Math.cos(a) * len,
          dz = Math.sin(a) * len
        const radius = 0.108 + len * 0.016
        const lift = altitude(x + dx, z + dz) - y - 0.11 + radius * (0.18 + rng() * 0.18)
        color.setHex(rng() < 0.56 ? 0xbfa88a : 0x80614b)
        const lodged = limb(x, y + 0.11, z, a, len, radius, lift)
        if (lodged) butt = a
        for (let j = 1; j <= 4; j++) {
          const t = (j + 0.65 * rng()) / 6
          const angle = a + (j % 2 ? 1 : -1) * (0.35 + 0.83 * rng())
          const length = len * (0.07 + 0.16 * rng()), rise = rng() * 0.84
          if (lodged) limb(...lodged.joint(t), angle, length, 0.055, rise, true)
        }
      }
      if (patch + rng() > 0.63) {
        const radius = 0.18 + rng() ** 2 * (0.36 + patch * 0.66)
        // Leave the broken end exposed. The same candidate used to
        // anchor both the log and the largest stone at its exact centre.
        const pull = radius + .35
        const cx = butt === undefined ? x : x - pull * Math.cos(butt)
        const cz = butt === undefined ? z : z - pull * Math.sin(butt)
        scatterStone(sink, stones, cx, cz, radius, 'cobble')
        advance(8)
        for (let j = 0; j < 2; j++) {
          const u = x + (rng() - 0.5) * 3,
            v = z + (rng() - 0.5) * 3
          scatterStone(sink, stones, u, v, radius * (0.13 + 0.4 * rng()), 'cobble')
          advance(8)
        }
      }
      if (d < 3 + patch * 7) return
    }
    // Above the brush line only the rock fall remains. It checks for ice
    // itself, at the few sites it keeps.
    const fallen = fall && dryRockSite(x, z)
    if (high) {
      if (fallen) fall(x, y, z)
      return
    }
    if (barren(x, z) || trailGap(x, z) < 0.5) return
    // Keep the brush RNG stream identical to baseline so talus blocks never shift unrelated plants.
    const rocked = !!(fallen && fall(x, y, z))
    const riparian = 1 - smooth(9, 35, d)
    const woods = crowns(x, z)
    const boulderRoll = rng()
    if (boulderRoll < 0.028 && patch > 0.55) {
      const r = 0.4 + rng() * 1.47
      if (!rocked) brokenStone(sink, stones, x, z, r)
      advance(8)
    }
    if (patch + rng() * 0.51 < 0.73 - 0.15 * riparian - 0.12 * woods) return
    const willow = riparian > 0.31 && rng() < 0.68,
      dwarf = !willow && patch > 0.53
    const tile = willow || dwarf ? 2 : rng() < 0.18 ? 3 : 1
    const h = (0.42 + rng() ** 1.45 * 1.63) * (1 + 0.92 * riparian) * (1 - smooth(280, 620, y))
      // Wind and frost shear the bushes of open tundra to knee height.
      * (1 - 0.6 * (ecology(x, z)?.permafrost ?? 0) * (1 - smooth(0.1, 0.4, woods)))
    const value = 0.55 + rng() * 0.81
    // Grass wears the tones of the tussocks below. Any paler, it glows beside them.
    const dye = (kind: number) => color.setHex(kind === 1 ? value > 0.95 ? 0x8f8557 : 0x74804d
      : willow ? 0xbbbca8 : dwarf ? 0xe3c694 : 0xd6cba6).multiplyScalar(value)
    dye(tile)
    if (!rocked) brush(x, y - 0.11, z, h, tile)
    else advance(4)
    const cluster = Math.floor(rng() * 1.83 + patch * 3.5 * riparian)
    for (let j = 0; j < cluster; j++) {
      const u = x + rng() * 5.2 - 2.6,
        v = z + rng() * 5.2 - 2.6
      const sh = h * (0.37 + rng() * 0.52)
      // Mix grass skirts and young shoots through each copse.
      const kind = j === 1 ? 1 : tile
      dye(kind)
      if (!rocked) brush(u, altitude(u, v) - 0.09, v, sh, kind)
      else advance(4)
    }
  }
  // Admit complete shapes in trunk-first order. No orphaned branches
  // if a dense plot runs out of space near the batch limit.
  let attached = false
  for (const { shape, branch } of wood.splice(0)) {
    if (!branch) attached = shape.emit(sink)
    else if (attached) shape.emit(sink)
  }
  // Mid-range forest-floor and meadow grass/sedge tussock cards on a dedicated
  // post-pass RNG stream. Fades in 14..24 m and out 75..120 m in understory.ts
  // so grass groundcover bridges seamlessly past sward's 21.5 m cutoff.
  const tussocks = random(Math.imul(left, 41227) ^ Math.imul(top, 73819) ^ 3109)
  for (
    let k = 0;
    k < 210 && positions.length / 3 + 24 < 65000 && indices.length + 36 <= 94500;
    k++
  ) {
    const x = left + tussocks() * size, z = top + tussocks() * size
    const roll = tussocks(), toneRoll = tussocks(), clump = tussocks()
    if (bank(x, z) < 3.5 || apron(x, z) < 5 || barren(x, z) || !open(x, z, 10) || !clearFootprint(x, z, 1.0)) continue
    const y = altitude(x, z)
    if (y < 1.2 || y > 460) continue
    if (Math.hypot(altitude(x + 2, z) - y, altitude(x, z + 2) - y) > 0.85) continue
    const woods = crowns(x, z)
    const chance = woods > 0.05
      ? 0.55 + 0.35 * smooth(0.05, 0.45, woods)
      : y < 220
        ? 0.42 * smooth(0.28, 0.68, noise(x / 18 + 5, z / 18 - 3))
        : 0
    if (roll > chance) continue
    color.setHex(toneRoll < 0.45 ? 0x627343 : toneRoll < 0.8 ? 0x52653b : 0x847a4f)
    color.multiplyScalar(0.56 + 0.36 * tussocks())
    const h = 0.28 + tussocks() * 0.26
    brush(x, y - 0.05, z, h, 1, tussocks, true)
    if (clump < 0.55 && positions.length / 3 + 8 < 65000 && indices.length + 12 <= 94500) {
      const a = tussocks() * Math.PI * 2, dist = 0.65 + tussocks() * 1.4
      const u = x + Math.cos(a) * dist, v = z + Math.sin(a) * dist
      if (bank(u, v) > 3.5 && apron(u, v) > 5 && !barren(u, v) && open(u, v, 10) && clearFootprint(u, v, 0.8)) {
        const uy = altitude(u, v)
        if (uy >= 1.2 && uy <= 460) brush(u, uy - 0.05, v, h * (0.72 + tussocks() * 0.36), 1, tussocks, true)
      }
    }
  }
  if (!positions.length) return
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(
    new T.BufferAttribute(
      positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
      1,
    ),
  )
  return g
}
