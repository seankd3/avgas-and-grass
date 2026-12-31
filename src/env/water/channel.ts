import * as T from 'three'
import { lowStage, seasons } from '../../wilderness/seasons'
import { ecology, freshwaterKind, inland, region, runoff } from '../../worldsim'
import { wetLineAbove, wetLineBelow } from './wetLine'
import { cragginess } from './tideline'
import { cells, row } from '../patch'
import { deepWater, inletAt } from '../../sim/ice'
import { apron, bank, clamp, falls, ice, smooth } from '../../land'
import { bankGap, bankWidth, hasRaisedFreshwater, insideBank, raisedFreshwaterDepth, running, waterBeside, waterOver, wetSteps } from './shoreline'

type Surface = (x: number, z: number) => number

function bedFall(x: number, z: number, vx: number, vz: number, surface: Surface) {
  const speed = Math.hypot(vx, vz)
  if (speed <= 0) return 0
  const ux = vx / speed,
    uz = vz / speed
  // Rapids stand where the water falls. A dip in the bed under a level reach
  // makes none.
  const level = (u: number, v: number) => surface(u, v) + inland(u, v)
  return clamp((level(x - 4 * ux, z - 4 * uz) - level(x + 4 * ux, z + 4 * uz)) / 8, 0, 0.5)
}

function rapidGain(fall: number) {
  return 1 + 0.55 * smooth(0.01, 0.16, fall)
}

/**
 * Speed and heading of a stream, eased over the thread of the river. The survey
 * follows single drops from node to node, so a wide river holds one racing line
 * among still ones, and its foam would lie in ruled stripes.
 */
function drift(x: number, z: number, depth: number, share = running(x, z)): [number, number] {
  if (share < 0.02) return [0, 0]
  let vx = 0, vz = 0, sum = 0, area = 0
  let n = 0, x1 = 0, z1 = 0, y1 = 0, xx = 0, xz = 0, zz = 0, xy = 0, zy = 0
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    const near = runoff(x + 12 * i, z + 12 * j, !i && !j)
    if (!near?.stream) continue
    // The main thread sets the heading. What falls off the banks does not.
    const near2 = Math.exp(-(i * i + j * j) / 3), heft = near2 * Math.sqrt(near.area)
    vx += Math.cos(near.angle) * heft
    vz += Math.sin(near.angle) * heft
    sum += near2
    area = Math.max(area, near.area * near2)
    const u = 12 * i, v = 12 * j, y = near.level
    n++, x1 += u, z1 += v, y1 += y, xx += u * u, xz += u * v, zz += v * v, xy += u * y, zy += v * y
  }
  const pull = Math.hypot(vx, vz)
  if (pull < 1e-6) return [0, 0]
  const ux = vx / pull, uz = vz / pull
  // How far the surface falls to the metre along the stream, over all of it in reach.
  const spread = ux * ux * (xx - x1 * x1 / n) + 2 * ux * uz * (xz - x1 * z1 / n) + uz * uz * (zz - z1 * z1 / n)
  const slope = spread > 1 ? Math.max(0, -(ux * (xy - x1 * y1 / n) + uz * (zy - z1 * y1 / n)) / spread) : 0
  // However much it carries, water goes no faster than its slope can drive it over a
  // stony bed (Manning), and on a level reach it glides along without a ripple.
  const deep = Math.max(0.12, depth)
  const most = 0.6 * Math.sqrt(deep) + 28 * Math.sqrt(slope) * deep ** (2 / 3)
  // Fast where most of the river runs, slow in the shallows along its banks.
  const speed = Math.min(3, most, 0.025 * Math.sqrt(area), (0.05 * pull) / sum) * (0.55 + 0.45 * smooth(0.05, 0.9, depth)) * share
  return [ux * speed, uz * speed]
}

