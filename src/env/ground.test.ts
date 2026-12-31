import { ground, plot } from '../../tests/spots'
import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { altitude, approach, apron, bank, localPoint, stripDistance, strips } from '../land'
import { ecology, freshwaterKind, inland, signedInland } from '../worldsim'
import { camp } from '../places/destinations'
import { nearSupply, supplies } from '../places/settlements'
import { Yard } from '../places/yard'
import { clearFootprint, dryVertex } from './alpine/footprint'
import { dryPlant } from './flora/clearance'
import { groundModels } from './boughs'
import { capacity, groundPlots } from './flora/cover'
import { castShade, castStones, shadeField, shadeSpan } from './shade'
import { sunlight } from './weather'
import { plotSize } from './stands'
import { groundBatch, type MicroPiece } from './groundBatch'
import { wade } from './water/lakeMargin'
import { groundRelief } from './tundra'

it('casts shadows across plot seams and clears the reused slot after travelling', () => {
  const tree = { x: -2, z: 12, h: 14, width: 6 }
  const field = shadeField(
    () => {},
    (i, j) => (i === -1 && !j ? [tree] : []),
  )
  const pos = new T.Vector3()
  field.update(pos)
  const texels = field.texture.image.data!
  const width = field.texture.image.width
  const shade = () => texels[2 * (10 * width + 2)]
  expect(shade()).toBeLessThan(128)
  field.update(pos.set(plotSize * 8, 0, 0))
  expect(shade()).toBe(255)
  field.update(pos.set(0, 0, 0))
  expect(shade()).toBeLessThan(128)
  field.texture.dispose()
})

it('spreads a wooded plot over frames, shows it whole, and sends only that plot again', () => {
  const trees = Array.from({ length: 2000 }, (_, k) => ({ x: (k * 7.3) % plotSize, z: (k * 3.1) % plotSize, h: 12, width: 4 }))
  let now = 0
  const field = shadeField(() => {}, (i, j) => (!i && !j ? trees : []), () => (now += 1))
  const eye = new T.Vector3(1, 0, 1), { data } = field.texture.image, version = field.texture.version
  field.texture.onUpdate!(field.texture)
  let frames = 0
  while (field.texture.version === version && frames < 1000) {
    expect(data!.every((v) => v === 255)).toBe(true)
    field.update(eye)
    frames++
  }
  expect(frames).toBeGreaterThan(5)
  expect(data!.some((v) => v < 255)).toBe(true)
  const texels = field.texture.updateRanges.reduce((sum, r) => sum + r.count / 4, 0)
  expect(texels).toBe(field.texture.image.width ** 2 / 64)
  field.texture.dispose()
})

it('redraws a wooded plot as soon at a low frame rate as at a high one', () => {
  const saved = sunlight.clone()
  const trees = Array.from({ length: 6000 }, (_, k) => ({ x: (k * 7.3) % plotSize, z: (k * 3.1) % plotSize, h: 12, width: 4 }))
  function redraw(frame: number) {
    let now = 0
    const field = shadeField(() => {}, (i, j) => (!i && !j ? trees : []), () => (now += 0.2)), eye = new T.Vector3(1, 0, 1)
    sunlight.set(-1, 0.6, 0).normalize()
    while (field.pending()) field.update(eye)
    sunlight.set(0, 0.6, 1).normalize()
    const { version } = field.texture, start = now
    for (let next = now; field.texture.version === version; ) {
      now = next += frame
      field.update(eye)
    }
    field.texture.dispose()
    return now - start
  }
  try {
    const quick = redraw(16)
    expect(quick).toBeGreaterThan(160)
    expect(redraw(125)).toBeLessThan(quick + 125)
  } finally {
    sunlight.copy(saved)
  }
})

it('shades the ground beside loose stones, and draws again only the plots where they changed', () => {
  const saved = sunlight.clone(), field = shadeField(() => {}, () => [])
  const { data, width } = field.texture.image, step = shadeSpan / width, eye = new T.Vector3(40, 0, 60)
  const at = (x: number, z: number) => data![2 * (Math.floor(z / step) * width + Math.floor(x / step))]
  const settle = () => { let n = 0; do { field.update(eye); n++ } while (field.pending() && n < 200) }
  try {
    sunlight.set(-1, 0.6, 0).normalize()
    settle()
    // The game knows its rocks for 160 m about, less than a whole plot.
    const stone = { x: 80, z: 72, w: 2, d: 2, h: 2 }, known = 160
    expect(known).toBeLessThan(plotSize)
    castStones('test', eye, [stone], known)
    settle()
    expect(at(82, 72)).toBeLessThan(120)
    expect(at(92, 72)).toBe(255)
    const version = field.texture.version
    eye.x += 60
    castStones('test', eye, [stone], known)
    settle()
    expect(field.texture.version).toBe(version)
    // Out of sight it keeps its shadow. Only a look at the bare ground takes it away.
    eye.x += 400
    castStones('test', eye, [], known)
    settle()
    expect(at(82, 72)).toBeLessThan(120)
    eye.x -= 400
    castStones('test', eye, [], known)
    settle()
    expect(at(82, 72)).toBe(255)
  } finally {
    sunlight.copy(saved)
    field.texture.dispose()
  }
})

