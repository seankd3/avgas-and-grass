import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { expect, it } from 'vitest'
import { altitude, approach, bank, random, setCloseRelief, surveyAltitude } from '../../land'
import { ecology, inland } from '../../worldsim'
import { canCompile, validate } from '../../../tests/shaderProbe'
import { patch, patchIndices } from '../patch'
import { granite, layered, lava, metamorphic, rockKind, type Rock as Kind } from './bedrock'
import { heldBlock, heldShapes, brokenStone, fracturedRock, large, rest, shapes, shapesHere } from './fracture'
import { rockField, rockMaterial, packPlot, rockPlot, runout, type Rock, seenTo, shedOn, unpackPlot, wallPieces } from './rocks'

const each = [layered, granite, metamorphic, lava]

/** High ground of each kind, as the corner of a 16 m plot. */
const country: Record<Kind, [number, number][]> = { 0: [], 1: [], 2: [], 3: [] }
for (let i = -1330; i < 1330; i += 7) for (let j = -1330; j < 1330; j += 7) {
  const x = i * 16 + 8, z = j * 16 + 8, k = rockKind(x, z)
  if (altitude(x, z) > 260) country[k].push([i, j])
}
/** The rocks of plots spread over all the high ground of one kind. */
function gather(kind: Kind, plots: number) {
  const sites = country[kind], rocks: Rock[] = []
  for (let k = 0; k < Math.min(plots, sites.length); k++)
    rocks.push(...rockPlot(...sites[Math.floor((k * sites.length) / Math.min(plots, sites.length))], false))
  return rocks.filter(r => r.kind === kind)
}

function measure(kind: Kind, shape: number) {
  const g = fracturedRock(kind, shape, 7), p = g.getAttribute('position')
  g.computeBoundingBox()
  const size = g.boundingBox!.getSize(new T.Vector3())
  const [a, b, c] = Array.from({ length: 3 }, () => new T.Vector3())
  let volume = 0
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2)
    volume += a.dot(b.cross(c)) / 6
  }
  return { flat: (2 * size.y) / (size.x + size.z), blocky: volume / (size.x * size.y * size.z), long: size.x / size.z }
}

it('breaks each kind of rock its own way', () => {
  const of = each.map(kind => Array.from({ length: shapes }, (_, s) => measure(kind, s)))
  // Beds make slabs, joints make blocks, cleavage makes wedges, cooling makes columns.
  for (const m of of[layered]) expect(m.flat).toBeLessThan(0.52)
  for (const m of of[granite]) {
    expect(m.flat).toBeGreaterThan(0.55)
    expect(m.blocky).toBeGreaterThan(0.5)
  }
  // Blocks, but no set of dice.
  const spread = (n: number[]) => Math.max(...n) - Math.min(...n)
  expect(spread(of[granite].map(m => m.long)) + spread(of[granite].map(m => m.flat))).toBeGreaterThan(0.4)
  expect(Math.max(...of[granite].map(m => m.blocky))).toBeLessThan(0.68)
  for (const m of of[metamorphic]) {
    expect(m.flat).toBeGreaterThan(0.54)
    expect(m.flat).toBeLessThan(0.78)
    expect(m.blocky).toBeLessThan(0.52)
  }
  for (const m of of[lava].slice(0, 3)) {
    expect(m.long).toBeGreaterThan(1.5)
    expect(m.blocky).toBeGreaterThan(0.54)
  }
})

it('frees granite in blocks the width of its joints', () => {
  const wide = (kind: Kind) => {
    const rocks = gather(kind, 500).filter(r => r.size < 4)
    return rocks.filter(r => r.size >= 1).length / rocks.length
  }
  expect(wide(granite)).toBeGreaterThan(1.6 * wide(layered))
})

