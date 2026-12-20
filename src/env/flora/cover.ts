import * as T from 'three'
import { apron, bank, barren, ecology, noise, random, stripDistance, strips } from '../../land'
import { nearSupply } from '../../places/settlements'
import { touchesFreshwater } from '../../worldsim'
import { plotCache } from '../../render/plots'
import { dryPlant, type BankSample } from './clearance'
import { canopy } from '../canopy'
import { besideLimb, cushionSlot, exposedLitter, groundGroup, localRelief, plant, wetSite, type Limb } from './groundGroups'

// The instance buffers are refreshed after one metre of camera travel.
// Beyond that margin the vertex shader has already collapsed the plant.
export const coverReach = { inner: 14, outer: 32 }
const density = { outer: 43, inner: 134 }
export const capacity = 11 * 11 * density.outer + 5 * 5 * density.inner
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
    // Avoid burying the trunk entirely and leaving isolated branch tips.
    if (dip + ridge > .026 * length) return false
    const girth = length * (.87 + .22 * roll)
    obj.position.set(x, (left + right) * .5 + .011 * girth - dip, z)
    obj.rotation.z = Math.atan2(right - left, length)
    obj.rotateX((roll - .5) * .94)
    obj.scale.set(Math.hypot(length, right - left), girth, girth)
    return true
  }
}

