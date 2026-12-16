// @ts-ignore Node typings are omitted from the browser project.
import { existsSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { blend, smooth } from '../land'
import { highCountry, slabs } from './alpine/material'
import terrainSource from './terrain.ts?raw'
import { buildReliefBytes } from './fields'
import { createPbrTerrain, PBR_LAYERS, pbrTerrainLib, terrainLighting } from './pbrTerrain'

describe('buildReliefBytes', () => {
  it('encodes flat terrain as vertical normals and zero concavity', () => {
    const w = 11 // outSide = 6
    const head = new Uint16Array(w * w).fill(1000)
    const water = new Uint8Array(w * w)
    const bytes = buildReliefBytes(head, water, w)
    expect(bytes.length).toBe(6 * 6 * 4)
    const center = (3 * 6 + 3) * 4
    expect(Math.abs(bytes[center] - 128)).toBeLessThanOrEqual(1)
    expect(Math.abs(bytes[center + 1] - 128)).toBeLessThanOrEqual(1)
    expect(Math.abs(bytes[center + 2] - 128)).toBeLessThanOrEqual(1)
    expect(Math.abs(bytes[center + 3] - 128)).toBeLessThanOrEqual(1)
  })

  it('matches analytic slope normals and distinguishes concave gullies from convex ridges', () => {
    const w = 11
    const head = new Uint16Array(w * w)
    const water = new Uint8Array(w * w)
    // Pure east-rising 45-degree plane: 20 m per cell = 200 dm per cell
    for (let z = 0; z < w; z++)
      for (let x = 0; x < w; x++) head[z * w + x] = 1000 + x * 200
    const slopeBytes = buildReliefBytes(head, water, w)
    const c = (2 * 6 + 2) * 4 // x=4, z=4
    const nx = (slopeBytes[c] / 255) * 2 - 1
    const nz = (slopeBytes[c + 1] / 255) * 2 - 1
    expect(nx).toBeCloseTo(-Math.SQRT1_2, 2)
    expect(nz).toBeCloseTo(0, 2)

    // Concave gully at (4, 4)
    const gully = new Uint16Array(w * w).fill(2000)
    gully[4 * w + 4] = 1900 // 10 m deeper than 20 m neighbors
    const gullyBytes = buildReliefBytes(gully, water, w)
    expect(gullyBytes[c + 2]).toBeGreaterThan(200)

    // Convex ridge at (4, 4)
    const ridge = new Uint16Array(w * w).fill(2000)
    ridge[4 * w + 4] = 2100
    const ridgeBytes = buildReliefBytes(ridge, water, w)
    expect(ridgeBytes[c + 2]).toBeLessThan(55)
  })

  it('uses bed elevation under inland water and leaves tidal code 255 unsubtracted', () => {
    const w = 11
    const head = new Uint16Array(w * w).fill(2000)
    const water = new Uint8Array(w * w)
    // 10 m lake depth at (4, 4) -> bed drops by 10 m -> concave depression
    water[4 * w + 4] = 100
    const lakeBytes = buildReliefBytes(head, water, w)
    const c = (2 * 6 + 2) * 4
    expect(lakeBytes[c + 2]).toBeGreaterThan(200)

    // Tidal code 255 does not subtract depth
    const tide = new Uint8Array(w * w)
    tide[4 * w + 4] = 255
    const tideBytes = buildReliefBytes(head, tide, w)
    expect(Math.abs(tideBytes[c + 2] - 128)).toBeLessThanOrEqual(1)
  })
})

describe('createPbrTerrain', () => {
  it('provides 5-layer neutral placeholders in headless environments and disposes cleanly', async () => {
    const pbr = createPbrTerrain()
    await pbr.ready
    expect(pbr.albedo.value.image.depth).toBe(PBR_LAYERS)
    expect(pbr.normal.value.image.depth).toBe(PBR_LAYERS)
    pbr.dispose()
  })

  it('packs linear luminance beside unchanged normal and cavity bytes in all five layers', async () => {
    // Use one texel per layer and pass both strips through the real decode
    // and placeholder replacement path, including the asynchronous swap.
    const close = vi.fn()
    vi.stubGlobal('document', {})
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, blob: () => url }))
    vi.stubGlobal('createImageBitmap', async (url: string) => ({ width: 1, height: PBR_LAYERS, url, close }))
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        let data: number[]
        return {
          drawImage({ url }: { url: string }) {
            data = Array.from({ length: PBR_LAYERS }, (_, i) =>
              url.endsWith('normal.webp') ? [106, 171, 70 + i, 255] : [255, 128, 0, 255]).flat()
          },
          getImageData: () => ({ data }),
        }
      }
    })
    try {
      const pbr = createPbrTerrain()
      const old = pbr.normal.value
      expect(await pbr.ready).toBe(true)
      expect(pbr.normal.value).not.toBe(old)
      expect(close).toHaveBeenCalledTimes(2)
      const albedo = pbr.albedo.value.image.data
      const normal = pbr.normal.value.image.data
      expect(albedo).toBeInstanceOf(Uint8Array)
      expect(normal).toBeInstanceOf(Uint8Array)
      for (let i = 0; i < PBR_LAYERS; i++) {
        const start = i * 4
        expect(albedo?.slice(start, start + 4)).toEqual(Uint8Array.of(255, 55, 0, 70 + i))
        expect(normal?.slice(start, start + 4)).toEqual(Uint8Array.of(106, 171, 70 + i, 93))
      }
      pbr.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses explicit textureGrad everywhere and ships packed CC0 assets', () => {
    expect(pbrTerrainLib).not.toMatch(/\btexture(2D)?\s*\(/)
    expect(pbrTerrainLib).toContain('textureGrad(')
    expect(existsSync('public/textures/terrain/albedo.webp')).toBe(true)
    expect(existsSync('public/textures/terrain/normal.webp')).toBe(true)
    expect(existsSync('public/textures/terrain/LICENSE.txt')).toBe(true)
  })

  it('keeps non-zero normalized triplanar weights on steep 2-axis and 3-axis diagonal normals', () => {
    const match = highCountry.match(/vec3 planes = abs\(axis\);[\s\S]*?if\(rock>0\./)
    expect(match).not.toBeNull()
    const evalPlanes = (ax: number, ay: number, az: number) => {
      const len = Math.hypot(ax, ay, az)
      let px = Math.abs(ax / len) ** 6
      let py = Math.abs(ay / len) ** 6
      let pz = Math.abs(az / len) ** 6
      // Mirror the exact order in highCountry: normalize before subtracting 0.06, then renormalize.
      const beforeThreshold = match![0].indexOf('dot(planes,vec3(1.))')
      const thresholdPos = match![0].indexOf('planes-.06')
      expect(beforeThreshold).toBeGreaterThan(-1)
      expect(beforeThreshold).toBeLessThan(thresholdPos)
      const s0 = Math.max(1e-4, px + py + pz)
      px /= s0
      py /= s0
      pz /= s0
      px = Math.max(0, px - 0.06)
      py = Math.max(0, py - 0.06)
      pz = Math.max(0, pz - 0.06)
      const s1 = Math.max(1e-4, px + py + pz)
      return [px / s1, py / s1, pz / s1]
    }
    const cases: [number, number, number][] = [
      [1, 1, 1],
      [-1, 1, -1],
      [-1, 0, 1],
      [1, .05, -1],
      [1, 1, 0],
      [0, 1, 0],
      [0.6, 0.57, 0.56],
    ]
    for (const [x, y, z] of cases) {
      const w = evalPlanes(x, y, z)
      expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 5)
      if (Math.abs(x) === Math.abs(z)) expect(w[0]).toBeCloseTo(w[2], 5)
      expect(Math.max(...w)).toBeGreaterThanOrEqual(1 / 3 - 1e-5)
    }
  })
})

