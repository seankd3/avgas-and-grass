// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import * as land from '../../land'
import * as habitat from '../ecology'
import { drawnRuns } from '../parts'
import { stream } from '../tiles'
import { weather } from '../weather'
import {
  bindGroveViewport,
  distantRoots,
  groveLimit,
  grovePrefetchRange,
  groveViewportMetrics,
  tileGroves,
  treelineMaterial,
} from '../treeline'
import { groveAtlas, groveSpan } from './groves'
import { canopyLift } from './distantMix'
import { StandCover } from './standCover'

afterEach(() => vi.restoreAllMocks())

it('bakes overlapping crowns, distinct elevated silhouettes and normalized relief in every cell', () => {
  const { map, relief } = groveAtlas()
  const rgba = map.image.data!, shape = relief.image.data!
  expect(map.generateMipmaps && relief.generateMipmaps).toBe(true)
  for (let id = 0; id < 16; id++) {
    for (let face = 0; face < 3; face++) {
      let changed = 0
      let area = 0, maxNormal = 0, low = 255, high = 0
      const colours = new Set<number>()
      const tops = new Array<number>(128).fill(0)
      for (let b = 0; b < 128; b++) for (let a = 0; a < 128; a++) {
        const p = 4 * (((face * 2 + (id >> 3)) * 128 + b) * 1024 + id % 8 * 128 + a)
        if (face && rgba[p + 3] !== rgba[p + 3 - 1024 * 256 * 4]) changed++
        if (!rgba[p + 3]) continue
        area++
        tops[a] = b
        // A change in brightness alone leaves the red/green ratio
        // unchanged. Disregard quantisation in the deepest shadows.
        if (rgba[p + 1] > 8) colours.add(Math.round(10 * rgba[p] / rgba[p + 1]))
        maxNormal = Math.max(maxNormal, Math.hypot(shape[p] / 127.5 - 1, shape[p + 1] / 127.5 - 1))
        low = Math.min(low, shape[p + 3])
        high = Math.max(high, shape[p + 3])
      }
      if (face) expect(changed).toBeGreaterThan(400)
      expect(area).toBeGreaterThan(1000)
      expect(maxNormal).toBeLessThan(1.012)
      expect(low).toBeGreaterThan(0)
      expect(high - low).toBeGreaterThan(70)
      if (!face) {
        if (id < 12) expect(colours.size).toBeGreaterThanOrEqual(3)
        const peaks = tops.filter((h, i) => h > tops[i - 1] && h >= tops[i + 1])
        expect(new Set(peaks).size).toBeGreaterThanOrEqual(3)
      }
    }
  }
  map.dispose()
  relief.dispose()
})

it('fits every overhead stand inside the rotated sprite, with the leader directly above the root', () => {
  const { map, relief } = groveAtlas()
  expect(map.image.height).toBe(6 * 128)
  const color = map.image.data!, height = relief.image.data!
  for (let id = 0; id < 16; id++) {
    const left = id % 8 * 128, bottom = (4 + (id >> 3)) * 128
    const quadrants = [0, 0, 0, 0]
    let highest = 0, outside = 0
    for (let v = 0; v < 128; v++) for (let u = 0; u < 128; u++) {
      const p = ((bottom + v) * map.image.width + left + u) * 4
      if (!color[p + 3]) continue
      const radius = Math.hypot(u - 63.5, v - 63.5)
      if (radius < 10) highest = Math.max(highest, height[p + 2])
      if (radius > 56) outside++
      quadrants[+(u >= 64) + 2 * +(v >= 64)]++
    }
    expect(highest).toBeGreaterThan(235)
    expect(Math.min(...quadrants)).toBeGreaterThan(160)
    expect(outside).toBe(0)
  }
  map.dispose()
  relief.dispose()
})

