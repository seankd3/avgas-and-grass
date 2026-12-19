import * as T from 'three'
import { lowStage, seasons } from '../../wilderness/seasons'
import { tidalResponse } from '../../wilderness/water'
import { freshwaterKind, region, runoff } from '../../worldsim'
import { wetLineAbove, wetLineBelow } from './wetLine'
import { cells, row } from '../patch'
import { bank, clamp, river, smooth, waterWidth } from '../../land'
import { hasRaisedFreshwater, raisedFreshwaterDepth } from './shoreline'

type Surface = (x: number, z: number) => number

// Velocity in world metres per second. Follow a constant fraction of channel
// width around bends, then steer into deeper water around shoals. A bar just
// upstream leaves sheltered, sometimes reversing water behind it.
function current(
  x: number,
  z: number,
  depth: number,
  surface: Surface,
  shore: number,
  width: number,
  offset: number,
) {
  let channel = smooth(-164, -96, shore) * (1 - smooth(0, 24, shore))
  if (!channel) return [0, 0, depth, 0]
  let slope: number, rate: number
  if (Math.abs(offset) <= width + 24) {
    const lane = clamp(offset / width, -1, 1)
    const along = (s: number) => river(s) + lane * waterWidth(s)
    slope = (along(z + 10) - along(z - 10)) / 20
    rate = clamp(62 / width, 0.08, 1.35)
  } else {
    // Outside the main stem, follow the local bank tangent in narrow
    // tributaries. Open lake and coastal water only carry wind waves.
    // Find dry gravel on both sides. A single distant sample can skip
    // narrow bars and accidentally classify the next braid as open water.
    let left = -Infinity,
      right = -Infinity
    for (let reach = 40; reach <= 240 && Math.min(left, right) < 5; reach += 40) {
      left = Math.max(left, bank(x - reach, z))
      right = Math.max(right, bank(x + reach, z))
    }
    channel *= smooth(-38, 5, Math.min(left, right))
    if (!channel) return [0, 0, depth, 0]
    const gx = bank(x + 8, z) - bank(x - 8, z)
    const gz = bank(x, z + 8) - bank(x, z - 8)
    slope = (-gz * gx) / (gx * gx + 4)
    rate = 0.83
  }
  const inv = 1 / Math.hypot(slope, 1)
  const dx = slope * inv,
    dz = inv
  const leftBed = surface(x - 7 * dz, z + 7 * dx)
  const rightBed = surface(x + 7 * dz, z - 7 * dx)
  const across = clamp((leftBed - rightBed) / 4, -1, 1)
  const throat = smooth(.12, 1.4, depth + Math.min(leftBed, rightBed))
  const wake = smooth(0.35, 1.8, depth) * smooth(-1.3, 0.1, surface(x - 18 * dx, z - 18 * dz))

  // A thin run over gravel can break before it reaches the deep pool.
  // Use the two samples already taken for steering to detect a pinch.
  const run = .32 + 1.25 * smooth(0, 1.7, depth) + .87 * smooth(1, 4, depth)
  const shoal = smooth(.08, .46, depth) * (1 - smooth(.5, 1.65, depth))
  const speed = channel * (run + .86 * shoal) * rate * (1 + .35 * throat)
  const forward = speed * (1 - 1.24 * wake)
  const side = speed * across * (0.29 + 0.46 * wake)
  return [dx * forward + dz * side, dz * forward - dx * side, depth, channel * (0.35 + wake)]
}

function bedFall(x: number, z: number, vx: number, vz: number, surface: Surface) {
  const speed = Math.hypot(vx, vz)
  if (speed <= 0) return 0
  const ux = vx / speed,
    uz = vz / speed
  return clamp((surface(x - 4 * ux, z - 4 * uz) - surface(x + 4 * ux, z + 4 * uz)) / 8, 0, 0.5)
}

function rapidGain(fall: number) {
  return 1 + 0.55 * smooth(0.01, 0.16, fall)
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
  let vx = 0,
    vz = 0
  if (y > 0) {
    if (freshwaterKind(x, z) !== 'stream') return [0, 0]
    const sample = runoff(x, z, true)
    if (!sample?.stream) return [0, 0]
    const speed = Math.min(3, 0.025 * Math.sqrt(sample.area))
    vx = Math.cos(sample.angle) * speed
    vz = Math.sin(sample.angle) * speed
  } else {
    if (tidalResponse(x, z) < 0) return [0, 0]
    const offset = x - river(z),
      width = waterWidth(z)
    ;[vx, vz] = current(x, z, depth, surface, bank(x, z), width, offset)
  }
  const gain = rapidGain(bedFall(x, z, vx, vz, surface))
  return [vx * gain, vz * gain]
}

