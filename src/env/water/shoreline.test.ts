// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { altitude, bank, contactHeight, smooth } from '../../land'
import { seasons } from '../../wilderness/seasons'
import { contact } from '../../wilderness/water'
import { freshwaterKind, inland, region, runoff, seaWander, shoreDistance, signedInland } from '../../worldsim'
import { drawnRuns } from '../parts'
import { lake, nearest, slope, stream as creek } from '../../../tests/spots'
import { cells, row } from '../patch'
import { terrainPatch } from '../perimeter'
import { glacialRiver } from '../river'
import { terrain } from '../terrain'
import { weather } from '../weather'
import { channelGeometry } from './channel'
import { vertexShader, fragmentShader } from './shader'
import { insideBank, mixedShore, refineShore, waterOver } from './shoreline'

it('never lets a stream climb the rock that stands in it', () => {
  let wet = 0, rock = 0
  for (let z = -4170; z <= -4060; z += 2.5) for (let x = 60; x <= 180; x += 2.5) {
    const depth = inland(x, z), about: number[] = []
    if (!depth) continue
    for (let j = -10; j <= 10; j += 10) for (let i = -10; i <= 10; i += 10) {
      const node = runoff(x + i, z + j)
      if (node?.stream) about.push(node.level)
    }
    const ground = altitude(x, z), [top, over] = waterOver(x, z, ground, depth)
    wet++
    if (over < 0) rock++
    expect(top).toBeLessThanOrEqual(Math.max(...about) + 0.01)
    expect(top - ground).toBeCloseTo(over, 4)
  }
  expect(wet).toBeGreaterThan(200)
  expect(rock).toBeLessThan(0.5 * wet)
})

it('extends only mixed tiles, with bounded range, hysteresis and a 64 m floor', () => {
  const tile = terrainPatch(0, 0, 512)
  const p = tile.attributes.position
  for (const y of [1, -12]) {
    for (let i = 0; i < p.count; i++) p.setY(i, i < row * row ? y : -80)
    expect(mixedShore(p.array, 512)).toBe(false)
  }
  p.setY(row * row - 1, 2)
  expect(mixedShore(p.array, 512)).toBe(true)
  expect(refineShore(512, 810, 320, false)).toBe(true)
  expect(refineShore(512, 920, 320, false)).toBe(false)
  expect(refineShore(512, 920, 320, true)).toBe(true)
  expect(refineShore(512, 0, 3000, true)).toBe(false)
  expect(refineShore(128, 60, 100, false)).toBe(true)
  expect(refineShore(128, 1800, 625, true)).toBe(false)
  expect(refineShore(64, 0, 0, true)).toBe(false)
  tile.dispose()
})

it('shares rim samples across levels and uses the collision bed for signed depth', () => {
  // The tile edge nearest home that a beach crosses.
  const shore = nearest((u, v) => v % 256 === 0 && bank(u, v) < -20 && bank(u + 60, v) > 20, 32)
  const x = Math.floor(shore.x / 256) * 256, z = shore.z
  const coarse = terrainPatch(x, z - 256, 256)
  const edge = coarse.attributes.position
  let wet = 0, dry = 0
  for (const start of [x, x + 128]) {
    const fine = terrainPatch(start, z, 128)
    const p = fine.attributes.position
    for (let i = 0; i <= cells; i++) {
      expect(p.getY(i)).toBe(Math.fround(contactHeight(p.getX(i), z)))
      if (i % 2 === 0) {
        const j = cells * row + (start - x) / 16 + i / 2
        expect(p.getY(i)).toBe(edge.getY(j))
      }
    }
    const water = channelGeometry(fine, altitude)
    if (water) {
      const { position, flow } = water.attributes
      for (let i = 0; i < flow.count; i++) {
        if (flow.getW(i) < 0) continue
        expect(position.getY(i)).toBe(0)
        expect(flow.getZ(i)).toBe(-Math.fround(altitude(position.getX(i), position.getZ(i))))
        if (flow.getZ(i) > 0) wet++
        else dry++
      }
      water.dispose()
    }
    fine.dispose()
  }
  expect(wet).toBeGreaterThan(0)
  expect(dry).toBeGreaterThan(0)
  coarse.dispose()
})