it('keeps overhead shelter stationary as beams turn, combines crowns and releases both channels', () => {
  const sun = sunlight.clone()
  const crowns = [{ x: -1, z: 12, width: 7, h: 17 }]
  const field = shadeField(() => {}, (x, z) => x === -1 && z === 0 ? crowns : [])
  const eye = new T.Vector3()
  const { data, width } = field.texture.image
  const visibility = (i: number) => data![2 * (8 * width + i) + 1]
  try {
    sunlight.set(-1, .5, 0).normalize()
    field.update(eye)
    const single = visibility(0)
    expect(single).toBeLessThan(150)
    expect(visibility(2)).toBeGreaterThan(single)
    expect(visibility(9)).toBe(255)
    expect(data![2 * (8 * width + 9)]).toBeLessThan(255)
    sunlight.set(0, .5, 1).normalize()
    field.update(eye)
    expect(visibility(0)).toBe(single)
    expect(data![2 * (8 * width + 9)]).toBe(255)
    crowns.push({ x: -.5, z: 14, width: 6, h: 15 })
    sunlight.set(0, 1, 0)
    field.update(eye)
    expect(visibility(0)).toBeLessThan(single)
    field.update(eye.set(8 * plotSize, 0, 0))
    expect(visibility(0)).toBe(255)
  } finally {
    sunlight.copy(sun)
    field.texture.dispose()
  }
})

it('casts a building’s shadow down-sun, darkens the ground under it, and follows a change', () => {
  const saved = sunlight.clone(), field = shadeField(() => {}, () => [])
  const { data, width } = field.texture.image, step = shadeSpan / width
  const at = (x: number, z: number) => [0, 1].map((c) => data![2 * (Math.floor(z / step) * width + Math.floor(x / step)) + c])
  const eye = new T.Vector3()
  try {
    // Ten degrees up in the west: a 5 m wall throws its shadow about 28 m east.
    sunlight.set(-Math.cos(0.1745), Math.sin(0.1745), 0).normalize()
    castShade('test', [{ x: 40, z: 60, w: 8, d: 12, h: 5 }])
    field.update(eye)
    expect(at(65, 60)[0]).toBeLessThan(80)
    expect(at(80, 60)[0]).toBe(255)
    expect(at(30, 60)[0]).toBe(255)
    expect(at(65, 72)[0]).toBe(255)
    expect(at(40, 60)[1]).toBeLessThan(60)
    expect(at(65, 60)[1]).toBe(255)
    // Turned a quarter, its long side faces the sun no more.
    castShade('test', [{ x: 40, z: 60, w: 12, d: 8, h: 5, yaw: Math.PI / 2 }])
    field.update(eye)
    expect(at(65, 65)[0]).toBeLessThan(80)
    castShade('test', [])
    field.update(eye)
    expect(at(65, 60)).toEqual([255, 255])
  } finally {
    castShade('test', [])
    sunlight.copy(saved)
    field.texture.dispose()
  }
})

it('keeps the crown footprint when the sun crosses the meridian or moves overhead', () => {
  const saved = sunlight.clone()
  const tree = { x: 96, z: 96, h: 15, width: 9 }
  const field = shadeField(() => {}, (x, z) => x === 0 && z === 0 ? [tree] : [])
  function shade(x: number, z: number) {
    sunlight.set(x, .5, z).normalize()
    field.update(new T.Vector3())
    const { data, width } = field.texture.image
    let sum = 0
    for (let j = 0; j < 128; j++)
      for (let i = 0; i < 128; i++) sum += 255 - data![2 * (j * width + i)]
    return sum
  }
  try {
    const east = shade(1, 0), south = shade(0, 1)
    expect(east).toBeGreaterThan(10000)
    expect(south).toBe(east)
    const diagonal = shade(Math.SQRT1_2, Math.SQRT1_2)
    expect(Math.abs(diagonal / east - 1)).toBeLessThan(.08)
    const overhead = shade(0, 0)
    expect(overhead).toBeGreaterThan(3000)
    expect(overhead).toBeLessThan(south)
  } finally {
    sunlight.copy(saved)
    field.texture.dispose()
  }
})