it('plants groves as densely as the wood stands, and none on burns, walls, summits or water', () => {
  const site = { ...habitat.ecology(0, 0), canopy: 1, burn: 0, alder: 0, willow: 0 }
  const height = vi.spyOn(land, 'altitude').mockReturnValue(50)
  const bank = vi.spyOn(land, 'bank').mockReturnValue(200)
  const ecology = vi.spyOn(habitat, 'ecology').mockReturnValue(site)
  const count = () => distantRoots(0, 0).trees.length / 2
  // A closed forest leaves no site bare, or it would show gaps the near trees never had.
  expect(count()).toBe(groveLimit)
  ecology.mockReturnValue({ ...site, canopy: .3 })
  expect(count() / groveLimit).toBeGreaterThan(.24)
  expect(count() / groveLimit).toBeLessThan(.36)
  ecology.mockReturnValue({ ...site, burn: 1 })
  expect(count()).toBe(0)
  ecology.mockReturnValue(site)
  height.mockImplementation(x => 50 + .9 * x / 2)
  expect(count()).toBeGreaterThan(groveLimit * .9)
  height.mockImplementation(x => 50 + 1.3 * (x % 300))
  expect(count()).toBeLessThan(groveLimit * .1)
  height.mockReturnValue(50)
  bank.mockReturnValue(-1)
  expect(count()).toBe(0)
  bank.mockReturnValue(200)
  height.mockReturnValue(1200)
  expect(count()).toBe(0)
})

it('keeps stable, bounded quadrants clear of water, strips and barren land', () => {
  const group = tileGroves(0, -2048)
  expect(group).toEqual(tileGroves(0, -2048))
  expect(group.roots.length).toBeGreaterThan(30)
  expect(group.roots.length).toBeLessThanOrEqual(4 * 3 * groveLimit)
  for (let i = 0; i < group.roots.length; i += 3) {
    const [x, y, z] = group.roots.subarray(i, i + 3)
    expect(y > 2.4 && y < 1150 && land.bank(x, z) > 5).toBe(true)
    expect(land.approach(x, z) || land.apron(x, z) < 12 || land.barren(x, z)).toBe(false)
  }
})

