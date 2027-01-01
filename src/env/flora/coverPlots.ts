import * as T from 'three'
import { apron, bank, barren, ecology, noise, random, smooth, stripDistance, stripsBy } from '../../land'
import { nearSupply } from '../../places/settlements'
import { hasFreshwater } from '../../worldsim'
import { trailGap } from '../../wildlife/trails'
import { canopy } from '../canopy'
import { soilless } from '../ecology'
import { dryPlant } from './clearance'
import { besideLimb, cushionSlot, exposedLitter, groundGroup, heathMat, localRelief, plant, wetSite, type Limb } from './groundGroups'
import { pool } from './pools'

// Where the ground cover of cover.ts lies. No drawing here, so that a worker can lay it out.

export const density = { outer: 43, inner: 134 }
type Surface = (x: number, z: number) => number

// Fit a plant to the same diagonal as the two-metre terrain triangles.
// The two footprint axes follow the grade, while shoots grow vertically.
// A full eight-metre plot needs at most 25 terrain samples.
export function plantBed(surface: Surface) {
  const heights = new Float64Array(25)
  let x0 = 0, z0 = 0
  function at(i: number) {
    if (Number.isNaN(heights[i])) heights[i] = surface(x0 + 2 * (i % 5), z0 + 2 * Math.floor(i / 5))
    return heights[i]
  }
  return {
    begin(x: number, z: number) {
      heights.fill(NaN)
      x0 = x
      z0 = z
    },
    seat(matrix: T.Matrix4, depth: number) {
      const m = matrix.elements
      const u = (m[12] - x0) * .5, v = (m[14] - z0) * .5
      // A sample may round outwards to the plot boundary in Float32.
      const i = Math.min(3, Math.floor(u)), j = Math.min(3, Math.floor(v))
      const x = u - i, z = v - j, a = i + 5 * j
      const nw = at(a), se = at(a + 6)
      const dx = x > z ? at(a + 1) - nw : se - at(a + 5)
      const dz = se - nw - dx
      m[13] = nw + x * dx + z * dz - depth
      for (let k = 0; k <= 8; k += 8) {
        const rise = .5 * (m[k] * dx + m[k + 2] * dz)
        const scale = 1 / Math.sqrt(1 + rise * rise / (m[k] * m[k] + m[k + 2] * m[k + 2]))
        m[k] *= scale
        m[k + 1] = rise * scale
        m[k + 2] *= scale
      }
    },
  }
}

// A straight bole can bridge a hollow even with both ends planted. Between
// lattice edges the difference between the bole and the ground is linear.
// Test the exact crossings, including the NW-SE diagonal in every 2 m cell.
export function logBed(surface: Surface) {
  const nodes = new Map<number, number>()
  function node(x: number, z: number) {
    const key = x * 100000 + z
    let y = nodes.get(key)
    if (y === undefined) nodes.set(key, (y = surface(x, z)))
    return y
  }
  function height(x: number, z: number) {
    const a = 2 * Math.floor(x / 2), b = 2 * Math.floor(z / 2)
    const u = (x - a) / 2, v = (z - b) / 2
    const cross = u > v ? node(a + 2, b) : node(a, b + 2)
    return node(a, b) * (1 - Math.max(u, v)) + node(a + 2, b + 2) * Math.min(u, v) + cross * Math.abs(u - v)
  }
  return (obj: T.Object3D, { x, z, dx, dz }: Limb, length: number, roll: number) => {
    nodes.clear()
    const ax = x - dx, az = z - dz
    const left = height(ax, az), right = height(x + dx, z + dz)
    let dip = 0, ridge = 0
    function crossings(a: number, b: number) {
      for (let edge = 2 * (Math.floor(Math.min(a, b) / 2) + 1); edge < Math.max(a, b); edge += 2) {
        const t = (edge - a) / (b - a)
        const gap = left + (right - left) * t - height(ax + 2 * dx * t, az + 2 * dz * t)
        dip = Math.max(dip, gap)
        ridge = Math.max(ridge, -gap)
      }
    }
    crossings(ax, x + dx)
    crossings(az, z + dz)
    crossings(ax - az, x + dx - z - dz)
    // Thin poles and stout boles alike, and any side of them up.
    const girth = length * (.66 + .62 * (roll * 7.3 % 1))
    // Avoid burying the trunk entirely and leaving isolated branch tips.
    if (dip + ridge > .024 * girth) return false
    obj.position.set(x, (left + right) * .5 + .0095 * girth - dip, z)
    obj.rotation.z = Math.atan2(right - left, length)
    obj.rotateX(roll * 2 * Math.PI)
    obj.scale.set(Math.hypot(length, right - left), girth, girth)
    return true
  }
}