it('keeps the existing terrain tap budget and takes derivatives before branching', () => {
  const fragment = terrainSource.slice(terrainSource.indexOf('bool submerged'))
  const branches = fragment.slice(fragment.indexOf('if(!submerged')) + highCountry + slabs + pbrTerrainLib + terrainLighting
  expect(branches).not.toMatch(/\b(?:texture2D|texture|fwidth|dFdx|dFdy)\s*\(/)
  expect(branches.match(/\btexture(?:Grad|Lod)\s*\(/g)!.length).toBeLessThanOrEqual(13 + 8 + 8)
  for (const sample of ['hexPbr', 'triHexPbr', 'triDetailPbr', 'slabField']) {
    expect((fragment + highCountry).split(sample + '(')).toHaveLength(2)
  }
})

it('concentrates the GGX reflection on wet rock and stays finite at grazing angles', () => {
  const body = terrainLighting.match(/float terrainGGX\([^)]*\)\s*\{([^}]+)\}/)![1]
  const ggx = new Function('alpha', 'nl', 'nv', 'nh', 'mix', 'max', body.replaceAll('float ', 'const '))
  const response = (roughness: number, nl: number, nv: number, nh: number) =>
    ggx(roughness ** 2, nl, nv, nh, blend, Math.max)
  for (const roughness of [.32, .46, .7, .94, 1]) {
    expect(response(roughness, 1, 1, 1)).toBeCloseTo(.25 / roughness ** 4, 6)
    for (const nl of [0, .001, .5, 1]) for (const nv of [0, .001, .5, 1]) {
      const value = response(roughness, nl, nv, 1)
      expect(Number.isFinite(value) && value >= 0).toBe(true)
      expect(value).toBeCloseTo(response(roughness, nv, nl, 1), 6)
    }
  }
  expect(response(.42, 1, 1, 1)).toBeGreaterThan(10 * response(.9, 1, 1, 1))
  expect(response(.42, 1, 1, .6)).toBeLessThan(response(.9, 1, 1, .6))
})