// Two stable world-space grids. The short grass and lichen infill is only
// generated inside the walking ring, and never has to move with the pilot.
export function groundPlots(
  surface: Surface,
  plants: T.InstancedMesh[],
  logs: T.InstancedMesh,
  alder: T.InstancedMesh,
  willow: T.InstancedMesh,
) {
  const allMeshes = [...plants, logs, alder, willow]
  const [iLogs, iAlder, iWillow] = [9, 10, 11]
  const limbs: Limb[] = []
  // Neighbouring plots, fine infill and logs share the same 2 m terrain
  // nodes. Tag the 64 m rolling window with exact world coordinates so a
  // wrap or a jump across the valley can only cause a fresh sample.
  const nodes = new Float64Array(32 * 32 * 3).fill(NaN)
  function corner(x: number, z: number) {
    const k = 3 * (((x >> 1) & 31) * 32 + ((z >> 1) & 31))
    if (nodes[k] !== x || nodes[k + 1] !== z) {
      nodes[k] = x
      nodes[k + 1] = z
      nodes[k + 2] = surface(x, z)
    }
    return nodes[k + 2]
  }
  const seatLog = logBed(corner)
  const obj = new T.Object3D()
  const packed = new T.Matrix4(), point = new T.Vector3()
  function clearFootprint(mesh: T.InstancedMesh, checkSupply: boolean, root?: BankSample) {
    const p = mesh.geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      point.fromBufferAttribute(p, i).applyMatrix4(packed)
      if ((root && !dryPlant(point.x, point.z, root)) || (checkSupply && nearSupply(point.x, point.z))) return false
    }
    return true
  }
  type PackedPlot = { count: number; meshIdx: Uint8Array; matrices: Float32Array; limb?: Limb }
  function grid(inner: boolean) {
    const radius = inner ? 2 : 5
    const count = inner ? density.inner : density.outer
    const bed = plantBed(corner)
    const scratchIdx = new Uint8Array(count)
    const scratchMat = new Float32Array(count * 16)
    const cache = plotCache<PackedPlot>(radius, (u, v) => {
      bed.begin(u * 8, v * 8)
      let n = 0
      let limb: Limb | undefined
      const relief = inner && localRelief(u * 8, v * 8, corner)
      // Half a plot diagonal + half the longest log + the moss fringe.
      const nearby = inner && limbs.filter((l) => (l.x - u * 8 - 4) ** 2 + (l.z - v * 8 - 4) ** 2 < 11 ** 2)
      const rng = random(Math.imul(u, 23849) ^ Math.imul(v, 513943) ^ (inner ? 7483 : 0))
      const pads = strips.filter((s) => stripDistance(s, u * 8 + 4, v * 8 + 4) < 66)
      // Include the longest fallen limb and the rounded vertex positions.
      const freshwater = touchesFreshwater(u * 8 + 4, v * 8 + 4, 9)
      // The furthest log probe is 4 m from the plot centre plus a 3.6 m
      // half-length and 0.4 m clearance. Skip scanning every dock and fuel
      // cache per stem when even that envelope misses them.
      const supplies = nearSupply(u * 8 + 4, v * 8 + 4, 8.1)
      function clear(x: number, z: number) {
        return apron(x, z) >= 3 && !barren(x, z) && (!freshwater || dryPlant(x, z)) &&
          !(supplies && nearSupply(x, z, 0.4)) &&
          !pads.some((s) => stripDistance(s, x, z) < (s.surface === 'sand' ? 55 : 5))
      }
      for (let i = 0; i < count; i++) {
        const x = Math.fround((u + rng()) * 8),
          z = Math.fround((v + rng()) * 8)
        const roll = rng(),
          scale = rng(),
          angle = rng() * Math.PI * 2
        const patch = noise(x / 4, z / 4)
        if (patch < (inner ? 0.1 : 0.17)) continue
        const heath = noise(x / 8 - 13, z / 6)
        const fallen = nearby && besideLimb(x, z, nearby)
        const bare = !fallen && exposedLitter(patch, heath)
        // The first six coarse slots still get their log and river brush checks.
        if (bare && (inner || i >= 6)) continue
        if (!clear(x, z)) continue
        const shore = bank(x, z)
        if (shore < 4) continue
        const y = surface(x, z)
        if (y < 0.6 || y > 575) continue
        const habitat = ecology(x, z)
        if (habitat && scale < habitat.scree) continue
        obj.rotation.set(0, angle, 0)
        let meshIdx: number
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
          limb = candidate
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
            x, z, inner, roll, patch, heath, habitat, fallen, shore, y,
            verge: !inner && pads.some(s => stripDistance(s, x, z) < 23),
            shade: habitat?.canopy ?? canopy(x, z),
            wet: wetSite(x, z, shore, habitat),
            rise: relief ? relief(x, z, y) : 0,
          })
          if (group === undefined) continue
          meshIdx = group
          const cushion = group === plant.moss || group === plant.lichen || group === plant.reindeer
          const blades = group === plant.blades
          const flower = group === plant.fireweed
          const bush = group === plant.dwarf || group === plant.berry
          const h = cushion
            ? 0.105 + scale * 0.15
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
        }
        obj.updateMatrix()
        if (meshIdx < iLogs) bed.seat(obj.matrix, cushionSlot(inner, roll) ? 0.02 : 0.045)
        obj.matrix.toArray(scratchMat, n * 16)
        // Only shoreline or near-supply plots need vertex checks. Use the packed basis
        // as well as the packed root for rotated sprays and fallen limbs.
        const checkDry = freshwater || shore < 16
        const checkSupply = supplies && nearSupply(x, z, 3.5)
        if (checkDry || checkSupply) {
          packed.fromArray(scratchMat, n * 16)
          if (!clearFootprint(allMeshes[meshIdx], checkSupply, checkDry ? { x, z, shore } : undefined)) {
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
    })
    const limit = (inner ? coverReach.inner : coverReach.outer) + 1
    const limit2 = limit * limit
    const prepare2 = (limit + 1) ** 2
    return (camera: T.Vector3, warmOnly = false) => {
      // Skip 8 m plot generation entirely when flying well above ground cover.
      if (camera.y > 575 + limit) return
      const groundHi = Math.max(
        surface(camera.x, camera.z),
        surface(camera.x + limit, camera.z),
        surface(camera.x - limit, camera.z),
        surface(camera.x, camera.z + limit),
        surface(camera.x, camera.z - limit),
      )
      if (camera.y - groundHi > limit + 25) return
      const cx = camera.x,
        cy = camera.y,
        cz = camera.z
      // No root in an unvisited corner can enter the draw sphere. Keep
      // one extra metre ready. For logs, 34 m also covers the nearest
      // corner of every plot within three cells (24 * sqrt(2) m), all
      // the neighbours that can affect a fine plot's moss placement.
      function needed(i: number, j: number) {
        const dx = Math.max(0, Math.abs(i * 8 + 4 - cx) - 4)
        const dz = Math.max(0, Math.abs(j * 8 + 4 - cz) - 4)
        return dx * dx + dz * dz <= prepare2
      }
      // Collect the coarse neighbourhood before testing individual roots.
      if (!inner) limbs.length = 0
      // Starting an approach can replace the entire grid. While
      // still above their fade, prepare a few per metre of travel. Always
      // finish the coarse neighbourhood before looking up fine litter.
      const prefetch = !inner && cy - groundHi > limit + 7
      const budget = warmOnly ? 2 : prefetch ? 5 : Infinity
      cache(Math.floor(cx / 8), Math.floor(cz / 8), (plot) => {
        if (warmOnly) return
        if (plot.limb) limbs.push(plot.limb)
        const { count: n, meshIdx, matrices } = plot
        for (let k = 0; k < n; k++) {
          const base = k * 16
          const dx = matrices[base + 12] - cx,
            dy = matrices[base + 13] - cy,
            dz = matrices[base + 14] - cz
          if (dx * dx + dy * dy + dz * dz <= limit2) {
            const mesh = allMeshes[meshIdx[k]]
            const dst = mesh.count++ * 16
            // Avoid allocating a subarray for every visible stem on each refresh.
            const target = mesh.instanceMatrix.array
            for (let i = 0; i < 16; i++) target[dst + i] = matrices[base + i]
          }
        }
      }, budget, needed)
    }
  }
  const fine = grid(true),
    coarse = grid(false)
  return (camera: T.Vector3) => {
    if (camera.y >= 615) return
    const agl = camera.y - surface(camera.x, camera.z)
    if (agl < 56) coarse(camera)
    // Warm the fine plots a few metres before the first visible pass.
    // The outer log cache is complete at this height, so the moss beds
    // beside the logs are identical to those generated on the ground.
    if (agl < 29) fine(camera, agl >= 26)
  }
}