it('limits the length of a low-sun tree stamp without raising the terrain light', () => {
  const saved = sunlight.clone()
  const tree = { x: 6, z: 12, h: 8, width: 5 }
  const field = shadeField(() => {}, (x, z) => x === 0 && z === 0 ? [tree] : [])
  try {
    sunlight.set(-1, .059, 0).normalize()
    field.update(new T.Vector3())
    const { data, width } = field.texture.image
    // At 1.5 m per pixel, the 8 m tree casts about 50 m of shade, not 136 m.
    expect(data![2 * (8 * width + 20)]).toBeLessThan(255)
    expect(data![2 * (8 * width + 60)]).toBe(255)
    expect(sunlight.y).toBeCloseTo(.059, 3)
  } finally {
    sunlight.copy(saved)
    field.texture.dispose()
  }
})

it('keeps rocks, scrub and woody debris deterministic and off the landing roll', () => {
  for (const [x, z] of [
    [384, -1152],
    [-64, -256],
    [0, -2560],
  ]) {
    const g = groundBatch(x, z, 128)!
    const p = g.getAttribute('position')
    expect(p.count).toBeGreaterThan(20)
    expect(groundBatch(x, z, 128)!.getAttribute('position').array).toEqual(p.array)
    for (let i = 0; i < p.count; i++) {
      if (strips.some((s) => stripDistance(s, p.getX(i), p.getZ(i)) < 0))
        throw Error('obstructed strip')
    }
    g.dispose()
  }
})

it('filters grit and litter independently, with no tilt in the distant mip', () => {
  const map = groundRelief()
  const { data, width, height, depth } = map.image
  if (!data) throw Error('Missing ground texture')
  expect(depth).toBe(6)
  expect(data.byteLength).toBeLessThanOrEqual(24 * 1024 * 1024)
  expect(map.generateMipmaps).toBe(true)
  expect(map.minFilter).toBe(T.LinearMipmapLinearFilter)
  expect([map.wrapS, map.wrapT]).toEqual([T.RepeatWrapping, T.RepeatWrapping])
  const count = width * height
  const layers = [0, 1].map((layer) => {
    let dx = 0, dz = 0, relief = 0, tint = 0
    for (let i = layer * count * 4; i < (layer + 1) * count * 4; i += 4) {
      dx += data[i] - 127.5
      dz += data[i + 1] - 127.5
      relief += (data[i] - 127.5) ** 2 + (data[i + 1] - 127.5) ** 2
      tint += data[i + 3]
    }
    expect(Math.abs(dx / count)).toBeLessThan(1)
    expect(Math.abs(dz / count)).toBeLessThan(1)
    return { relief, tint }
  })
  // The plants hand over to a flat half grey, so they fade without a change of brightness.
  for (let layer = 2; layer < depth; layer++) {
    const sum = [0, 0, 0]
    for (let i = layer * count * 4; i < (layer + 1) * count * 4; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c]
    for (const s of sum) expect(Math.abs(s / count - 127.5)).toBeLessThan(2)
  }
  const [litter, gravel] = layers
  expect(litter.relief).toBeGreaterThan(0)
  expect(gravel.relief).toBeGreaterThan(litter.relief)
  expect(litter.tint).toBeGreaterThan(gravel.tint)
  map.dispose()
})

// Plots found on whatever land is shipped. Micro pieces say what a plot holds.
const holds = (kind: string, least = 12) => (left: number, top: number) => {
  // Look first at what grows there. Building a plot to find out is slow.
  const eco = ecology(left + 64, top + 64)
  if (kind === 'root' && !(eco && eco.canopy > 0.5)) return false
  const pieces: MicroPiece[] = []
  groundBatch(left, top, 128, pieces)?.dispose()
  return pieces.filter(p => p.kind === kind).length > least
}
const logs = (left: number, top: number) => {
  const g = groundBatch(left, top, 128)
  if (!g) return false
  const uv = g.getAttribute('uv')
  let wood = 0
  for (let i = 0; i < uv.count; i++) if (uv.getX(i) === -2) wood++
  g.dispose()
  return wood > 60
}