it('keeps dry samples clear and the omitted bed opaque through wave extrema', () => {
  const body = fragmentShader.match(/float edge = min\(\.17,[\s\S]*?float opacity = [^;]+;/)![0]
  const opacity = new Function('smoothstep', 'min', 'clamp', 'depth', 'depthPixel', 'chop', 'wave',
    body.replaceAll('float ', 'const ') + 'return opacity')
  for (const pixel of [0, .02, .6]) for (const b of [-.71, 0, .71]) {
    const alpha = (depth: number) => opacity(smooth, Math.min, T.MathUtils.clamp, depth, pixel, { b }, { b })
    expect(alpha(0)).toBe(0)
    expect(alpha(.24)).toBe(1)
    expect(alpha(.08)).toBeGreaterThan(alpha(.01))
  }
})

it('knows the inside of a bank from the outside wherever the shore is cut', () => {
  let wet = 0, dry = 0
  for (let x = -6000; x < 6000; x += 37) for (let z = -6000; z < 6000; z += 41) {
    const depth = signedInland(x, z)
    if (Math.abs(insideBank(x, z)) < 1e-6) continue
    if (depth > 0) { wet++; expect(insideBank(x, z)).toBeGreaterThan(0) }
    else if (depth > -0.25 && depth < 0) { dry++; expect(insideBank(x, z)).toBeLessThan(0) }
  }
  expect(Math.min(wet, dry)).toBeGreaterThan(50)
})

it('moves unresolved slopes monotonically into mirror blur and glint roughness', () => {
  const body = fragmentShader.match(/float unresolvedWaves\([^)]*\)\s*\{([^}]+)\}/)![1]
  const variance = new Function('clamp', 'log2', 'max', 'span', body)
  const values = [0, .05, .4, 2, 9, 40].map(span => variance(T.MathUtils.clamp, Math.log2, Math.max, span))
  expect(values[0]).toBe(0)
  expect(values.at(-1)).toBe(1)
  expect(values.every((v, i) => Number.isFinite(v) && (!i || v >= values[i - 1]))).toBe(true)
  expect(fragmentShader).toMatch(/float scattered = variance\*/)
  expect(fragmentShader).toMatch(/float rough = .*\+ [\d.]+\*variance;/)
  for (const [, a, b] of fragmentShader.matchAll(/smoothstep\(([-.\d]+),([-.\d]+),/g))
    expect(Number(a)).toBeLessThan(Number(b))
})

// Keep both material hooks, stopping before the stream allocates its pools.
vi.mock('../tiles', () => ({
  stream(scene: T.Scene, material: T.Material) {
    const geometry = new T.BufferGeometry().setAttribute('biome', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
  },
}))
vi.mock('../tundra', () => ({ groundRelief: () => new T.Texture() }))
vi.mock('../alpine/joints', () => ({ jointMap: () => new T.DataTexture(new Uint8Array(4 * 512 * 512), 512, 512) }))

function patched(debug = false) {
  const scene = new T.Scene(), field = new T.Texture()
  vi.stubGlobal('location', { search: debug ? '?debug=fog' : '' })
  try {
    weather(scene, field).system.update(new T.PerspectiveCamera())
  } finally {
    vi.unstubAllGlobals()
  }
  terrain(scene, field, field, field, {} as Parameters<typeof terrain>[4])
  const ground = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('biome')) as T.Mesh
  const water = new T.ShaderMaterial({ vertexShader, fragmentShader })
  scene.add(new T.Mesh(new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4)), water))
  function compile(material: T.Material, source: Pick<T.ShaderMaterial, 'vertexShader' | 'fragmentShader'>) {
    const shader = { ...source, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    material.dispose()
    return shader
  }
  return [compile(ground.material as T.Material, T.ShaderLib.lambert), compile(water, { vertexShader, fragmentShader })]
}