// A fallen log also tells how high its middle lies, how much its far end rises above that, and its girth.
type Bole = Limb & { y: number; rise: number; girth: number }
export type CoverPlot = { count: number; meshIdx: Uint8Array; matrices: Float32Array; limb?: Bole }
const [iLogs, iAlder, iWillow] = [9, 10, 11]

/**
 * Lays out one 8 m plot of a stable world-space grid. The short grass and lichen
 * infill is only wanted inside the walking ring. `prints` holds the corners of
 * every model, to keep each plant whole on dry land.
 */
export function coverPlots(surface: Surface, prints: Float32Array[]) {
  const seatLog = logBed(surface)
  const obj = new T.Object3D()
  const packed = new T.Matrix4(), point = new T.Vector3()
  function clearFootprint(print: Float32Array, checkDry: boolean, checkSupply: boolean) {
    for (let i = 0; i < print.length; i += 3) {
      point.fromArray(print, i).applyMatrix4(packed)
      if ((checkDry && !dryPlant(point.x, point.z)) || (checkSupply && nearSupply(point.x, point.z))) return false
    }
    return true
  }
  // Moss beside a log climbs onto it, and lies along its back in a thin pad.
  function padBole(x: number, z: number, scale: number, boles: Bole[]) {
    for (const { x: mx, z: mz, dx, dz, y, rise, girth } of boles) {
      const half = Math.hypot(dx, dz), t = ((x - mx) * dx + (z - mz) * dz) / (half * half)
      const aside = Math.abs((x - mx) * dz - (z - mz) * dx) / half
      if (aside > .42 || Math.abs(t) > .86) continue
      const r = girth * (.0262 - .00625 * (t + 1))
      obj.position.set(mx + t * dx, y + t * rise + .8 * r, mz + t * dz)
      obj.rotation.set(0, Math.atan2(-dz, dx), Math.atan2(rise, half))
      obj.scale.set((2.2 + 4.5 * scale) * r, .6 * r, 1.75 * r)
      return true
    }
    return false
  }
  const bed = plantBed(surface)
  const slope = (x: number, z: number) => Math.hypot(surface(x + 8, z) - surface(x, z + 8), surface(x + 8, z + 8) - surface(x, z)) / 11.3
  // The moss of the fine grid grows about the logs of the coarse one, here and next door.
  const fallenLogs = new Map<string, Bole | undefined>()
  function limbAt(u: number, v: number) {
    const key = u + ' ' + v
    if (!fallenLogs.has(key)) {
      if (fallenLogs.size > 600) fallenLogs.clear()
      fallenLogs.set(key, lay(u, v, false, 1).limb)
    }
    return fallenLogs.get(key)
  }
  function lay(u: number, v: number, inner: boolean, count = inner ? density.inner : density.outer): CoverPlot {
      const scratchIdx = new Uint8Array(count), scratchMat = new Float32Array(count * 16)
      const limbs: Bole[] = []
      if (inner) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const limb = limbAt(u + i, v + j)
        if (limb) limbs.push(limb)
      }
      bed.begin(u * 8, v * 8)
      let n = 0
      let limb: Bole | undefined
      const relief = inner && localRelief(u * 8, v * 8, surface)
      // Half a plot diagonal + half the longest log + the moss fringe.
      const nearby = inner && limbs.filter((l) => (l.x - u * 8 - 4) ** 2 + (l.z - v * 8 - 4) ** 2 < 11 ** 2)
      const rng = random(Math.imul(u, 23849) ^ Math.imul(v, 513943) ^ (inner ? 7483 : 0))
      const pads = stripsBy(u * 8, v * 8).filter((s) => stripDistance(s, u * 8 + 4, v * 8 + 4) < 66)
      const freshwater = hasFreshwater(u * 8 - 4, v * 8 - 4, 16)
      function clear(x: number, z: number) {
        return apron(x, z) >= 3 && !barren(x, z) && trailGap(x, z) > 0.12 && (!freshwater || dryPlant(x, z)) &&
          !nearSupply(x, z, 0.4) &&
          !pads.some((s) => stripDistance(s, x, z) < (s.surface === 'sand' ? 55 : 5))
      }
      for (let i = 0; i < count; i++) {
        const x = Math.fround((u + rng()) * 8),
          z = Math.fround((v + rng()) * 8)
        const roll = rng(),
          scale = rng(),
          angle = rng() * Math.PI * 2
        if (!clear(x, z)) continue
        const shore = bank(x, z)
        if (shore < 4) continue
        const patch = noise(x / 4, z / 4)
        if (patch < (inner ? 0.1 : 0.17)) continue
        const heath = noise(x / 8 - 13, z / 6)
        const fallen = nearby && besideLimb(x, z, nearby)
        const habitat = ecology(x, z), mat = heathMat(habitat)
        const bare = !fallen && mat < .35 && exposedLitter(patch, heath)
        // The first six coarse slots still get their log and river brush checks.
        if (bare && (inner || i >= 6)) continue
        const y = surface(x, z)
        if (y < 0.6 || soilless(y, habitat?.scree, 575)) continue
        if (habitat && scale < habitat.scree) continue
        // Out in a bog pool only sedge stands, and little of that.
        const pond = habitat ? pool(x, z, y, slope(u * 8, v * 8), habitat) : 0
        if (pond > .4) continue
        obj.rotation.set(0, angle, 0)
        let meshIdx: number, onBole: boolean | undefined = false
        if (!inner && i === 0 && (habitat?.canopy ?? canopy(x, z)) > 0.43 && angle < 2.7) {
          meshIdx = iLogs
          const length = 2.85 + scale ** 1.55 * 4.35
          const dx = Math.cos(angle) * length * 0.5,
            dz = -Math.sin(angle) * length * 0.5
          // A clear midpoint alone can leave a long bole crossing a bank.
          if ([-1, -0.5, 0.5, 1].some(t => {
            const a = x + t * dx, b = z + t * dz
            return !clear(a, b) || bank(a, b) < 4
          })) continue
          const candidate = { x, z, dx, dz }
          if (!seatLog(obj, candidate, length, roll)) continue
          obj.updateMatrix()
          limb = { ...candidate, y: obj.position.y, rise: .5 * obj.matrix.elements[1], girth: obj.scale.y }
        } else if (!inner && i < 6 && (habitat
          ? roll < habitat.alder + habitat.willow
          : shore < 88 && y < 145 && heath + roll * 0.27 > 0.63)) {
          // Flexible, multi-stem river brush never enters the solid tree list.
          meshIdx = (habitat ? roll < habitat.willow : shore < 32) ? iWillow : iAlder
          const h = 0.76 + 1.46 * scale
          obj.position.set(x, y - 0.075, z)
          obj.scale.set(h * 1.52, h, h * 1.52)
        } else {
          if (bare) continue
          const group = groundGroup({
            x, z, inner, roll, patch, heath, habitat, mat, fallen, shore, y,
            verge: !inner && pads.some(s => stripDistance(s, x, z) < 23),
            shade: habitat?.canopy ?? canopy(x, z),
            wet: wetSite(x, z, shore, habitat),
            rise: relief ? relief(x, z, y) : 0,
          })
          if (group === undefined || (pond > .1 && group !== plant.sedge && group !== plant.blades)) continue
          meshIdx = group
          const cushion = group === plant.moss || group === plant.lichen || group === plant.reindeer
          const blades = group === plant.blades
          const flower = group === plant.fireweed
          const bush = group === plant.dwarf || group === plant.berry
          const h = cushion
            ? 0.065 + scale * 0.085
            : flower
              ? 0.58 + scale * 0.66
              : inner
                ? 0.14 + scale * 0.23
                : (0.32 + scale * 0.42) * (0.7 + 0.58 * patch)
          const width = blades
            ? 0.8 + scale * 0.59
            : cushion
              ? 0.38 + scale * 0.36
              : h * (flower ? 0.88 : bush ? 1.36 : inner ? 2.3 : 1.7)
          obj.position.set(x, y, z)
          obj.scale.set(width, h, width)
          onBole = group === plant.moss && nearby && padBole(x, z, scale, nearby)
        }
        obj.updateMatrix()
        if (meshIdx < iLogs && !onBole) bed.seat(obj.matrix, cushionSlot(inner, roll) ? 0.02 : 0.045)
        scratchMat.set(obj.matrix.elements, n * 16)
        // Only shoreline or near-supply plots need vertex checks. Use the packed basis
        // as well as the packed root for rotated sprays and fallen limbs.
        const checkDry = Boolean(freshwater || shore < 16)
        const checkSupply = nearSupply(x, z, 3.5)
        if (checkDry || checkSupply) {
          packed.fromArray(scratchMat, n * 16)
          if (!clearFootprint(prints[meshIdx], checkDry, checkSupply)) {
            if (meshIdx === iLogs) limb = undefined
            continue
          }
        }
        scratchIdx[n] = meshIdx
        n++
      }
      return {
        limb,
        count: n,
        meshIdx: scratchIdx.slice(0, n),
        matrices: scratchMat.slice(0, n * 16),
      }
  }
  return (u: number, v: number, inner: boolean) => lay(u, v, inner)
}