describe('surveyed ground props', () => {
  
  it('protects the entire prop radius at the sides and ends of the Needle Pass approach', () => {
    const strip = strips.find(s => s.name === 'Needle Pass')!
    const clear = (across: number, along: number, radius: number) => {
      const { x, z } = localPoint(strip, across, along)
      return clearFootprint(x, z, radius)
    }
    // The side is ragged and lies somewhere between the strip and 62 m out.
    let edge = 0
    for (let at = localPoint(strip, 0, -400); approach(at.x, at.z); at = localPoint(strip, edge, -400)) edge += 0.1
    expect(edge).toBeGreaterThan(11)
    expect(edge).toBeLessThan(62)
    expect(clear(edge + 0.3, -400, 2)).toBe(false)
    expect(clear(63, -400, 0.5)).toBe(true)
    expect(clear(0, -strip.length / 2 - 441, 0.5)).toBe(true)
    expect(clear(0, -strip.length / 2 - 441, 2)).toBe(false)
  })

  it('leaves room for the Loon Lake pier beyond the approach', () => {
    const lodge = strips.find(s => s.type === 'lodge')!
    const { x, z } = localPoint(lodge, 100, 24)
    if (inland(x, z) || !dryVertex(x, z)) return
    expect(clearFootprint(x, z, 2)).toBe(false)
  })

  it('excludes the collision footprints of every settlement, including the Tamarack store', () => {
    for (const s of strips) {
      const shell = new Yard(s, [])
      camp(shell, new Yard(s, shell.obstacles), [])
      expect(shell.obstacles.length).toBeGreaterThan(0)
      for (const o of shell.obstacles)
        for (const x of [o.x - o.w / 2, o.x + o.w / 2])
          for (const z of [o.z - o.d / 2, o.z + o.d / 2])
            if (clearFootprint(x, z, 0)) throw Error(`unprotected ${s.name} yard at ${x}, ${z}`)
    }
  })

  it('keeps shoreline turf and rocks clear of supply docks', ({ skip }) => {
    // A field gets a dock only where the shore falls away steeply enough.
    const deck = strips.map(s => {
      const shell = new Yard(s, [])
      camp(shell, new Yard(s, shell.obstacles), [])
      return shell.obstacles.filter(o => Math.abs(o.h - 0.37) < 0.01)
    }).find(d => d.length)
    if (!deck) return skip('No field on this land has a shore steep enough for a dock')
    const minX = Math.min(...deck.map(o => o.x - o.w / 2))
    const maxX = Math.max(...deck.map(o => o.x + o.w / 2))
    const minZ = Math.min(...deck.map(o => o.z - o.d / 2))
    const maxZ = Math.max(...deck.map(o => o.z + o.d / 2))
    const left = Math.floor(minX / 128) * 128
    const top = Math.floor(minZ / 128) * 128
    for (let gx = left; gx <= maxX; gx += 128)
      for (let gz = top; gz <= maxZ; gz += 128) {
        const g = groundBatch(gx, gz, 128)
        if (!g) continue
        const p = g.getAttribute('position')
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
          if (x >= minX && x <= maxX && z >= minZ && z <= maxZ)
            expect(y, `turf/rock inside the dock at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBeLessThan(deck[0].y)
        }
        g.dispose()
      }
  })

  it('keeps brush cards and close-range flora clear of Tamarack supply shelters', () => {
    const village = strips.find(s => s.type === 'village')!
    const shell = new Yard(village, [])
    supplies(shell, new Yard(village, shell.obstacles))
    expect(shell.obstacles.length).toBeGreaterThan(0)
    const minX = Math.min(...shell.obstacles.map(o => o.x - o.w / 2))
    const maxX = Math.max(...shell.obstacles.map(o => o.x + o.w / 2))
    const minZ = Math.min(...shell.obstacles.map(o => o.z - o.d / 2))
    const maxZ = Math.max(...shell.obstacles.map(o => o.z + o.d / 2))
    const inside = (x: number, z: number) =>
      shell.obstacles.some(o => Math.abs(x - o.x) <= o.w / 2 && Math.abs(z - o.z) <= o.d / 2)
    // 1. Check groundBatch brush cards & props across every plot covering Tamarack supply shelters.
    for (let gx = Math.floor(minX / 128) * 128; gx <= maxX; gx += 128)
      for (let gz = Math.floor(minZ / 128) * 128; gz <= maxZ; gz += 128) {
        const g = groundBatch(gx, gz, 128)
        if (!g) continue
        const p = g.getAttribute('position')
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), z = p.getZ(i)
          expect(inside(x, z), `groundBatch vertex inside Tamarack shelter at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(false)
        }
        g.dispose()
      }
    // 2. Check close-range groundPlots flora (grass, shrubs, fallen logs, river brush) around each shelter.
    const { cover, log } = groundModels()
    const material = new T.MeshBasicMaterial()
    const batch = (geometry: T.BufferGeometry) => new T.InstancedMesh(geometry, material, capacity)
    const plants = cover.map(batch)
    const logs = batch(log), alder = batch(cover[0]), willow = batch(cover[0])
    const meshes = [...plants, logs, alder, willow]
    const scatter = groundPlots(altitude, plants, logs, alder, willow)
    const mat = new T.Matrix4(), v = new T.Vector3()
    for (const o of shell.obstacles) {
      for (const m of meshes) m.count = 0
      scatter(new T.Vector3(o.x, altitude(o.x, o.z) + 1.7, o.z))
      for (const m of meshes) {
        const p = m.geometry.getAttribute('position')
        for (let i = 0; i < m.count; i++) {
          m.getMatrixAt(i, mat)
          for (let j = 0; j < p.count; j++) {
            v.fromBufferAttribute(p, j).applyMatrix4(mat)
            expect(inside(v.x, v.z), `close-range flora vertex inside Tamarack shelter at (${v.x.toFixed(2)}, ${v.z.toFixed(2)})`).toBe(false)
          }
        }
      }
    }
    material.dispose()
    for (const g of [...cover, log]) g.dispose()
  })

  function fineMeshY(x: number, z: number) {
    const x0 = Math.floor(x / 2) * 2, z0 = Math.floor(z / 2) * 2
    const u = (x - x0) / 2, v = (z - z0) / 2
    const h00 = altitude(x0, z0), h11 = altitude(x0 + 2, z0 + 2)
    return u <= v
      ? h00 + (altitude(x0, z0 + 2) - h00) * v + (h11 - altitude(x0, z0 + 2)) * u
      : h00 + (altitude(x0 + 2, z0) - h00) * u + (h11 - altitude(x0 + 2, z0)) * v
  }

  it('seats driftwood stations, attaches branches and winds the broken ends outward', () => {
    const [left, top] = plot(logs)
    const g = groundBatch(left, top, 128)!
    const p = g.getAttribute('position'), uv = g.getAttribute('uv'), index = g.index!.array
    const point = (i: number) => new T.Vector3().fromBufferAttribute(p, i)
    let trunks = 0, branches = 0, faces = 0
    const caps = new Map<number, T.Vector3>()
    const stem: T.Line3[] = []
    for (let i = 0; i < p.count; i++) {
      if (uv.getX(i) !== -2) continue
      // The longitudinal coordinate is constant around each station.
      let sides = 1
      while (uv.getX(i + sides) === -2) sides++
      let end = i
      while (end < p.count && uv.getX(end) > -18) end += sides
      const tip = end + sides + 1
      expect(uv.getX(end)).toBe(-20)
      expect(uv.getX(tip)).toBe(-20)
      const axis = point(tip).sub(point(end)).setY(0)
      if (axis.length() >= 2.99) {
        trunks++
        stem.length = 0
        let last: T.Vector3 | undefined
        for (let j = i; j < end; j += sides) {
          const ring = Array.from({ length: sides }, (_, k) => point(j + k))
          const gaps = ring.map(v => v.y - fineMeshY(v.x, v.z))
          expect(Math.min(...gaps), `floating ring at vertex ${j}`).toBeLessThan(0)
          expect(Math.max(...gaps), `buried ring at vertex ${j}`).toBeGreaterThan(0)
          const center = ring.reduce((sum, v) => sum.add(v), new T.Vector3()).divideScalar(sides)
          if (last) stem.push(new T.Line3(last, center))
          last = center
        }
        expect(stem.length).toBeGreaterThanOrEqual(3)
      } else {
        branches++
        const base = point(end)
        const distance = stem.map(line => line.closestPointToPoint(base, true, new T.Vector3()).distanceTo(base))
        expect(Math.min(...distance)).toBeLessThan(.04)
      }
      caps.set(end, axis.normalize().clone().negate())
      caps.set(tip, axis)
      faces += 2 * sides
      i = tip + sides
    }
    for (let k = 0; k < index.length; k += 3) {
      const axis = caps.get(index[k])
      if (!axis) continue
      const face = new T.Triangle(point(index[k]), point(index[k + 1]), point(index[k + 2]))
      // A snapped end is not planar. Its individual chips still face out.
      expect(face.getNormal(new T.Vector3()).dot(axis)).toBeGreaterThan(.5)
      faces--
    }
    expect(faces).toBe(0)
    expect(trunks).toBeGreaterThan(0)
    expect(branches).toBeGreaterThan(0)
    g.dispose()
  })

  // Micro-terrain pieces carry their own vertex and triangle ranges in the
  // real plot batch, so each check reads the buffer the GPU receives.
  function micro(left: number, top: number) {
    const pieces: MicroPiece[] = []
    const g = groundBatch(left, top, 128, pieces) ?? new T.BufferGeometry().setIndex([])
      .setAttribute('position', new T.Float32BufferAttribute([], 3))
    const p = g.getAttribute('position'), color = g.getAttribute('color'), index = g.index!.array
    const point = (i: number) => new T.Vector3().fromBufferAttribute(p, i)
    return { g, p, color, index, pieces, point }
  }

  it.each(['cobble', 'shingle', 'root'] as const)('seats outward-wound %s on the 2 m mesh', kind => {
    const kinds = [kind]
    const [left, top] = plot(holds(kind))
    const { g, p, color, index, pieces, point } = micro(left, top)
    // One existing 16-bit batch: no new draw call, and the clusters stop at
    // the brush reserve.
    expect(index).toBeInstanceOf(Uint16Array)
    expect(p.count).toBeLessThanOrEqual(65535)
    for (const kind of kinds) expect(pieces.filter(q => q.kind === kind).length, kind).toBeGreaterThan(8)
    const last = pieces[pieces.length - 1]
    expect(last.vertices[1]).toBeLessThanOrEqual(54000)
    expect(last.triangles[1] * 3).toBeLessThanOrEqual(72000)
    function edgeCrossings(a: T.Vector3, b: T.Vector3) {
      const ts = [0, 0.25, 0.5, 0.75, 1]
      const dx = b.x - a.x, dz = b.z - a.z
      const add = (start: number, delta: number) => {
        if (!delta) return
        const lo = Math.floor(Math.min(start, start + delta) / 2) + 1
        const hi = Math.ceil(Math.max(start, start + delta) / 2) - 1
        for (let m = lo; m <= hi; m++) {
          const t = (2 * m - start) / delta
          if (t > 0 && t < 1) ts.push(t)
        }
      }
      add(a.x, dx)
      add(a.z, dz)
      add(a.x - a.z, dx - dz)
      return ts
    }
    const cellTri = (x: number, z: number) => {
      const x0 = Math.floor(x / 2) * 2, z0 = Math.floor(z / 2) * 2
      return `${x0},${z0},${x - x0 <= z - z0 ? 0 : 1}`
    }
    let planarMounds = 0
    for (const piece of pieces) {
      const [v0, v1] = piece.vertices
      const mound = piece.kind === 'root'
      for (let i = v0; i < v1; i++) {
        const x = p.getX(i), z = p.getZ(i)
        expect(clearFootprint(x, z, 0), `${piece.kind} vertex in a clearance at ${x}, ${z}`).toBe(true)
        expect(dryVertex(x, z)).toBe(true)
        if (mound) expect(dryPlant(x, z), `wet ${piece.kind} at ${x}, ${z}`).toBe(true)
      }
      // The visible foot never floats over a 2 m triangle, along its edges and
      // exact grid/diagonal crossings as well as at its corners.
      for (let k = 0; k < piece.rim.length; k++) {
        const a = point(piece.rim[k]), b = point(piece.rim[(k + 1) % piece.rim.length])
        for (const t of edgeCrossings(a, b)) {
          const q = a.clone().lerp(b, t)
          expect(q.y, `floating ${piece.kind} rim at ${q.x}, ${q.z}`).toBeLessThanOrEqual(fineMeshY(q.x, q.z))
        }
      }
      const sink = mound ? 0.04 : 0.03
      for (const i of piece.skirt) {
        const v = point(i)
        expect(v.y, `shallow ${piece.kind} skirt at ${v.x}, ${v.z}`).toBeLessThanOrEqual(fineMeshY(v.x, v.z) - sink)
        expect(v.y).toBeLessThan(altitude(v.x, v.z) - sink)
      }
      // Cobble and shingle pieces emit buried bottom edges as consecutive pairs
      // in skirt; verify their interiors stay below the 2 m mesh too.
      if (!mound) {
        for (let k = 0; k < piece.skirt.length; k += 2) {
          const a = point(piece.skirt[k]), b = point(piece.skirt[k + 1])
          for (const t of edgeCrossings(a, b)) {
            const q = a.clone().lerp(b, t)
            expect(q.y, `shallow ${piece.kind} skirt edge at ${q.x}, ${q.z}`)
              .toBeLessThanOrEqual(fineMeshY(q.x, q.z) - sink)
          }
        }
      }
      expect(piece.skirt.length).toBeGreaterThan(0)
      // Every face has area and winds away from the buried centre. Compare
      // heights above the 2 m mesh, a unit-determinant map that keeps each
      // face's orientation while flattening the bank or bench it sits on.
      const flat = (v: T.Vector3) => v.setY(v.y - fineMeshY(v.x, v.z))
      const centre = flat(new T.Vector3(piece.x, piece.y, piece.z))
      for (let t = piece.triangles[0]; t < piece.triangles[1]; t++) {
        const corners = [index[3 * t], index[3 * t + 1], index[3 * t + 2]]
        for (const i of corners) expect(i >= v0 && i < v1).toBe(true)
        const [a, b, c] = corners.map(point)
        const area = b.clone().sub(a).cross(c.clone().sub(a)).length()
        expect(area, `degenerate ${piece.kind} face`).toBeGreaterThan(1e-7)
        const [fa, fb, fc] = [a, b, c].map(flat)
        const normal = fb.clone().sub(fa).cross(fc.clone().sub(fa))
        const mid = fa.clone().add(fb).add(fc).divideScalar(3).sub(centre)
        expect(normal.dot(mid), `inverted ${piece.kind} face ${t}`).toBeGreaterThan(0)
      }
      if (!mound) continue
      // 8-22 cm tall, 0.44-1.2 m across at the visible terrain intersection,
      // with bounded 1.5 cm rim burial on planar terrain and a dark peat skirt.
      const apex = point(v0)
      const height = apex.y - fineMeshY(apex.x, apex.z)
      expect(height).toBeGreaterThan(0.08)
      expect(height).toBeLessThan(0.225)
      const rimPts = piece.rim.map(point)
      const planar = new Set(rimPts.map(v => cellTri(v.x, v.z))).size === 1
      if (planar) {
        planarMounds++
        for (const v of rimPts) {
          const burial = fineMeshY(v.x, v.z) - v.y
          expect(burial, `over-buried planar ${piece.kind} rim at ${v.x}, ${v.z}`).toBeGreaterThan(0.014)
          expect(burial, `over-buried planar ${piece.kind} rim at ${v.x}, ${v.z}`).toBeLessThan(0.016)
        }
      }
      const n = piece.rim.length
      const exposed = piece.rim.map((rimIdx, k) => {
        const flank = point(v0 + 1 + n + k), foot = point(rimIdx)
        let lo = 0, hi = 1
        for (let iter = 0; iter < 18; iter++) {
          const mid = 0.5 * (lo + hi)
          const x = flank.x + (foot.x - flank.x) * mid
          const y = flank.y + (foot.y - flank.y) * mid
          const z = flank.z + (foot.z - flank.z) * mid
          if (y > fineMeshY(x, z)) lo = mid
          else hi = mid
        }
        const t = 0.5 * (lo + hi)
        return [flank.x + (foot.x - flank.x) * t, flank.z + (foot.z - flank.z) * t] as const
      })
      let span = 0
      for (const [ax, az] of exposed)
        for (const [bx, bz] of exposed) span = Math.max(span, Math.hypot(ax - bx, az - bz))
      expect(span, `narrow exposed ${piece.kind} at ${piece.x}, ${piece.z}`).toBeGreaterThan(0.42)
      expect(span).toBeLessThanOrEqual(1.25)
      const light = (i: number) => color.getX(i) + color.getY(i) + color.getZ(i)
      for (const i of piece.skirt) expect(light(i)).toBeLessThan(0.65 * light(v0))
      // Moss, sedge, lichen and peat: never grey-blue against the terrain.
      for (let i = v0; i < v1; i++) expect(color.getY(i)).toBeGreaterThanOrEqual(color.getZ(i))
    }
    if (left === -4096 && top === 8320) expect(planarMounds).toBeGreaterThan(8)
    g.dispose()
  }, 180000)

  it('keeps micro-terrain off all ten approaches, yards, fuel shelters and fresh water', () => {
    const obstacles = strips.flatMap(s => {
      const shell = new Yard(s, [])
      camp(shell, new Yard(s, shell.obstacles), [])
      return shell.obstacles
    })
    const plots = new Set<string>()
    for (const strip of strips) {
      // The approach envelope and a plot either side of it.
      for (let along = -strip.length / 2 - 600; along <= strip.length / 2 + 600; along += 64)
        for (const across of [-180, -60, 0, 60, 180]) {
          const { x, z } = localPoint(strip, across, along)
          plots.add(`${Math.floor(x / 128) * 128},${Math.floor(z / 128) * 128}`)
        }
    }
    // Tamarack store and the stream and lake plots.
    for (const plot of ['384,8576', '13312,-14080', '-11040,-4700']) plots.add(plot)
    let pieces = 0, nearApproach = 0, nearWater = 0
    for (const plot of plots) {
      const [left, top] = plot.split(',').map(Number)
      const { g, p, pieces: found } = micro(left, top)
      for (const piece of found) {
        pieces++
        if (approach(piece.x, piece.z, 40)) nearApproach++
        for (let i = piece.vertices[0]; i < piece.vertices[1]; i++) {
          const x = p.getX(i), z = p.getZ(i)
          if (approach(x, z) || nearSupply(x, z)) throw Error(`${piece.kind} in approach or supply at ${x}, ${z}`)
          if (bank(x, z) <= 0 || inland(x, z) > 0 || freshwaterKind(x, z) || signedInland(x, z) >= 0)
            throw Error(`${piece.kind} in water at ${x}, ${z}`)
          for (const o of obstacles)
            if (Math.abs(x - o.x) <= o.w / 2 && Math.abs(z - o.z) <= o.d / 2)
              throw Error(`${piece.kind} inside a settlement box at ${x}, ${z}`)
        }
        if (freshwaterKind(piece.x + 20, piece.z) || freshwaterKind(piece.x - 20, piece.z) ||
            freshwaterKind(piece.x, piece.z + 20) || freshwaterKind(piece.x, piece.z - 20)) nearWater++
      }
      g.dispose()
    }
    // Clusters reach the edges of both the approach and the fresh water.
    expect(pieces).toBeGreaterThan(100)
    expect(nearApproach).toBeGreaterThan(0)
    expect(nearWater).toBeGreaterThan(0)
  }, 180000)

  function check(left: number, top: number, minFeet = 100) {
    const g = groundBatch(left, top, 128)!
    const p = g.getAttribute('position'), uv = g.getAttribute('uv'), color = g.getAttribute('color')
    const index = g.index!.array
    expect(p.count).toBeLessThan(65536)
    expect(index.length / 3).toBeLessThanOrEqual(32000)
    const light = (i: number) => color.getX(i) + color.getY(i) + color.getZ(i)
    let feet = 0, drift = 0
    // Shore stones and roots may stand in the shallows, but not beyond.
    function dry(x: number, z: number) {
      if (bank(x, z) <= 0 || inland(x, z) > wade + 0.3) throw Error(`wet footprint at ${x}, ${z}`)
      if (approach(x, z) || apron(x, z) < 4 || strips.some(s => stripDistance(s, x, z) < 8))
        throw Error(`obstructed landing area at ${x}, ${z}`)
    }
    for (let i = 0; i < p.count; i++) {
      if (uv.getX(i) > 0) continue // atlas brush cards
      const x = p.getX(i), z = p.getZ(i)
      dry(x, z)
      const height = p.getY(i) - altitude(x, z)
      // Fractured stones are closed shapes with their lower half in the soil.
      if (uv.getX(i) === -1 && uv.getY(i) > 0 && height < -0.05) feet++
    }
    // Walk triangles, including odd-sided lids. Test interiors as well as
    // the emitted vertices so long trunks cannot bridge a narrow creek.
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k + 1], c = index[k + 2]
      if (uv.getX(a) > 0) continue
      dry((p.getX(a) + p.getX(b) + p.getX(c)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3)
      // A bark coordinate below -5 means more than three metres
      // from the butt. Exclude end grain and count pale bar timbers.
      if (uv.getX(a) < -5 && uv.getX(a) > -18 && color.getX(a) > .3 &&
          bank(p.getX(a), p.getZ(a)) > 12) drift++
      // Only the buried quads have an occluded first edge. Compare the
      // pair so a shadowed joint or a sun-facing cobble cannot mask a foot.
      const d = index[k + 5]
      if (b !== a + 1 || c !== a + 2 || index[k + 3] !== a || index[k + 4] !== c || d !== a + 3 ||
          light(a) + light(b) >= 0.35 * (light(c) + light(d))) continue
      for (const i of [a, b]) {
        const x = p.getX(i), z = p.getZ(i)
        if (p.getY(i) >= altitude(x, z) - 0.05) throw Error(`floating skirt at ${x}, ${z}`)
        feet++
      }
    }
    expect(feet).toBeGreaterThan(minFeet)
    g.dispose()
    return { drift }
  }

  it('keeps the Tamarack store and Needle Pass approach clear', () => {
    const village = strips.find(s => s.type === 'village')!
    const [left, top] = ground((_x, _z, y, rise) => y > 5 && rise < 0.3, 0.5, village)
    check(left, top)
  })

  it('grounds the complete rock and driftwood batches on surveyed slopes, bars and coasts', () => {
    for (const [left, top] of [
      ground((_x, _z, y, rise) => y > 100 && rise > 0.3 && rise < 0.6),
      ground((_x, _z, y, rise) => y > 5 && y < 60 && rise < 0.1),
      ground((x, z) => bank(x, z) < 60, 0.3),
    ]) check(left, top, -1)
  }, 60000)
})