it('cannot emit an unlit bed sample before weather and tone mapping at twilight', () => {
  const [land, river] = patched()
  const main = land.fragmentShader.slice(land.fragmentShader.lastIndexOf('void main'))
  expect(main).toContain('if(submerged)')
  expect(main.split('#include <opaque_fragment>')[0]).not.toMatch(/gl_FragColor|\breturn\b/)
  expect(main).toMatch(/<opaque_fragment>[\s\S]*wxIntegrate[\s\S]*<tonemapping_fragment>/)
  expect(river.fragmentShader).toContain('mix(body,sky/wxLight,fresnel)')
  const colorBlock = main.slice(main.indexOf('bool submerged ='), main.indexOf('diffuseColor.rgb = soil * shadeScale;'))
  expect(colorBlock).not.toMatch(/\btexture2D\(|\btexture\(/)
  expect(colorBlock).toContain('textureGrad(')
  const gravelFn = fragmentShader.slice(fragmentShader.indexOf('vec3 gravel('), fragmentShader.indexOf('vec4 drift('))
  expect(gravelFn).not.toContain('texture2D(')
  expect(gravelFn).toContain('textureGrad(')
})

it('refines raised streams whose terrain stays above sea level, and leaves dry slopes alone', () => {
  const at = nearest((x, z) => freshwaterKind(x, z) === 'stream' && inland(x, z) > .5 && altitude(x, z) > 60)
  const x = Math.floor(at.x / 128) * 128, z = Math.floor(at.z / 128) * 128
  const tile = terrainPatch(x, z, 128), p = tile.attributes.position
  let wet = 0, dry = 0
  for (let i = 0; i < row * row; i++) signedInland(p.getX(i), p.getZ(i)) > 0 ? wet++ : dry++
  expect(wet).toBeGreaterThan(0)
  expect(dry).toBeGreaterThan(0)
  const water = channelGeometry(tile, altitude)
  expect(water).toBeDefined()
  expect(mixedShore(p.array, 128)).toBe(true)
  water?.dispose()
  tile.dispose()
  const ridge = slope(.4, 2, 300)
  const high = terrainPatch(ridge.x, ridge.z, 128), dp = high.attributes.position
  for (let i = 0; i < dp.count; i++) dp.setXYZ(i, ridge.x + (i % row) * .5, 400, ridge.z + Math.floor(i / row) * .5)
  expect(mixedShore(dp.array, 128)).toBe(false)
  high.dispose()
})

it('stitches raised freshwater edges across fine/coarse LOD boundaries and holds when the view moves in', async () => {
  const { stream } = await vi.importActual<typeof import('../tiles')>('../tiles')
  const scene = new T.Scene()
  const field = new T.Texture()
  const mat = new T.MeshBasicMaterial()
  const brushMat = new T.MeshBasicMaterial()
  const river = glacialRiver(scene, field, altitude, false)
  const waterPool = river.createPool()
  const update = stream(scene, mat, waterPool, brushMat, () => {})

  // With no worker and a frozen frame budget, each jump must drain
  // terrain and crown demand and remain idle on the next traversal.
  function settle(camera: T.Vector3) {
    for (let frame = 0; frame < 2; frame++) {
      update(camera)
      expect(update.pendingTiles()).toBe(0)
      expect(update.pendingGroves()).toBe(0)
    }
  }
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  try {
    const at = creek(1000)
    for (const [away, height] of [[900, 700], [300, 200]]) {
      settle(new T.Vector3(at.x + away, altitude(at.x + away, at.z) + height, at.z))
      const mesh = scene.children.find((o): o is T.Mesh => o instanceof T.Mesh && o.geometry.hasAttribute('flow'))!
      const { position, flow, lane } = mesh.geometry.attributes, index = mesh.geometry.getIndex()!
      const seen = new Set<number>(), met = new Map<string, number>()
      let shared = 0
      for (const { start, count } of drawnRuns(mesh)) for (let k = start; k < start + count; k++) {
        const v = index.getX(k)
        // Raised water only. The sea is flat everywhere.
        if (seen.has(v) || flow.getW(v) < 0 || lane.getX(v) < 999.5) continue
        seen.add(v)
        const key = position.getX(v).toFixed(2) + ',' + position.getZ(v).toFixed(2)
        const other = met.get(key)
        if (other === undefined) {
          met.set(key, v)
          continue
        }
        shared++
        // Tiles of any size that meet at a point agree on the water there.
        if (Math.abs(position.getY(v) - position.getY(other)) > 1e-3 || Math.abs(flow.getZ(v) - flow.getZ(other)) > 1e-3)
          throw Error(`Water parts at ${key}: ${position.getY(v)} and ${position.getY(other)}`)
      }
      expect(shared).toBeGreaterThan(4)
    }
  } finally {
    clock.mockRestore()
    mat.dispose()
    brushMat.dispose()
    waterPool.dispose()
    field.dispose()
  }
}, 300000) // Four full synchronous survey traversals on shared test workers.

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, key: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[key]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each([false, true])('compiles weather-patched terrain and water in GLSL ES 3.00 with fog debug=%s', debug => {
    const [land, water] = patched(debug)
    expect(land.fragmentShader.includes('vec3 result=vec3(fogged.a)')).toBe(debug)
    for (const shader of [land, water]) for (const fields of shader === land ? [false, true] : [false]) {
      for (const stage of ['vert', 'frag']) {
        const vertex = stage === 'vert'
        const input = `#version 300 es
          precision highp float;
          precision highp int;
          #define texture2D texture
          #define average threeAverage
          ${fields ? '#define TERRAIN_FIELDS 1' : ''}
          uniform mat4 viewMatrix;
          uniform vec3 cameraPosition;
          uniform bool isOrthographic;
          ${vertex ? `#define varying out
            #define attribute in
            in vec3 position, normal;
            in vec2 uv;
            uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
            uniform mat3 normalMatrix;` : `#define varying in
            #define gl_FragColor fragColor
            out vec4 fragColor;
            vec4 linearToOutputTexel(vec4 c){return c;}`}
          ${expand(vertex ? shader.vertexShader : shader.fragmentShader).replace(/\bNUM_DIR_LIGHTS\b/g, '1').replace(/\bNUM_\w+\b/g, '0')}
        `
        const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
        expect(result.status, result.stdout + result.stderr).toBe(0)
      }
    }
  })

it('keeps every lake level and every stream continuous from cell to cell', () => {
  const still = lake()
  const level = altitude(still.x, still.z) + inland(still.x, still.z)
  for (let k = -30; k <= 30; k++) {
    const x = still.x + k, z = still.z + k / 2
    if (freshwaterKind(x, z) === 'lake' && inland(x, z) > .3) expect(altitude(x, z) + inland(x, z)).toBeCloseTo(level, 1)
  }
  const { x, z } = creek()
  for (let k = -400; k < 400; k++) {
    const u = x + k * .5, v = z + k * .3
    // Half a millimetre on, neither the bed nor the water may jump.
    expect(Math.abs(inland(u, v) - inland(u + 5e-4, v))).toBeLessThan(.02)
    expect(Math.abs(contactHeight(u, v) - contactHeight(u + 5e-4, v))).toBeLessThan(.05)
  }
  expect(contact(still.x, still.z, { name: 'winter', ...seasons.winter }).height).toBeCloseTo(level, 4)
})

it('ends a creek in a sharp line', () => {
  const body = fragmentShader.match(/float creekCoverage\([^)]*\)\{([^}]+)\}/)![1]
  const coverage = new Function('smoothstep', 'depth', 'depthPixel', body)
  expect(coverage(smooth, -.1, .1)).toBe(0)
  expect(coverage(smooth, 0, .1)).toBe(0)
  expect(coverage(smooth, .05, .1)).toBeGreaterThan(0)
  expect(coverage(smooth, .05, .1)).toBeLessThan(1)
  expect(coverage(smooth, .02, .005)).toBe(1)
})