// The highest drawn triangle over a point, from the mesh laid under the eye.
type Tile = { p: ArrayLike<number>; box: T.Box3; plain: boolean }
const tiles = new Map<string, Tile>()
function tileAt(i: number, j: number) {
  const key = `${i},${j}`
  let tile = tiles.get(key)
  if (!tile) {
    const p = patch(i * 4, j * 4, 4).getAttribute('position').array
    const box = new T.Box3(), at = new T.Vector3()
    let plain = true
    for (let k = 0; k < 17 * 17; k++) {
      box.expandByPoint(at.fromArray(p, k * 3))
      if (at.x !== Math.fround(i * 4 + (k % 17) * 0.25) || at.z !== Math.fround(j * 4 + Math.floor(k / 17) * 0.25)) plain = false
    }
    tiles.set(key, (tile = { p, box, plain }))
  }
  return tile
}
function drawn(x: number, z: number) {
  let top = -Infinity
  const a = Math.floor(x / 4), b = Math.floor(z / 4)
  for (let i = a - 2; i <= a + 2; i++) for (let j = b - 2; j <= b + 2; j++) {
    const { p, box, plain } = tileAt(i, j)
    if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z) continue
    // Where no cliff moved the grid, one cell holds the point. The skirt is hidden.
    const cell = Math.min(15, Math.floor((z - j * 4) * 4)) * 16 + Math.min(15, Math.floor((x - i * 4) * 4))
    for (let t = plain ? cell * 6 : 0; t < (plain ? cell * 6 + 6 : 16 * 16 * 6); t += 3) {
      const [u, v, w] = [patchIndices[t] * 3, patchIndices[t + 1] * 3, patchIndices[t + 2] * 3]
      const area = (p[v] - p[u]) * (p[w + 2] - p[u + 2]) - (p[v + 2] - p[u + 2]) * (p[w] - p[u])
      const f = ((x - p[u]) * (p[w + 2] - p[u + 2]) - (z - p[u + 2]) * (p[w] - p[u])) / area
      const g = ((p[v] - p[u]) * (z - p[u + 2]) - (p[v + 2] - p[u + 2]) * (x - p[u])) / area
      if (f < -1e-3 || g < -1e-3 || f + g > 1.001) continue
      top = Math.max(top, p[u + 1] + f * (p[v + 1] - p[u + 1]) + g * (p[w + 1] - p[u + 1]))
    }
  }
  return top
}

it('rests large rocks of every kind on the ground as drawn, without daylight or burying them', () => {
  // Lava country is nearly all under the sea here, so try every kind on the same slopes.
  const sites = [layered, granite].flatMap(kind => gather(kind, 200)).filter(r => r.size > large)
  expect(sites.length).toBeGreaterThan(60)
  const point = new T.Vector3()
  for (const kind of each) {
    const cuts = Array.from({ length: shapes }, (_, s) => mergeVertices(fracturedRock(kind, s, 7).clone(), 1e-3))
    const edges: number[] = []
    for (let k = 0; k < 16; k++) {
      const { x, z, size } = sites[Math.floor((k * sites.length) / 16)], shape = k % shapes
      const lie = rest(kind, shape, 7, x, z, size, 1, k, 0.3, -0.3)
      if (!lie) continue
      const p = cuts[shape].getAttribute('position'), low = new Array(16).fill(Infinity)
      let crown = -Infinity
      for (let i = 0; i < p.count; i++) {
        // Sides as rest() counts them, or a foot between two would count for the wrong one.
        const side = Math.min(15, Math.floor((Math.atan2(p.getZ(i), p.getX(i)) / (2 * Math.PI) + 0.5) * 16))
        point.fromBufferAttribute(p, i).applyMatrix4(lie.matrix)
        const gap = point.y - drawn(point.x, point.z)
        low[side] = Math.min(low[side], gap)
        crown = Math.max(crown, gap)
      }
      // The side that touches last meets the ground, or lies a little under it where the rock has worked itself in.
      edges.push(Math.max(...low))
      expect(crown).toBeGreaterThan(0.2 * size)
    }
    edges.sort((a, b) => a - b)
    expect(edges.length).toBeGreaterThan(10)
    expect(edges.at(-1)).toBeLessThan(0.03)
    expect(edges[edges.length >> 1]).toBeGreaterThan(-0.35)
  }
})

it('drops the largest rocks at the bottom of a rockfall', () => {
  const near: number[] = [], far: number[] = []
  for (const kind of [layered, granite] as const) for (const { x, z, size } of gather(kind, 2500)) {
    const fall = runout(x, z)
    if (fall < 0.4) near.push(size)
    if (fall > 0.6) far.push(size)
  }
  const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length
  expect(Math.min(near.length, far.length)).toBeGreaterThan(150)
  expect(mean(far)).toBeGreaterThan(1.25 * mean(near))
})