function program(stands?: StandCover) {
  const scene = new T.Scene()
  const material = treelineMaterial(stands)
  const points = new T.Points(new T.BufferGeometry(), material)
  weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
  scene.add(points)
  const shader = { ...T.ShaderLib.points, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  points.geometry.dispose()
  return { material, shader }
}

it('keeps groves over undelivered forest and hands them back without changing the near or far limits', () => {
  const stands = new StandCover()
  const { material, shader } = program(stands)
  material.dispose()
  expect(shader.uniforms.plotGap.value).toBe(stands.gaps)
  expect(shader.uniforms.plotOrigin.value).toBe(stands.origin)
  // Execute the production fade with a controlled share of individual trees.
  const visibility = shader.vertexShader.match(/float reach=min\([^]*?(?=if\(visibility<)/)![0]
  const seen = new Function('smoothstep', 'd', 'height', 'arrived', 'active', `
    const {min,max}=Math, tree={x:1,y:height}, plotOrigin={z:active}, position={xz:[0,0]}
    const arrivingCrown=()=>arrived, fract=x=>x-Math.floor(x), mix=(a,b,t)=>a+(b-a)*t
    let visibility
    ${visibility.replaceAll('float ', 'let ')}
    return visibility
  `).bind(null, land.smooth)
  for (const h of [8, 16, 25]) {
    for (const d of [200, 420, 650, 1100, 1600, 2000, 4200, 5000]) {
      const settled = seen(d, h, 1, 0)
      expect(seen(d, h, 1, 1)).toBe(settled)
      const waiting = seen(d, h, 0, 1)
      if (d <= 300 || d >= 2000) expect(waiting).toBe(settled)
      if (d >= 650 && d < 2000) expect(waiting).toBeCloseTo(1)
      expect(seen(d, h, .5, 1)).toBeCloseTo((settled + waiting) / 2)
    }
  }
})

it('keeps capped and full-sized stands embedded through the raised-canopy handover', () => {
  const { material, shader } = program()
  material.dispose()
  const vertex = shader.vertexShader
  expect(vertex).toContain(canopyLift)
  // Run the scalar parts of the production vertex shader at a fixed
  // 56-degree lens. Check both full resolution and the mirror pass.
  const lift = new Function('smoothstep', 'range', 'cover', 'speciesMix',
    'const min=Math.min;' + canopyLift.split('{')[1].split('}')[0]).bind(null, land.smooth)
  const center = new Function('canopyLift', 'd', 'h', 'cover', 'brush',
    'const max=Math.max;' + vertex.match(/float lift=[^;]+;/)![0].replace('float', 'const') +
    'return ' + vertex.match(/transformed\.y\+=([^;]+)/)![1]).bind(null, lift)
  const seen = new Function('smoothstep', 'd', 'h',
    'const {min,max}=Math, tree={y:h};' + vertex.match(/float reach=[^;]+;/)![0].replace('float', 'const') +
    'return ' + vertex.match(/visibility=([^;]+)/)![1]).bind(null, land.smooth)
  // Each grove stands before the single trees of its height have gone.
  for (const height of [8, 16, 25]) {
    const gone = Math.min(2200, 280 + 88 * height)
    expect(seen(.55 * gone, height)).toBe(0)
    expect(seen(gone, height)).toBe(1)
  }
  for (const viewport of [432, 1080]) for (const height of [8, 16, 25]) {
    const { halfHeight, maxPx } = groveViewportMetrics(viewport)
    let lastFoot: number | undefined
    for (let d = 700; d <= 4900; d += 5) {
      const cap = maxPx * d * Math.tan(28 * Math.PI / 180) / (halfHeight * groveSpan)
      const h = Math.min(height, cap)
      const floor = lift(d, .9, 0)
      const y = center(d, h, .9, 0)
      const foot = y - .5 * h
      expect(foot).toBeLessThanOrEqual(floor)
      expect(y + .5 * h).toBeGreaterThanOrEqual(floor + .5 * h - 1e-9)
      // Measure the ground contact, independent of the cap expanding.
      if (lastFoot !== undefined) expect(Math.abs(foot - lastFoot)).toBeLessThan(.15)
      lastFoot = foot
    }
  }
  expect(seen(4900, 16)).toBe(0)
  expect(lift(2150, 1, -1)).toBe(3)
})

it('releases both owned textures exactly once on material disposal', () => {
  const { material, shader } = program()
  const map = vi.spyOn(shader.uniforms.groveColor.value, 'dispose')
  const relief = vi.spyOn(shader.uniforms.groveRelief.value, 'dispose')
  material.dispose()
  material.dispose()
  expect(map).toHaveBeenCalledTimes(1)
  expect(relief).toHaveBeenCalledTimes(1)
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['vert', 'frag'])('compiles the weather-patched grove %s shader in GLSL ES 3.00', stage => {
    const { shader, material } = program()
    material.dispose()
    expect(shader.fragmentShader).toContain('foliageSnow')
    const vertex = stage === 'vert'
    const input = `#version 300 es
      precision highp float;
      precision highp int;
      #define USE_SIZEATTENUATION
      #define varying ${vertex ? 'out' : 'in'}
      #define attribute in
      #define texture2D texture
      #define average threeAverage
      #define gl_FragColor fragColor
      uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
      uniform vec3 cameraPosition;
      uniform bool isOrthographic;
      ${vertex ? 'in vec3 position;' : 'out vec4 fragColor;'}
      vec4 linearToOutputTexel(vec4 value){ return value; }
      ${expand(vertex ? shader.vertexShader : shader.fragmentShader).replace(/\bNUM_\w+\b/g, '0')}
    `
    const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
  })

it('scales grove point size proportionally to active viewport height and clamps to hardware limits', () => {
  const projY = 1.732, treeH = 18, depth = 1200
  const cases = [
    { vp: 1080, hwMax: 2048 }, // 1080p DPR 1 scale 1.0
    { vp: 2160, hwMax: 2048 }, // 4K DPR 2 native
    { vp: 1080, hwMax: 2048 }, // 4K @ 0.5 render scale
    { vp: 432, hwMax: 2048 },  // river reflection target
  ]
  const fractions = cases.map(({ vp, hwMax }) => {
    const { halfHeight, maxPx } = groveViewportMetrics(vp, hwMax)
    const px = Math.min(maxPx, (treeH * groveSpan * projY * halfHeight) / depth)
    return px / vp
  })
  for (const frac of fractions) expect(frac).toBeCloseTo(fractions[0], 5)
  // Low hardware ALIASED_POINT_SIZE_RANGE ceiling must clamp maxPx.
  expect(groveViewportMetrics(2160, 32).maxPx).toBe(32)

  // bindGroveViewport reads active viewport height and GPU max point size per render pass.
  const material = treelineMaterial()
  const points = new T.Points(new T.BufferGeometry(), material)
  bindGroveViewport(points, material)
  const gl = { ALIASED_POINT_SIZE_RANGE: 0x846d, getParameter: vi.fn(() => [1, 64]) }
  const renderer = {
    getCurrentViewport: (out: T.Vector4) => out.set(0, 0, 768, 432),
    getContext: () => gl,
  } as unknown as T.WebGLRenderer
  points.onBeforeRender(renderer, new T.Scene(), new T.PerspectiveCamera(), points.geometry, material, null as never)
  const uniform = material.userData.groveViewport.value as T.Vector2
  expect(uniform.x).toBe(216)
  expect(uniform.y).toBeCloseTo(17.28, 3)
  points.geometry.dispose()
  material.dispose()
})

it('skips surveying groves on distant 2048 m tiles outside the visibility prefetch range', () => {
  const tileDist = (x: number, z: number, size: number) => {
    const dx = Math.max(0, x, -x - size)
    const dz = Math.max(0, z, -z - size)
    return Math.hypot(dx, dz)
  }
  // At world origin, 2048 m tiles within 4096*1.28 span [-6144..4096], 48+ tiles,
  // but only the tiles within grovePrefetchRange should be surveyed.
  const surveyed: [number, number][] = []
  for (let x = -8192; x < 8192; x += 2048) {
    for (let z = -8192; z < 8192; z += 2048) {
      if (tileDist(x, z, 2048) < grovePrefetchRange) surveyed.push([x, z])
    }
  }
  expect(surveyed.length).toBe(32)
  // Every site costs at most three heights.
  const [x, z] = surveyed[0]
  const altSpy = vi.spyOn(land, 'altitude')
  const roots = tileGroves(x, z).roots.length / 3
  expect(altSpy.mock.calls.length).toBeLessThanOrEqual(3 * 4 * groveLimit)
  expect(roots).toBeLessThanOrEqual(4 * groveLimit)
})

it('streams groves forward even when synchronous updates exceed the frame budget', () => {
  const scene = new T.Scene()
  const mat = new T.MeshLambertMaterial()
  const brushMat = new T.MeshBasicMaterial()
  const waterPool = {
    add: vi.fn(() => null),
    addFromTerrain: vi.fn(() => null),
    setVisible: vi.fn(),
    remove: vi.fn(),
    flush: vi.fn(),
  }
  const update = stream(scene, mat, waterPool as never, brushMat, () => {})
  let now = 0, stepMs = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += stepMs))
  // Let the origin traversal finish building distant 2048 m tiles with points === undefined
  // (e.g. z in [-8192..-6144], at d = 6144 >= grovePrefetchRange from origin).
  for (let i = 0; i < 6; i++) update(new T.Vector3(0, 120, 0))
  const points = scene.children.find((o): o is T.Points => o instanceof T.Points)!
  expect(points).toBeDefined()
  const countBefore = () => {
    const pos = points.geometry.getAttribute('position') as T.BufferAttribute
    let found = 0
    for (const { start, count } of drawnRuns(points))
      for (let i = start; i < start + count; i++) if (pos.getZ(i) <= -6144 && pos.getZ(i) > -8192) found++
    return found
  }
  expect(countBefore()).toBe(0)
  expect(update.pendingTiles()).toBe(0)
  expect(update.pendingGroves()).toBe(0)
  // Now exhaust the 1.6 ms synchronous budget on every frame and fly north so those
  // already-built 2048 m tiles enter grovePrefetchRange and must use the fallback path.
  stepMs = 10
  const target = new T.Vector3(0, 120, -2500)
  update(target)
  expect(update.pendingTiles()).toBeGreaterThan(0)
  expect(update.pendingGroves()).toBeGreaterThan(0)
  for (let i = 1; i < 16; i++) update(target)
  expect(countBefore()).toBeGreaterThan(0)
  stepMs = 0
  update(target)
  expect(update.pendingTiles()).toBe(0)
  expect(update.pendingGroves()).toBe(0)
  mat.dispose()
  brushMat.dispose()
})