export function channelGeometry(terrain: T.BufferGeometry, surface: Surface) {
  const positions = terrain.getAttribute('position').array
  const triangles = terrain.index!.array
  const biome = terrain.getAttribute('biome')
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
    if (spacing < 32) {
      for (let step = 2; spacing * step <= 32 && step <= cells; step *= 2) {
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
      const tide = tidalResponse(x, z)
      response.push(tide)
      const water = vertices.get(i)
      if (beach && water !== undefined) {
        lane.push(0, 0)
        // Share the current with the wet-line decal, including reversals.
        flow.push(flow[4 * water], flow[4 * water + 1], -y, -1)
      } else {
        const offset = x - river(z),
          width = waterWidth(z),
          distance = biome ? biome.getX(i) : bank(x, z)
        const [vx, vz, depth, strength] = tide < 0
          ? [0, 0, -y, 0]
          : current(x, z, -y, surface, distance, width, offset)
        if (beach) {
          // A high-bank triangle may only carry gravel. Match the velocity
          // of its water neighbour regardless of tile or traversal order.
          const gain = rapidGain(bedFall(x, z, vx, vz, surface))
          lane.push(0, 0)
          flow.push(vx * gain, vz * gain, -y, -1)
        } else waterFlow(i, x, z, offset / width, vx, vz, depth, strength)
      }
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
    const depth = raised![i]
    const kind = freshwaterKind(x, z)
    const sample = kind === 'stream' ? runoff(x, z, true) : undefined
    const speed = sample?.stream ? Math.min(3, 0.025 * Math.sqrt(sample.area)) : 0
    const angle = sample?.angle ?? 0
    position.push(x, positions[i * 3 + 1] + depth, z)
    response.push(kind === 'lake' ? -1 : kind === 'stream' ? 1 : 0)
    waterFlow(i, x, z, kind === 'stream' ? 1001 : 1000, Math.cos(angle) * speed, Math.sin(angle) * speed, depth, speed ? .35 : 0)
    return index
  }
  function waterTriangle(a: number, b: number, c: number) {
    indices.push(a, b, c)
    // Pin any triangle that can cross or approach the waterline in any season,
    // including low autumn water. Otherwise displacement shifts the shoreline.
    if (spacing > 2) return
    const minDepth = (v: number) => flow[4 * v + 2] + Math.max(0, response[v]) * lowStage
    const deep = Math.min(minDepth(a), minDepth(b), minDepth(c)) > .25
    if (deep && (response[a] < 0) === (response[b] < 0) && (response[b] < 0) === (response[c] < 0)) return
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
    if (!stream && low > flood && !beach) return
    // The vertical skirts that hide cracks between tiles have no plan area.
    const abX = positions[b * 3] - positions[a * 3],
      abZ = positions[b * 3 + 2] - positions[a * 3 + 2]
    const acX = positions[c * 3] - positions[a * 3],
      acZ = positions[c * 3 + 2] - positions[a * 3 + 2]
    if (abX * acZ === abZ * acX) return
    if (stream && low > 0) {
      waterTriangle(fresh(a), fresh(b), fresh(c))
      return
    }
    if (low <= flood) waterTriangle(vertex(a, false), vertex(b, false), vertex(c, false))
    if (beach) shore.push(vertex(a, true), vertex(b, true), vertex(c, true))
  }
  for (let k = 0; k < triangles.length; k += 3)
    triangle(triangles[k], triangles[k + 1], triangles[k + 2])
  if (!indices.length && !shore.length) return
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('flow', new T.Float32BufferAttribute(flow, 4))
  geometry.setAttribute('response', new T.Float32BufferAttribute(response, 1))
  geometry.setAttribute('lane', new T.Float32BufferAttribute(lane, 2))
  // Draw the entire gravel band first. Its submerged triangles may project
  // across several neighbouring water triangles at grazing angles.
  geometry.setIndex(shore.concat(indices))
  return geometry
}