it('keeps the two snow taps behind the final mask and the close octave out of snow placement', () => {
  const snowGate = highCountry.indexOf('if(snow>.02)')
  expect(snowGate).toBeGreaterThan(highCountry.indexOf('snow *= min('))
  const snowSamples = highCountry.match(/textureGrad\(pbr[^;]*?,4\.\)[^;]*;/g)!
  expect(snowSamples).toHaveLength(2)
  for (const tap of snowSamples) expect(highCountry.indexOf(tap)).toBeGreaterThan(snowGate)
  const detail = pbrTerrainLib.split('vec4 rockDetail(')[1].split('return d;')[0]
  expect(detail.match(/textureGrad\(/g)).toHaveLength(2)
  expect(detail.split('if(nearWeight>0.)')[1].match(/\bd(?:\.\w+)?\s*[+]*=/g)).toEqual(['d.xy +=', 'd.a +='])
})

it('increases bedding and micro-normal contrast on steep diagonal rock, leaving flats unchanged', () => {
  // Execute the shader arithmetic on one tangent component, isolating
  // each octave with a unit impulse and neutral procedural relief.
  const gain = highCountry.match(/float facets = [^]*?float reliefGain = [^;]+;/)![0]
  const fracture = highCountry.match(/fracture = midGrad[^;]+;/)![0]
  const run = new Function('smoothstep', 'mix', 'slope', 'rockCav', 'midGrad', 'fineGrad', `
    const midPbr = { a: rockCav }, macroGrad = 0, rough = {}, vec3 = () => 0;
    const cliff = 0, subalpine = 0, farBoost = 1, fan = 0, cutbank = 0;
    let fracture;
    ${gain.replaceAll('float ', 'const ')}
    ${fracture}
    return { reliefGain, fracture };
  `)
  for (const slope of [0.35, 1 / Math.sqrt(3), Math.SQRT1_2]) {
    const cavity = run(smooth, blend, slope, .35, 1, 0)
    const high = run(smooth, blend, slope, .85, 0, 1)
    expect(cavity.reliefGain).toBeGreaterThan(.6)
    expect(high.reliefGain / cavity.reliefGain).toBeGreaterThan(1.5)
    expect(cavity.fracture).toBeGreaterThan(1.68)
    expect(high.fracture).toBeGreaterThan(1.1)
  }
  expect(run(smooth, blend, 1, .35, 1, 0)).toEqual({ reliefGain: 1, fracture: .96 })
})

it('scours windward rock even under deep snow, keeps lee pockets bright, and never expands snow texture fetches', () => {
  const drift = highCountry.match(/float windward = [^]*?snow \*= [^;]+;/)![0]
  const cover = new Function('smoothstep', 'clamp', 'lee', 'snow', 'crest', 'hollow', 'chute', 'cliff', `
    const cornice = crest * lee, bedding = .6;
    const midPbr = { a: .66 }, macroPbr = { a: .62 }, max = Math.max, min = Math.min;
    ${drift.replaceAll('float ', 'const ')}
    return snow;
  `)
  const cl = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  expect(cover(smooth, cl, 0, 1, 1, 0, .3, 0)).toBeLessThan(.12)
  expect(cover(smooth, cl, 1, .72, 1, 0, .3, 0)).toBeGreaterThan(.85)
  expect(cover(smooth, cl, 1, 0, 1, 0, .3, 0)).toBe(0)
  // Incoming snow 0.21 in a bare hollow/chute must stay 0 so snow PBR texture fetches never expand.
  expect(cover(smooth, cl, 1, .21, 0, 1, 1, 0)).toBe(0)
  // Even a pixel just below the 0.02 snow-texture threshold must never cross 0.02 under max lee/hollow bias.
  expect(cover(smooth, cl, 1, .39, 0, 1, .1, 0)).toBeLessThanOrEqual(.02)
  // Steep cliff-attenuated hollow whose baseline post-attenuation snow is <= 0.02 must never cross 0.02.
  expect(cover(smooth, cl, 1, .442526, 0, 1, 1, .941777)).toBeLessThanOrEqual(.02)
})

it('separates ochre flats, red heath, pale convex ribs and darker wet hollows before crown blending', () => {
  const body = terrainSource.match(/float openings = [^]*?surfaceRoughness -= [^;]+;/)![0]
  const run = new Function('smoothstep', 'mix', 'vec3', 'upland', 'south', 'worldCurv', 'dampSlope', `
    const broad = { b: .5 }, rough = broad, grain = broad, land = { z: 0 }, slope = 1;
    const hollowGround = Math.max(0, worldCurv);
    let surfaceRoughness = .94;
    ${body.replace(/\b(float|vec3)\s+/g, 'let ')}
    return [moss, surfaceRoughness];
  `)
  function site(height: number, south: number, curvature: number, damp: number) {
    const rgb = [0, 1, 2].map(i => run(smooth, blend, (...rgb: number[]) => rgb[i], height, south, curvature, damp))
    return { r: rgb[0][0], g: rgb[1][0], b: rgb[2][0], roughness: rgb[0][1] }
  }
  const meadow = site(0, 0, 0, .3), heath = site(1, 1, 0, 0)
  const rib = site(1, 1, -.5, 0), draw = site(1, 1, .5, .7)
  expect(meadow.r).toBeGreaterThan(meadow.g)
  expect(meadow.g).toBeGreaterThan(2 * meadow.b)
  expect(heath.r).toBeGreaterThan(1.7 * heath.g)
  expect(heath.r).toBeLessThan(2.5 * heath.g)
  expect(rib.g).toBeGreaterThan(rib.r)
  expect(rib.b).toBeGreaterThan(2.5 * heath.b)
  expect(draw.g).toBeLessThan(.5 * meadow.g)
  expect(draw.roughness).toBeLessThan(rib.roughness)
})