// Single source of truth for surface water velocity (world x, z in m/s),
// shared by river geometry (channelGeometry) and aircraft water/spray effects.
export function surfaceCurrent(
  x: number,
  z: number,
  depth: number,
  surface: Surface,
  y = surface(x, z),
): [number, number] {
  if (depth <= 0) return [0, 0]
  // The sea and the lakes carry wind waves alone.
  if (y <= 0 || freshwaterKind(x, z) !== 'stream') return [0, 0]
  const [vx, vz] = drift(x, z, depth)
  const gain = rapidGain(bedFall(x, z, vx, vz, surface))
  return [vx * gain, vz * gain]
}

/** Whether a place lies on the rock behind a waterfall. Only the falling sheet (cascades.ts) draws water there. */
function behindFall(x: number, y: number, z: number) {
  return falls.some(f => {
    const dx = x - f.lip.x, dz = z - f.lip.z
    if (Math.abs(dx) + Math.abs(dz) > 120 || y < f.y + 1.5) return false
    const c = Math.cos(f.heading), s = Math.sin(f.heading), out = dz * c - dx * s
    return out > -1.5 && out < f.reach + 12 && Math.abs(dx * c + dz * s) < f.width / 2 + 14 + 0.12 * f.rise
  })
}

export function channelGeometry(terrain: T.BufferGeometry, surface: Surface) {
  const positions = terrain.getAttribute('position').array
  const triangles = terrain.index!.array
  // Reuse the terrain diagonal and signed heights. Interpolation now finds the
  // exact shoreline even on islands, away from the river and at changes of LOD.
  const position: number[] = [],
    flow: number[] = [],
    lane: number[] = [],
    response: number[] = [],
    shore: number[] = [],
    indices: number[] = []
  // Raised lakes and tributaries share the water draw and the terrain
  // diagonal. Interpolate signed depth to clip against the dry vertices.
  const spacing = Math.abs(positions[3] - positions[0])
  // Streaming refines nearby patches to 4 m or finer. The wet gravel
  // shader reaches zero opacity at 64 m, well before the 8 m LOD.
  const beachVisible = !region || spacing < 8
  const raised = hasRaisedFreshwater(positions[0], positions[2], spacing * cells, spacing)
    ? new Float32Array(positions.length / 3) : undefined
  let potentiallyWet: Uint8Array | undefined
  const flood = seasons['spring-breakup'].riverStageM
  if (raised) {
    potentiallyWet = new Uint8Array(row * row)
    for (let i = 0; i < raised.length; i++) {
      const x = positions[3 * i], z = positions[3 * i + 2]
      raised[i] = raisedFreshwaterDepth(x, z, spacing)
      if (raised[i] <= 0 && raised[i] > -flood && freshwaterKind(x, z) === 'stream') potentiallyWet[i] = 1
    }
    // Emit perimeter triangles whose boundary vertex can be raised above dry
    // when stitched onto a coarser neighbor's wet edge.
    if (wetSteps(spacing) > 1) {
      for (let step = 2; step <= wetSteps(spacing) && step <= cells; step *= 2) {
        const coarse = spacing * step
        for (let side = 0; side < 4; side++) {
          for (let k0 = 0; k0 < cells; k0 += step) {
            const k1 = k0 + step
            const i0 = side === 0 ? k0 * row : side === 1 ? k0 * row + cells : side === 2 ? k0 : cells * row + k0
            const i1 = side === 0 ? k1 * row : side === 1 ? k1 * row + cells : side === 2 ? k1 : cells * row + k1
            const d0 = raisedFreshwaterDepth(positions[3 * i0], positions[3 * i0 + 2], coarse)
            const d1 = raisedFreshwaterDepth(positions[3 * i1], positions[3 * i1 + 2], coarse)
            if (d0 <= 0 && d1 <= 0) continue
            for (let k = k0 + 1; k < k1; k++) {
              if (d0 + ((d1 - d0) * (k - k0)) / step > 0) {
                const idx = side === 0 ? k * row : side === 1 ? k * row + cells : side === 2 ? k : cells * row + k
                potentiallyWet[idx] = 1
              }
            }
          }
        }
      }
    }
  }
  // Project the bed gradient onto the surveyed heading using a fixed 8 m
  // baseline so adjacent LOD tiles agree exactly at shared edges. The sign
  // of lane.y marks vertices safe to displace, decoded before interpolation.
  function waterFlow(
    i: number,
    x: number,
    z: number,
    across: number,
    vx: number,
    vz: number,
    depth: number,
    strength: number,
  ) {
    const fall = bedFall(x, z, vx, vz, surface)
    const gain = rapidGain(fall)
    const ix = i % row, iz = Math.floor(i / row)
    // Leave the stitched rim and its incident triangles flat, even if a
    // coarse neighbour subsequently changes the sign of a boundary depth.
    const interior = spacing <= 2 && ix > 1 && iz > 1 && ix < cells - 1 && iz < cells - 1
    lane.push(across, interior ? 1 + fall : -1 - fall)
    flow.push(vx * gain, vz * gain, depth, strength)
  }
  const vertices = new Map<number, number>()
  function vertex(i: number, beach: boolean) {
    const key = beach ? ~i : i
    let index = vertices.get(key)
    if (index === undefined) {
      index = position.length / 3
      vertices.set(key, index)
      const x = positions[3 * i],
        y = positions[3 * i + 1],
        z = positions[3 * i + 2]
      // Keep terrain coordinates so the wet gravel rasterizes at the same depth.
      position.push(x, beach ? y : 0, z)
      // The wet gravel ends inland where the beach does, by its distance from the sea.
      response.push(0, beach ? bank(x, z) : 1)
      lane.push(0, beach ? 0 : -1)
      // The wet line has no current. It carries how rocky the shore is instead.
      flow.push(beach ? cragginess(x, z) : 0, 0, -y, beach ? -1 : 0)
    }
    return index
  }
  const upstream = raised && new Map<number, number>()
  function fresh(i: number) {
    const cached = upstream!.get(i)
    if (cached !== undefined) return cached
    const index = position.length / 3
    upstream!.set(i, index)
    const x = positions[i * 3], z = positions[i * 3 + 2]
    const [top, depth] = waterOver(x, z, positions[i * 3 + 1], raised![i])
    const kind = waterBeside(x, z)
    const share = depth > 0 || kind ? running(x, z) : 0
    const [vx, vz] = drift(x, z, Math.max(0, depth), share)
    position.push(x, top, z)
    // Lakes run from -1, and down to -2 where a creek keeps the winter ice weak.
    // A thread of stream that the survey lays through a lake rises and freezes with it.
    const still = kind === 'lake' || !!kind && share < .8
    response.push(still ? -1 - (depth < deepWater ? inletAt(x, z) : 0) : kind ? 1 : 0, insideBank(x, z))
    waterFlow(i, x, z, 1000 + share, vx, vz, depth, vx || vz ? .35 * share : 0)
    return index
  }
  // A strip of ground beside fresh water carries wet stones, sand and mud.
  // Its depth is the distance to the water, negative on land, and its strength
  // tells how far the river has spread its gravel.
  const strip = new Map<number, number>()
  const gaps = raised && beachVisible ? new Float32Array(positions.length / 3).fill(-1) : undefined
  function gap(i: number) {
    if (gaps![i] < 0) gaps![i] = raised![i] > 0 ? 0 : bankGap(positions[3 * i], positions[3 * i + 2])
    return gaps![i]
  }
  // The sea lays its own shore. The river's fades out above it, before the last triangle that carries it.
  const overTide = (y: number) => smooth(1, 3.5, y)
  function bankside(i: number) {
    let index = strip.get(i)
    if (index === undefined) {
      strip.set(i, (index = position.length / 3))
      const x = positions[3 * i], z = positions[3 * i + 2]
      const land = ecology(x, z)
      const bare = land ? smooth(.25, .7, land.scree) * (1 - .8 * land.canopy) : 0
      // Neither stones nor sand lie on a wall.
      const rise = Math.hypot(surface(x + 2, z) - surface(x - 2, z), surface(x, z + 2) - surface(x, z - 2)) / 4
      const clear = smooth(3, 7, apron(x, z)) * (1 - smooth(.1, .4, ice(x, z))) * (1 - smooth(.45, .9, rise)) * overTide(positions[3 * i + 1])
      position.push(x, positions[3 * i + 1], z)
      response.push(0, 1)
      lane.push(1001, 0)
      flow.push(0, clear, raised![i] > 0 ? Math.min(3, raised![i]) : -gap(i), -.05 - bare)
    }
    return index
  }
  function waterTriangle(a: number, b: number, c: number) {
    indices.push(a, b, c)
    // Pin any triangle that can cross or approach the waterline in any season,
    // including low autumn water. Otherwise displacement shifts the shoreline.
    if (spacing > 2) return
    const minDepth = (v: number) => flow[4 * v + 2] + Math.max(0, response[2 * v]) * lowStage
    const deep = Math.min(minDepth(a), minDepth(b), minDepth(c)) > .25
    if (deep && (response[2 * a] < 0) === (response[2 * b] < 0) && (response[2 * b] < 0) === (response[2 * c] < 0)) return
    for (const v of [a, b, c]) lane[2 * v + 1] = -Math.abs(lane[2 * v + 1])
  }
  function triangle(a: number, b: number, c: number) {
    const ya = positions[a * 3 + 1],
      yb = positions[b * 3 + 1],
      yc = positions[c * 3 + 1]
    const low = Math.min(ya, yb, yc)
    // Keep the last centimetres through the zero crossing. Dropping a
    // partly wet triangle opens a gap when all its vertices are shallow.
    const stream = raised && (Math.max(raised[a], raised[b], raised[c]) > 0 || !!(potentiallyWet && (potentiallyWet[a] || potentiallyWet[b] || potentiallyWet[c])))
    // Keep wet gravel across the drawdown and beyond the spring crest.
    // Clipping at either stage cuts through the wet line mid-triangle.
    const beach = beachVisible && low < flood + wetLineAbove && Math.max(ya, yb, yc) > lowStage - wetLineBelow
    // Only ground that dips under the sea carries it. A level sheet beneath
    // a low plain would show through from a distance.
    if (!stream && low > 0 && !beach && !gaps) return
    // The vertical skirts that hide cracks between tiles have no plan area.
    const abX = positions[b * 3] - positions[a * 3],
      abZ = positions[b * 3 + 2] - positions[a * 3 + 2]
    const acX = positions[c * 3] - positions[a * 3],
      acZ = positions[c * 3 + 2] - positions[a * 3 + 2]
    if (abX * acZ === abZ * acX) return
    if (gaps && Math.max(ya, yb, yc) > 1 && low > 0 && Math.min(gap(a), gap(b), gap(c)) < bankWidth && (Math.max(gap(a), gap(b), gap(c)) > 0 || Math.min(raised![a], raised![b], raised![c]) < .5))
      shore.push(bankside(a), bankside(b), bankside(c))
    if (stream && low > 0) {
      const middle = (axis: number) => (positions[3 * a + axis] + positions[3 * b + axis] + positions[3 * c + axis]) / 3
      if (behindFall(middle(0), middle(1), middle(2))) return
      waterTriangle(fresh(a), fresh(b), fresh(c))
      return
    }
    if (low > 0 && !beach) return
    if (low <= 0) waterTriangle(vertex(a, false), vertex(b, false), vertex(c, false))
    if (beach) shore.push(vertex(a, true), vertex(b, true), vertex(c, true))
  }
  for (let k = 0; k < triangles.length; k += 3)
    triangle(triangles[k], triangles[k + 1], triangles[k + 2])
  if (!indices.length && !shore.length) return
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('flow', new T.Float32BufferAttribute(flow, 4))
  geometry.setAttribute('response', new T.Float32BufferAttribute(response, 2))
  geometry.setAttribute('lane', new T.Float32BufferAttribute(lane, 2))
  // Draw the entire gravel band first. Its submerged triangles may project
  // across several neighbouring water triangles at grazing angles.
  geometry.setIndex(shore.concat(indices))
  return geometry
}