it('never draws more shapes than one kind has, even where kinds meet', () => {
  const contact = (a: Kind, b: Kind) => country[a].find(([i, j]) =>
    [[8, 0], [-8, 0], [0, 8], [0, -8]].some(([u, v]) => rockKind((i + u) * 16 + 8, (j + v) * 16 + 8) === b))!
  const white = { value: new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1) }
  const scene = new T.Scene(), field = rockField(scene, { albedo: white, normal: white })
  const meshes = scene.children as T.InstancedMesh[]
  // Near, far and scree, and beside them the blocks that hold in walls, near and far.
  expect(meshes.length).toBe(3 * shapes + 2 * heldShapes)
  let mixed = 0
  for (const [i, j] of [country[0][900], country[1][900], contact(0, 1), contact(1, 0), contact(2, 0)]) {
    const x = i * 16 + 8, z = j * 16 + 8, eye = new T.Vector3(x, altitude(x, z) + 1.7, z)
    for (let k = 0; k < 4000 && (k === 0 || field.pending()); k++) field(eye)
    const seen = new Set<string>(), shown = new Set<Kind>()
    let wanted = 0
    for (let a = -12; a <= 12; a++) for (let b = -12; b <= 12; b++) if (a * a + b * b <= 11.5 ** 2)
      for (const r of rockPlot(i + a, j + b, false)) {
        expect(r.shape).toBeLessThan(shapesHere(r.x, r.z))
        if (Math.hypot(r.x - eye.x, r.y - eye.y, r.z - eye.z) >= seenTo(r.size)) continue
        wanted++
        shown.add(r.kind)
        seen.add(`${r.kind}:${r.shape}`)
      }
    if (shown.size > 1) mixed++
    expect(seen.size).toBeLessThanOrEqual(shapes)
    // Every one of them found a mesh, beside the boulders farther off and the scree underfoot.
    expect(meshes.reduce((sum, m) => sum + m.count, 0)).toBeGreaterThanOrEqual(wanted)
  }
  expect(mixed).toBeGreaterThan(1)
  field.dispose()
})

it('finds the same boulders far off as it lays up close', () => {
  let boulders = 0
  for (let k = 0; k < 400; k++) {
    const [i, j] = country[1][Math.floor((k * country[1].length) / 400)]
    const all = rockPlot(i, j, false).filter(r => r.size >= 0.9), far = rockPlot(i, j, false, true)
    const key = (r: { x: number; z: number; size: number }) => `${r.x} ${r.z} ${r.size}`
    // The skipped sites are the small ones. A rare large one from a low draw may stay behind.
    expect(all.map(key)).toEqual(expect.arrayContaining(far.map(key)))
    expect(far.length).toBeGreaterThanOrEqual(all.length - 1)
    boulders += far.length
  }
  expect(boulders).toBeGreaterThan(5)
})

it('cuts closed rocks with outward faces and unit normals', () => {
  for (const kind of each) for (let shape = 0; shape < shapes; shape++) for (const detail of [1, 2, 7]) {
    const g = fracturedRock(kind, shape, detail)
    const p = g.getAttribute('position'), n = g.getAttribute('normal')
    const [a, b, c, m] = Array.from({ length: 4 }, () => new T.Vector3())
    let volume = 0
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i)
      b.fromBufferAttribute(p, i + 1)
      c.fromBufferAttribute(p, i + 2)
      volume += a.dot(b.clone().cross(c)) / 6
      m.fromBufferAttribute(n, i)
      expect(m.length()).toBeCloseTo(1, 3)
      expect(m.dot(a)).toBeGreaterThan(0)
    }
    expect(volume).toBeGreaterThan(0.4)
    expect(volume).toBeLessThan(4)
  }
})

it('lays the same dry, seated scree on every visit and keeps it off the approaches', () => {
  let rocks = 0, large = 0
  // Above Spruce Creek, and the walls around the Needle Pass strip.
  for (const [left, top] of [[132, -17], [168, -28], [181, -87], [184, -588], [196, -612]])
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const plot = rockPlot(left + i, top + j, false)
      expect(rockPlot(left + i, top + j, false).map((r) => r.matrix.elements)).toEqual(plot.map((r) => r.matrix.elements))
      for (const { x, z, size, proud } of plot) {
        expect(approach(x, z)).toBe(false)
        expect(bank(x, z)).toBeGreaterThan(0)
        expect(inland(x, z)).toBe(0)
        // The middle stands no higher than half a piece above the ground.
        expect(proud).toBeLessThan(0.9)
        rocks++
        if (size > 1) large++
      }
    }
  expect(rocks).toBeGreaterThan(200)
  expect(large).toBeGreaterThan(3)
})

