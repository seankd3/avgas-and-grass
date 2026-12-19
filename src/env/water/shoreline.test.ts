// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { altitude, contactHeight, river, smooth, waterWidth } from '../../land'
import { seasons } from '../../wilderness/seasons'
import { contact } from '../../wilderness/water'
import { loadRegion, signedInland } from '../../worldsim'
import { cells, row } from '../patch'
import { terrainPatch } from '../perimeter'
import { glacialRiver } from '../river'
import { terrain } from '../terrain'
import { weather } from '../weather'
import { channelGeometry } from './channel'
import { vertexShader, fragmentShader } from './shader'
import { mixedShore, refineShore } from './shoreline'

it('extends only mixed tiles, with bounded range, hysteresis and a 64 m floor', () => {
  const tile = terrainPatch(0, 0, 512)
  const p = tile.attributes.position
  for (const y of [1, -12]) {
    for (let i = 0; i < p.count; i++) p.setY(i, i < row * row ? y : -80)
    expect(mixedShore(p.array, 512)).toBe(false)
  }
  p.setY(row * row - 1, 2)
  expect(mixedShore(p.array, 512)).toBe(true)
  expect(refineShore(512, 810, 320, false, false)).toBe(true)
  expect(refineShore(512, 920, 320, false, false)).toBe(false)
  expect(refineShore(512, 920, 320, true, false)).toBe(true)
  expect(refineShore(512, 0, 3000, true, false)).toBe(false)
  expect(refineShore(128, 1200, 625, false, true)).toBe(true)
  expect(refineShore(128, 1800, 625, true, true)).toBe(false)
  expect(refineShore(64, 0, 0, true, true)).toBe(false)
  tile.dispose()
})