it('rounds the edge of the sea and gives it bays, without holes, islets or a step anywhere', () => {
  const land = region!
  let shores = 0, kept = 0, moved = 0, corners = 0, turns = 0
  for (let x = -20000; x < 20000; x += 190) for (let z = -20000; z < 20000; z += 190) {
    if (Math.abs(shoreDistance(land, x, z)) > 25) continue
    // Down the slope of the distance to the sea it must fall all the way: one shore, not three.
    const gx = shoreDistance(land, x + 30, z) - shoreDistance(land, x - 30, z), gz = shoreDistance(land, x, z + 30) - shoreDistance(land, x, z - 30)
    const l = Math.hypot(gx, gz)
    if (l < 45) continue
    let crossings = 0, last = shoreDistance(land, x - 60 * gx / l, z - 60 * gz / l)
    for (let t = -59; t <= 60; t++) {
      const d = shoreDistance(land, x + t * gx / l, z + t * gz / l)
      expect(Math.abs(d - last)).toBeLessThan(3)
      if (d > 0 !== last > 0) crossings++
      last = d
    }
    shores++
    if (crossings <= 1) kept++
    if (Math.abs(seaWander(x, z) - 9) > 2) moved++
    // How sharply the way to the sea turns within three metres.
    const way = (u: number, v: number) => Math.atan2(shoreDistance(land, u, v + 1) - shoreDistance(land, u, v - 1), shoreDistance(land, u + 1, v) - shoreDistance(land, u - 1, v))
    const turned = Math.abs(way(x + 1.5, z) - way(x - 1.5, z))
    turns++
    if (Math.min(turned, 2 * Math.PI - turned) > 0.6) corners++
  }
  expect(shores).toBeGreaterThan(80)
  expect(kept / shores).toBeGreaterThan(0.97)
  expect(moved / shores).toBeGreaterThan(0.25)
  expect(corners / turns).toBeLessThan(0.03)
})