it('stays put when the close ground is worked out, as the shader already lifts it', () => {
  // A granite boulder field.
  const heights = () => rockPlot(566, -154, false).map(r => r.y)
  const before = heights()
  expect(before.length).toBeGreaterThan(5)
  setCloseRelief(() => 0.7)
  try {
    expect(heights()).toEqual(before)
  } finally {
    setCloseRelief()
  }
})

it('buries the foot of a batched boulder all the way round on a slope', () => {
  const rng = random(31)
  let placed = 0
  for (let k = 0; k < 80; k++) {
    const x = 3100 + rng() * 200, z = -9800 + rng() * 120
    const points: number[][] = []
    const sink = { color: new T.Color(), indices: [] as number[],
      vertex: (u: number, y: number, v: number) => points.push([u, y, v]) - 1 }
    if (!brokenStone(sink, rng, x, z, 0.3 + rng())) continue
    placed++
    const low = new Array(8).fill(Infinity)
    // Along the edges too, as a small piece has few corners.
    const along: number[][] = []
    for (let t = 0; t < sink.indices.length; t += 3) for (let e = 0; e < 3; e++)
      for (const f of [0, 0.25, 0.5, 0.75]) {
        const a = points[sink.indices[t + e]], b = points[sink.indices[t + (e + 1) % 3]]
        along.push(a.map((n, k) => n + (b[k] - n) * f))
      }
    for (const [u, y, v] of along) {
      const sector = Math.floor(((Math.atan2(v - z, u - x) / Math.PI + 1) / 2) * 7.999)
      low[sector] = Math.min(low[sector], y - altitude(u, v))
    }
    for (const gap of low) expect(gap).toBeLessThan(0)
  }
  expect(placed).toBeGreaterThan(20)
})

it.skipIf(!canCompile)('compiles the shader that colours each kind', () => {
  const white = { value: new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1) }
  const material = rockMaterial({ albedo: white, normal: white })
  const { vertexShader, fragmentShader } = T.ShaderLib.lambert
  const shader = { uniforms: {} as Record<string, T.IUniform>, vertexShader, fragmentShader }
  material.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, undefined!)
  const looks = shader.uniforms.rockLooks.value as T.Vector4[]
  // Lava is dark, granite pale. Beds and cleavage leave streaks, granite and lava none.
  expect(looks[lava].x).toBeLessThan(0.6 * looks[layered].x)
  expect(looks[granite].x).toBeGreaterThan(looks[layered].x)
  expect(looks.map(l => l.w > 0)).toEqual([true, false, true, false])
  const defines = '#define USE_INSTANCING\n#define USE_INSTANCING_COLOR\n#define NUM_DIR_LIGHTS 1\n#define NUM_SPOT_LIGHTS 0\n#define NUM_HEMI_LIGHTS 1\n#define NUM_DIR_LIGHT_SHADOWS 0\n'
  validate(shader.vertexShader, defines + 'in mat4 instanceMatrix; in vec3 instanceColor;', 'vert')
  validate(shader.fragmentShader, defines)
})

it.skipIf(!canCompile)('sinks rock into the lasting snow of the land around it, and its shadow with it', () => {
  const white = { value: new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1) }
  const scene = new T.Scene(), land = { cover: white, middle: { value: new T.Vector2() }, snowlineShiftM: { value: 0 } }
  const field = rockField(scene, { albedo: white, normal: white }, land)
  const mesh = scene.children[0] as T.InstancedMesh
  for (const [material, base] of [[mesh.material, T.ShaderLib.lambert], [mesh.customDepthMaterial!, T.ShaderLib.depth]] as const) {
    const shader = { uniforms: {} as Record<string, T.IUniform>, vertexShader: base.vertexShader, fragmentShader: base.fragmentShader }
    ;(material as T.Material).onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, undefined!)
    // The land moves with the player, so both must hold the live maps.
    expect(shader.uniforms.cover).toBe(land.cover)
    expect(shader.uniforms.landMiddle).toBe(land.middle)
    expect(shader.uniforms.snowlineShiftM).toBe(land.snowlineShiftM)
    validate(shader.vertexShader, '#define USE_INSTANCING\n#define USE_INSTANCING_COLOR\nin mat4 instanceMatrix; in vec3 instanceColor;', 'vert')
  }
  field.dispose()
})