it('shares rim samples across levels and uses the collision bed for signed depth', () => {
  const x = Math.floor((river(0) + waterWidth(0)) / 256) * 256
  const coarse = terrainPatch(x, -256, 256)
  const edge = coarse.attributes.position
  let wet = 0, dry = 0
  for (const start of [x, x + 128]) {
    const fine = terrainPatch(start, 0, 128)
    const p = fine.attributes.position
    for (let i = 0; i <= cells; i++) {
      expect(p.getY(i)).toBe(Math.fround(contactHeight(p.getX(i), 0)))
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

it('moves unresolved slopes monotonically into mirror blur and glint roughness', () => {
  const body = fragmentShader.match(/float unresolvedWaves\([^)]*\)\s*\{([^}]+)\}/)![1]
  const variance = new Function('smoothstep', 'max', 'dist', 'elevation', body)
  for (const elevation of [0, .1, .4, 1]) {
    const values = [0, 100, 400, 800, 2000, 8000].map(d => variance(smooth, Math.max, d, elevation))
    expect(values[0]).toBe(0)
    expect(values.at(-1)).toBe(1)
    expect(values.every((v, i) => Number.isFinite(v) && (!i || v >= values[i - 1]))).toBe(true)
  }
  expect(fragmentShader).toMatch(/float blur = .*\+ [\d.]+\*variance;/)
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
vi.mock(import('../tundra'), async importOriginal => ({
  ...await importOriginal(), groundRelief: () => new T.DataArrayTexture(),
}))
vi.mock('../alpine/joints', () => ({ jointMap: () => new T.Texture() }))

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

it('refines raised freshwater tributaries whose terrain stays above sea level', async () => {
  await loadRegion(async (r, c) =>
    gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)), undefined, true)
  const tile = terrainPatch(8192, -6400, 128)
  const p = tile.attributes.position
  let minY = Infinity, minDepth = Infinity, maxDepth = -Infinity
  for (let i = 0; i < row * row; i++) {
    minY = Math.min(minY, p.getY(i))
    const d = signedInland(p.getX(i), p.getZ(i))
    minDepth = Math.min(minDepth, d)
    maxDepth = Math.max(maxDepth, d)
  }
  expect(minY).toBeGreaterThan(200)
  expect(minDepth).toBeLessThan(0)
  expect(maxDepth).toBeGreaterThan(0)
  const water = channelGeometry(tile, altitude)
  expect(water).toBeDefined()
  expect(mixedShore(p.array, 128)).toBe(true)
  water?.dispose()
  tile.dispose()
  // Purely dry high-elevation ridge remains unrefined.
  const dry = terrainPatch(8192, -6400, 128)
  const dp = dry.attributes.position
  for (let i = 0; i < dp.count; i++) dp.setXYZ(i, -12000 + (i % row) * 8, 400, -12000 + Math.floor(i / row) * 8)
  expect(mixedShore(dp.array, 128)).toBe(false)
  dry.dispose()
})

it('stitches raised freshwater edges across fine/coarse LOD boundaries and restores on split', async () => {
  await loadRegion(async (r, c) =>
    gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)), undefined, true)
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
    // At (8000, 529.04, -6300), [8192..8320] refines to 64 m while [8320..8448] stays 128 m.
    const far = new T.Vector3(8000, 529.04, -6300)
    settle(far)
  const waterMesh = scene.children.find(
    (o): o is T.Mesh => o instanceof T.Mesh && o.geometry.hasAttribute('flow'),
  )!
  expect(waterMesh).toBeDefined()

  const readVisibleAt = (tx: number, tz: number) => {
    const pos = waterMesh.geometry.getAttribute('position')
    const flow = waterMesh.geometry.getAttribute('flow')
    const lane = waterMesh.geometry.getAttribute('lane')
    const idx = waterMesh.geometry.getIndex()!
    const count = waterMesh.geometry.drawRange.count
    const seen = new Set<number>()
    const hits: { y: number; d: number; t: number }[] = []
    for (let k = 0; k < count; k++) {
      const v = idx.getX(k)
      if (seen.has(v)) continue
      seen.add(v)
      if (flow.getW(v) < 0) continue
      if (Math.abs(pos.getX(v) - tx) < 1e-3 && Math.abs(pos.getZ(v) - tz) < 1e-3) {
        const lx = lane.getX(v)
        hits.push({ y: pos.getY(v), d: flow.getZ(v), t: lx >= 999.5 ? Math.max(0, Math.min(1, lx - 1000)) : 0 })
      }
    }
    return hits
  }

  const prev = readVisibleAt(8320, -6304)
  const next = readVisibleAt(8320, -6296)
  const mid = readVisibleAt(8320, -6300)
  expect(prev.length).toBeGreaterThanOrEqual(2)
  expect(next.length).toBeGreaterThanOrEqual(2)
  // Only the refined western 64 m tile has a vertex at the odd edge coordinate (8320, -6300).
  expect(mid.length).toBe(1)
  const coarseY = 0.5 * (prev[0].y + next[0].y)
  const coarseD = 0.5 * (prev[0].d + next[0].d)
  expect(Math.abs(mid[0].y - coarseY)).toBeLessThan(1e-3)
  expect(Math.abs(mid[0].d - coarseD)).toBeLessThan(1e-3)

    // Moving closer splits the eastern 128 m tile too; both 64 m sides restore native gully height.
    const near = new T.Vector3(8320, 350, -6300)
    settle(near)
    const nativeD = signedInland(8320, -6300)
    const nativeY = Math.fround(Math.fround(altitude(8320, -6300)) + nativeD)
    const restored = readVisibleAt(8320, -6300)
    expect(restored.length).toBe(2)
    for (const h of restored) {
      expect(Math.abs(h.y - nativeY)).toBeLessThan(1e-3)
      expect(Math.abs(h.d - nativeD)).toBeLessThan(1e-3)
    }

    // 128 m / 256 m seam: aligned vertices adopt coarse depth filtering so shared edges stay continuous.
    const ridgeCam = new T.Vector3(2612, 2200, -12240)
    settle(ridgeCam)
    const edgeA = readVisibleAt(3072, -12240)
    const edgeB = readVisibleAt(3072, -12224)
    const edgeMid = readVisibleAt(3072, -12232)
    expect(edgeA.length).toBeGreaterThanOrEqual(2)
    expect(edgeB.length).toBeGreaterThanOrEqual(2)
    expect(Math.abs(edgeA[0].y - edgeA[1].y)).toBeLessThan(1e-3)
    expect(Math.abs(edgeB[0].y - edgeB[1].y)).toBeLessThan(1e-3)
    expect(edgeMid.length).toBe(1)
    expect(Math.abs(edgeMid[0].y - 0.5 * (edgeA[0].y + edgeB[0].y))).toBeLessThan(1e-3)

    // 256 m / 512 m seam: when stitching raises a dry perimeter vertex wet, both adjoining fine triangles exist.
    const farCam = new T.Vector3(-21400, 1050, -4544)
    settle(farCam)
    const pos = waterMesh.geometry.getAttribute('position')
    const flow = waterMesh.geometry.getAttribute('flow')
    const idx = waterMesh.geometry.getIndex()!
    const drawCount = waterMesh.geometry.drawRange.count
    let touchingFineTris = 0
    for (let k = 0; k < drawCount; k += 3) {
      const a = idx.getX(k), b = idx.getX(k + 1), c = idx.getX(k + 2)
      if (flow.getW(a) < 0) continue
      const verts = [a, b, c]
      const hitsTarget = verts.some(
        (v) => Math.abs(pos.getX(v) - -20480) < 1e-3 && Math.abs(pos.getZ(v) - -4528) < 1e-3,
      )
      if (!hitsTarget) continue
      const xs = verts.map((v) => pos.getX(v))
      if (Math.min(...xs) < -20480) touchingFineTris++
    }
    const stitched = readVisibleAt(-20480, -4528)
    expect(stitched.length).toBe(1)
    expect(stitched[0].d).toBeGreaterThan(0)
    expect(touchingFineTris).toBeGreaterThanOrEqual(2)

    // Adjacent 128 m tiles sharing a corner next to a 256 m tile must agree symmetrically.
    const cornerCam = new T.Vector3(-20684, 1127, -14464)
    settle(cornerCam)
    const sharedCorner = readVisibleAt(-20224, -14464)
    expect(sharedCorner.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < sharedCorner.length; i++) {
      expect(Math.abs(sharedCorner[i].y - sharedCorner[0].y)).toBeLessThan(1e-3)
      expect(Math.abs(sharedCorner[i].d - sharedCorner[0].d)).toBeLessThan(1e-3)
    }

    // 32 m / 64 m creek seam: tributary shading weight must stitch alongside height and depth.
    const creekCam = new T.Vector3(-20736, 320, -4210)
    settle(creekCam)
    const creekA = readVisibleAt(-20824, -4288)
    const creekB = readVisibleAt(-20820, -4288)
    const creekMid = readVisibleAt(-20822, -4288)
    expect(creekA.length).toBeGreaterThanOrEqual(2)
    expect(creekB.length).toBeGreaterThanOrEqual(2)
    expect(creekMid.length).toBe(1)
    expect(Math.abs(creekMid[0].t - 0.5 * (creekA[0].t + creekB[0].t))).toBeLessThan(1e-3)
  } finally {
    clock.mockRestore()
    mat.dispose()
    brushMat.dispose()
    waterPool.dispose()
    field.dispose()
  }
}, 30000) // Six full synchronous survey traversals on shared test workers.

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