it('heaps rubble at the foot of a wall, whatever the soils of the survey say', () => {
  let feet = 0, bare = 0, stones = 0
  for (let i = -620; i < 620 && feet < 60; i += 9) for (let j = -640; j < 200 && feet < 60; j += 9) {
    const x = 16 * i + 8, z = 16 * j + 8
    if (surveyAltitude(x, z) < 240 || shedOn(x, z) < 0.7 || (ecology(x, z)?.scree ?? 1) > 0.1) continue
    if (Math.hypot(surveyAltitude(x + 8, z) - surveyAltitude(x - 8, z), surveyAltitude(x, z + 8) - surveyAltitude(x, z - 8)) / 16 > 0.7) continue
    const n = rockPlot(i, j, false).length
    feet++
    stones += n
    if (!n) bare++
  }
  expect(feet).toBeGreaterThan(20)
  expect(stones / feet).toBeGreaterThan(3)
  expect(bare / feet).toBeLessThan(0.45)
})

it('sets blocks into walls and ledges, half buried, squared to the joints and off everything people use', () => {
  let walls = 0, pieces = 0
  // The walls about Needle Pass.
  for (let i = -640; i < -560; i += 3) for (let j = -620; j < -540; j += 3) {
    const plot = wallPieces(i, j)
    if (!plot.length) continue
    walls++
    pieces += plot.length
    expect(wallPieces(i, j).map(r => r.matrix.elements)).toEqual(plot.map(r => r.matrix.elements))
    for (const r of plot) {
      expect(approach(r.x, r.z)).toBe(false)
      expect(r.shape).toBeLessThan(heldShapes)
      // Never clear of the rock it belongs to: its middle lies in the wall or on the ledge under it.
      let gap = Infinity
      for (let a = 0; a < 6.28; a += 0.5) for (const d of [0, 0.7, 1.6, 3, 4.5, 6]) {
        const u = r.x + d * Math.cos(a), v = r.z + d * Math.sin(a)
        gap = Math.min(gap, Math.hypot(d, Math.max(0, r.y - surveyAltitude(u, v))))
      }
      expect(gap).toBeLessThan(6.5)
    }
  }
  expect(walls).toBeGreaterThan(60)
  expect(pieces / walls).toBeGreaterThan(3)
  expect(pieces / walls).toBeLessThan(26)
})

it('keeps the blocks of a wall flat faced and inside their bounds', () => {
  for (let shape = 0; shape < heldShapes; shape++) {
    const g = heldBlock(shape), p = g.getAttribute('position'), n = g.getAttribute('normal')
    expect(g.boundingSphere!.radius).toBeLessThan(1.3)
    for (let i = 0; i < p.count; i++) expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i) + n.getX(i) + n.getY(i) + n.getZ(i))).toBe(true)
    // Half of it and more faces squarely along one of the three joints.
    let square = 0
    for (let i = 0; i < n.count; i++) if (Math.max(Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))) > 0.99) square++
    expect(square / n.count).toBeGreaterThan(0.5)
    g.dispose()
  }
})

it('hands a plot from thread to thread whole', () => {
  let some = 0
  for (let k = 0; k < 40; k++) {
    const [i, j] = country[1][Math.floor((k * country[1].length) / 40)], plot = [...rockPlot(i, j, false), ...wallPieces(i, j)]
    const back = unpackPlot(packPlot(plot))
    expect(back.length).toBe(plot.length)
    plot.forEach((r, n) => {
      const b = back[n]
      expect([b.kind, b.shape, !!b.fast, !!b.fresh]).toEqual([r.kind, r.shape, !!r.fast, !!r.fresh])
      for (const key of ['x', 'y', 'z', 'size', 'tint', 'proud'] as const) expect(b[key]).toBe(Math.fround(r[key]))
      expect(b.matrix.elements).toEqual(r.matrix.elements.map(Math.fround))
      some++
    })
  }
  expect(some).toBeGreaterThan(50)
})