it('keeps the muskeg diagonal level through dry-corner cells and feathers only the wet channel', async () => {
  await loadRegion(async (r, c) =>
    gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)), undefined, true)
  // The westbound scorecard sees four successive 20 m diagonal links.
  for (let x = 12660; x <= 12740; x++) {
    const z = x - 6860
    expect(signedInland(x, z)).toBeGreaterThan(.2)
    expect(contactHeight(x, z)).toBeCloseTo(75.7, 4)
  }
  for (const size of [64, 128]) {
    const tile = terrainPatch(12672, 5760, size)
    const water = channelGeometry(tile, altitude)!
    const { position, flow } = water.attributes
    let wet = 0
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getZ(i)
      if (x > 12740 || Math.abs(z - x + 6860) > 8 || flow.getZ(i) < .14) continue
      expect(flow.getW(i)).toBeGreaterThan(0)
      expect(position.getY(i)).toBeCloseTo(75.7, 3)
      wet++
    }
    expect(wet).toBeGreaterThan(6)
    tile.dispose()
    water.dispose()
  }
  const body = fragmentShader.match(/float creekCoverage\([^)]*\)\{([^}]+)\}/)![1]
  const coverage = new Function('smoothstep', 'depth', 'depthPixel', body)
  expect(coverage(smooth, -.1, .1)).toBe(0)
  expect(coverage(smooth, 0, .1)).toBe(0)
  expect(coverage(smooth, .1, .1)).toBeGreaterThan(0)
  expect(coverage(smooth, .1, .1)).toBeLessThan(.4)
  expect(coverage(smooth, .33, .05)).toBe(1)
  // Mixed lake/stream outlet must preserve lake-level reconstruction so winter contact matches ice.
  const outletX = -4880, outletZ = -21025
  const outletY = altitude(outletX, outletZ) + signedInland(outletX, outletZ)
  expect(contact(outletX, outletZ, { name: 'winter', ...seasons.winter }).height).toBeCloseTo(outletY, 4)
  const outletTile = terrainPatch(Math.floor(outletX / 32) * 32, Math.floor(outletZ / 32) * 32, 32)
  const outletWater = channelGeometry(outletTile, altitude)!
  const op = outletWater.attributes.position
  const { flow: outletFlow, response } = outletWater.attributes
  let ySouth = NaN, yNorth = NaN, lakeSamples = 0
  for (let i = 0; i < op.count; i++) {
    // Mixed outlet cells can have a stream as their nearest runoff node.
    // The lake side still receives only wind, even outside winter.
    if (response.getX(i) < 0 && outletFlow.getZ(i) > 0) {
      expect(outletFlow.getX(i) ** 2 + outletFlow.getY(i) ** 2).toBe(0)
      expect(outletFlow.getW(i)).toBe(0)
      lakeSamples++
    }
    if (Math.abs(op.getX(i) - outletX) > 1e-3) continue
    if (Math.abs(op.getZ(i) - (outletZ - 1)) < 1e-3) yNorth = op.getY(i)
    if (Math.abs(op.getZ(i) - (outletZ + 1)) < 1e-3) ySouth = op.getY(i)
  }
  expect(lakeSamples).toBeGreaterThan(0)
  expect(0.5 * (yNorth + ySouth)).toBeCloseTo(outletY, 3)
  expect(outletY).toBeCloseTo(1051.05, 3)
  outletTile.dispose()
  outletWater.dispose()
  // Adjacent stream boundary north of that mixed lake cell must stay continuous with no 3.2 m jump.
  const streamX = -4888, streamZ = -21041
  const streamY = contact(streamX, streamZ, { name: 'winter', ...seasons.winter }).height
  const streamTile = terrainPatch(Math.floor(streamX / 32) * 32, Math.floor(streamZ / 32) * 32, 32)
  const streamWater = channelGeometry(streamTile, altitude)!
  const sp = streamWater.attributes.position
  let syNorth = NaN, sySouth = NaN
  for (let i = 0; i < sp.count; i++) {
    if (Math.abs(sp.getX(i) - streamX) > 1e-3) continue
    if (Math.abs(sp.getZ(i) - (streamZ - 1)) < 1e-3) syNorth = sp.getY(i)
    if (Math.abs(sp.getZ(i) - (streamZ + 1)) < 1e-3) sySouth = sp.getY(i)
  }
  expect(0.5 * (syNorth + sySouth)).toBeCloseTo(streamY, 3)
  expect(streamY).toBeCloseTo(1059.9, 2)
  // Bed elevation and signed depth must stay continuous across the shared z = -21040 cell edge.
  expect(Math.abs(altitude(streamX, -21040 - 1e-4) - altitude(streamX, -21040 + 1e-4))).toBeLessThan(1e-3)
  expect(Math.abs(signedInland(streamX, -21040 - 1e-4) - signedInland(streamX, -21040 + 1e-4))).toBeLessThan(1e-3)
  streamTile.dispose()
  streamWater.dispose()
})
