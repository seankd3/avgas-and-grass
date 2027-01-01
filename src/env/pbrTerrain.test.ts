// @ts-ignore Node typings are omitted from the browser project.
import { existsSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { blend, clamp, smooth } from '../land'
import { slabs } from './alpine/material'
import { strata } from './alpine/strata'
import terrainSource from './terrain.ts?raw'
import { buildReliefBytes } from './relief'
import { createPbrTerrain, highCountry, PBR_LAYERS, pbrTerrainLib, terrainLighting } from './pbrTerrain'
import { turfPatch } from './flora/carpet'
import { groundRelief } from './tundra'

describe('buildReliefBytes', () => {
  it('encodes flat terrain as vertical normals and zero concavity', () => {
    const w = 11
    const head = new Uint16Array(w * w).fill(1000)
    const water = new Uint8Array(w * w)
    const bytes = buildReliefBytes(head, water, w, 20)
    expect(bytes.length).toBe(w * w * 4)
    const center = (6 * w + 6) * 4
    expect(Math.abs(bytes[center] - 128)).toBeLessThanOrEqual(1)
    expect(Math.abs(bytes[center + 1] - 128)).toBeLessThanOrEqual(1)
    expect(Math.abs(bytes[center + 2] - 128)).toBeLessThanOrEqual(1)
    expect(bytes[center + 3]).toBe(255) // open sky
  })

  it('matches analytic slope normals and distinguishes concave gullies from convex ridges', () => {
    const w = 11
    const head = new Uint16Array(w * w)
    const water = new Uint8Array(w * w)
    // Pure east-rising 45-degree plane: 20 m per cell = 200 dm per cell
    for (let z = 0; z < w; z++)
      for (let x = 0; x < w; x++) head[z * w + x] = 1000 + x * 200
    const slopeBytes = buildReliefBytes(head, water, w, 20)
    const c = (4 * w + 4) * 4 // x=4, z=4
    const nx = (slopeBytes[c] / 255) * 2 - 1
    const nz = (slopeBytes[c + 1] / 255) * 2 - 1
    expect(nx).toBeCloseTo(-Math.SQRT1_2, 2)
    expect(nz).toBeCloseTo(0, 2)

    // Concave gully at (4, 4)
    const gully = new Uint16Array(w * w).fill(2000)
    gully[4 * w + 4] = 1900 // 10 m deeper than 20 m neighbors
    const gullyBytes = buildReliefBytes(gully, water, w, 20)
    expect(gullyBytes[c + 2]).toBeGreaterThan(200)
    expect(gullyBytes[c + 3]).toBeLessThan(250) // its walls hide some sky

    // Convex ridge at (4, 4)
    const ridge = new Uint16Array(w * w).fill(2000)
    ridge[4 * w + 4] = 2100
    const ridgeBytes = buildReliefBytes(ridge, water, w, 20)
    expect(ridgeBytes[c + 2]).toBeLessThan(55)
    expect(ridgeBytes[c + 3]).toBe(255)
  })

  it('uses bed elevation under inland water and leaves tidal code 255 unsubtracted', () => {
    const w = 11
    const head = new Uint16Array(w * w).fill(2000)
    const water = new Uint8Array(w * w)
    // 10 m lake depth at (4, 4) -> bed drops by 10 m -> concave depression
    water[4 * w + 4] = 100
    const lakeBytes = buildReliefBytes(head, water, w, 20)
    const c = (4 * w + 4) * 4
    expect(lakeBytes[c + 2]).toBeGreaterThan(200)

    // Tidal code 255 does not subtract depth
    const tide = new Uint8Array(w * w)
    tide[4 * w + 4] = 255
    const tideBytes = buildReliefBytes(head, tide, w, 20)
    expect(Math.abs(tideBytes[c + 2] - 128)).toBeLessThanOrEqual(1)
  })
})

describe('createPbrTerrain', () => {
  it('provides 5-layer neutral placeholders in headless environments and disposes cleanly', async () => {
    const pbr = createPbrTerrain()
    await pbr.ready
    expect(pbr.albedo.value.image.depth).toBe(PBR_LAYERS)
    expect(pbr.normal.value.image.depth).toBe(PBR_LAYERS)
    expect(pbr.albedo.value.anisotropy).toBe(8)
    expect(pbr.normal.value.anisotropy).toBe(8)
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

it('conserves height and albedo when weak hex and projection taps drop out', () => {
  const body = pbrTerrainLib.match(/vec3 trimWeights\([^{]+\)\{([^}]+)\}/)![1]
  const trim = new Function('weights', 'cutoff', 'dot', 'vec3', 'max', body
    .replace('vec3 activeWeights = max(vec3(0.),weights-', 'const activeWeights = weights.map(w => max(0,w-')
    .replace('vec3(1.)));', 'vec3(1.))));')
    .replace(/return activeWeights (.*);/, 'return activeWeights.map(w => w $1);'))
  const sum = (ws: number[]) => ws.reduce((s, v) => s + v, 0)
  for (const cutoff of [.025, .05]) {
    for (const scale of [1, 3 ** -5]) {
      for (const weak of [0, cutoff - 1e-6, cutoff, cutoff + 1e-6, 1 / 3]) {
        const w = trim([weak, weak, 1 - 2 * weak].map(x => x * scale), cutoff, sum, Number, Math.max)
        expect(sum(w)).toBeCloseTo(1, 7)
        expect(Math.min(...w)).toBeGreaterThanOrEqual(0)
        if (weak <= cutoff) expect(w[0]).toBeCloseTo(0, 7)
        if (weak < .1) expect(w[2]).toBeGreaterThan(.99999)
        else expect(w[2]).toBeCloseTo(1 / 3, 7)
      }
    }
  }
})

it('keeps derivatives outside branches and limits extra bed reads to the near ray and a single sun tap', () => {
  const fragment = terrainSource.slice(terrainSource.indexOf('bool submerged'))
  // Texture gradients precede the branching material pass. Its final normal
  // is only available after all lanes have rejoined, at top level.
  const filter = 'vec3 dxN = dFdx(wNorm), dyN = dFdy(wNorm);'
  const normals = fragment.slice(fragment.indexOf('#include <normal_fragment_maps>'), fragment.indexOf(filter))
  expect(normals).toContain('vec3 wNorm = normalize(')
  expect(normals.match(/{/g)?.length).toBe(normals.match(/}/g)?.length)
  const branches = fragment.slice(fragment.indexOf('if(!submerged')).replace(filter, '') + highCountry + slabs + strata + pbrTerrainLib + terrainLighting
  expect(branches).not.toMatch(/\b(?:texture2D|texture|fwidth|dFdx|dFdy)\s*\(/)
  const ray = fragment.match(/if\(dist<28\.\)\{[^]*?uv = bedHit\([^;]+;\s*\}\s*\}/)![0]
  expect(ray).toContain('max(abs(viewDir.y),.25)')
  expect(ray).toContain('1.-smoothstep(16.,28.,dist)')
  expect(ray).toContain('float span = max(length(dx),length(dy));')
  expect(ray).toContain('bedHit(uv,vec2(span,0.),vec2(0.,span),under,ray)')
  expect(fragment).toContain('grit = textureGrad(bed,vec3(uv,under),dx,dy)')
  expect(fragment.match(/bedHit\(/g)).toHaveLength(1)
  const sun = fragment.match(/if\(dist<24\. && [^{}]+\{[^{}]+\}/)![0]
  expect(sun.match(/textureGrad\(bed,/g)).toHaveLength(1)
  expect(sun).toContain('1.-smoothstep(16.,24.,dist)')
  const edgeBand = fragment.match(/if\(mineral>\.01 && mineral<\.99\)\{[^{}]+\}/)![0]
  expect(edgeBand.match(/textureGrad\(bed,/g)).toHaveLength(1)
  expect(fragment.replace(sun, '').replace(edgeBand, '').match(/textureGrad\(bed,/g)).toHaveLength(1)
  expect(pbrTerrainLib.match(/textureGrad\(bed,/g)).toHaveLength(2)
  expect(fragment).toContain('if(dist<24.) material.sunVisibility *= microShade;')
  const detail = pbrTerrainLib.split('vec4 rockDetail(')[1].split('return d;')[0]
  expect(detail.match(/textureGrad\(/g)).toHaveLength(1)
  const cliff = highCountry.match(/if\(closeWall>0\.\)\{[^{}]+\}/)![0]
  expect(highCountry).toContain('max(facets,.75)*(1.-.3*fan)*(1.-snow)*(1.-smoothstep(95.,280.,dist))')
  expect(cliff.match(/triDetailPbr\(/g)).toHaveLength(1)
  expect((fragment + highCountry.replace(cliff, '')).split('triDetailPbr(')).toHaveLength(2)
  // Far from home a world coordinate steps by centimetres, which would show in anything this fine.
  expect(highCountry).not.toMatch(/\bdrawn\/(fineScale|scale|\d)/)
  // Neighbouring ground and patches are read only where they meet.
  expect(turfPatch.match(/textureGrad\(/g)).toHaveLength(2)
  expect(turfPatch.match(/Share>\.01/g)).toHaveLength(2)
  expect((fragment + highCountry).split('slabField(')).toHaveLength(2)
  // One print of the cliff photograph near by, one in the middle and two farther off, never more than two at a place.
  expect(highCountry.split('cliffPhoto(')).toHaveLength(5)
})

it('interpolates the first bed crossing, anchors a neutral mip, and avoids skipping raised gravel', () => {
  // Execute the actual GLSL bedHit body along the x axis (y=0) against
  // controlled and real generated gravel height fields (including trilinear mips).
  const body = pbrTerrainLib.match(/vec2 bedHit\([^]*?\)\{([^]*?)\n  \}/)![1]
  const hit1D = new Function('uv', 'dx', 'dy', 'ray', 'textureGrad', `
    const bed = 0, layer = 0, vec3 = x => x, max = Math.max, min = Math.min;
    const length = Math.abs, abs = Math.abs, floor = Math.floor, ceil = Math.ceil;
    const log2 = Math.log2, exp2 = x => Math.pow(2, x);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    ${body
      .replace(/\b(float|int|vec2) /g, 'let ')
      .replace(/\b(g|dg|adg)\.y\b/g, '0')
      .replace(/\b(g|dg|adg)\.x\b/g, '$1')}
  `)
  // Constant height field across realistic grazing mip footprints and mip 0.
  for (const [ray, foot] of [[-.018, .004], [0, 0], [.018, .004], [.004, 0]] as const) {
    for (const b of [0, .18, .5, .73, 1]) {
      expect(hit1D(.5, foot, 0, ray, () => ({ b }))).toBeCloseTo(.5 + ray * (b - .5), 7)
    }
  }
  const crown = hit1D(.5, .004, 0, .018, (_: number, u: number) => ({ b: u > .5015 ? .8 : .1 }))
  expect(crown).toBeCloseTo(.5054, 7)

  // Verify broadened gravel aggregate survives mip 4 and bedHit stays
  // continuous across ray-length and fractional-mip crossovers on real stone peaks.
  const tex = groundRelief(false)
  expect(tex.anisotropy).toBe(8)
  const size = 1024
  const data = tex.image.data as Uint8Array
  const start = 4 * size * size
  const m0 = new Float32Array(size * size)
  for (let i = 0; i < size * size; i++) m0[i] = data[start + 4 * i + 2] / 255
  const mips: { n: number; d: Float32Array }[] = [{ n: size, d: m0 }]
  while (mips[mips.length - 1].n > 1) {
    const prev = mips[mips.length - 1], n = prev.n >> 1, d = new Float32Array(n * n)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        d[y * n + x] = 0.25 * (
          prev.d[(2 * y) * prev.n + 2 * x] + prev.d[(2 * y) * prev.n + 2 * x + 1] +
          prev.d[(2 * y + 1) * prev.n + 2 * x] + prev.d[(2 * y + 1) * prev.n + 2 * x + 1]
        )
    mips.push({ n, d })
  }
  const m4 = mips[4].d
  let m4Min = 1, m4Max = 0
  for (let i = 0; i < m4.length; i++) {
    if (m4[i] < m4Min) m4Min = m4[i]
    if (m4[i] > m4Max) m4Max = m4[i]
  }
  expect(m4Max - m4Min).toBeGreaterThan(0.18)

  const sampleMip = (level: number, u: number, v: number) => {
    const { n, d } = mips[level], mask = n - 1
    const x = u * n - 0.5, y = v * n - 0.5
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
    const g = (ix: number, iy: number) => d[(ix & mask) + (iy & mask) * n]
    const a = g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx
    const b = g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx
    return a * (1 - fy) + b * fy
  }
  const sampleTrilinear = (row: number) => (_: number, u: number, dx: number, dy: number) => {
    const v = (row + 0.5) / size
    const lod = Math.max(0, Math.log2(Math.max(1, Math.max(Math.abs(dx), Math.abs(dy)) * size)))
    const l0 = Math.min(mips.length - 1, Math.floor(lod))
    const l1 = Math.min(mips.length - 1, l0 + 1)
    const f = lod - l0
    return { b: sampleMip(l0, u, v) * (1 - f) + sampleMip(l1, u, v) * f }
  }
  // Find a tall aggregate peak in row 9 and test continuity across ray and mip boundaries.
  let peakX = 0
  for (let x = 0; x < size; x++) if (m0[9 * size + x] > m0[9 * size + peakX]) peakX = x
  expect(m0[9 * size + peakX]).toBeGreaterThan(0.75)
  const r9 = sampleTrilinear(9)
  const u9 = ((peakX - 1 + size) % size + 0.5) / size
  const h406 = hit1D(u9, 0, 0, 4.06 / size, r9)
  const h410 = hit1D(u9, 0, 0, 4.10 / size, r9)
  expect(Math.abs((h410 - h406) * size)).toBeLessThan(0.08)

  const h3999 = hit1D(u9, 0, 0, 3.999 / size, r9)
  const h4001 = hit1D(u9, 0, 0, 4.001 / size, r9)
  expect(Math.abs((h4001 - h3999) * size)).toBeLessThan(0.01)
  expect(Math.abs(r9(0, h4001, 0, 0).b - r9(0, h3999, 0, 0).b)).toBeLessThan(0.01)

  const f10000 = hit1D(u9, 1.0000 / size, 0, 3.999 / size, r9)
  const f10005 = hit1D(u9, 1.0005 / size, 0, 3.999 / size, r9)
  expect(Math.abs((f10005 - f10000) * size)).toBeLessThan(0.01)

  const f1999 = hit1D(u9, 1.999 / size, 0, 3.999 / size, r9)
  const f2001 = hit1D(u9, 2.001 / size, 0, 3.999 / size, r9)
  expect(Math.abs((f2001 - f1999) * size)).toBeLessThan(0.01)
  tex.dispose()
}, 15000)

it('fills fractures before crowns while preserving full, absent and distant layer coverage', () => {
  const body = pbrTerrainLib.match(/float heightSplat\([^{]+\{([^}]+)\}/)![1]
  const splat = new Function('cover', 'rise', 'fade', 'mix', 'clamp', 'smoothstep', body.replace('float ', 'const '))
  const weight = (cover: number, rise: number, fade = 1) => splat(cover, rise, fade, blend, clamp, smooth)
  for (const rise of [-1, -.1, 0, .1, 1]) {
    expect(weight(0, rise)).toBe(0)
    expect(weight(1, rise)).toBe(1)
    expect(weight(.42, rise, 0)).toBe(.42)
    expect(weight(.42, rise)).toBeLessThanOrEqual(weight(.55, rise))
  }
  expect(weight(.5, .18)).toBeGreaterThan(.95)
  expect(weight(.5, -.18)).toBeLessThan(.05)
  for (const mask of ['snow', 'rock', 'shore', 'bar', 'runway', 'gravel', 'growth', 'peat']) {
    expect(terrainSource + highCountry).toContain(`${mask} = heightSplat(${mask},`)
  }
})

it('concentrates the GGX reflection on wet rock and stays finite at grazing angles', () => {
  const body = terrainLighting.match(/float terrainGGX\([^)]*\)\s*\{([^}]+)\}/)![1]
  const ggx = new Function('alpha', 'nl', 'nv', 'nh', 'mix', 'max', body.replaceAll('float ', 'const '))
  const response = (roughness: number, nl: number, nv: number, nh: number) =>
    ggx(roughness ** 2, nl, nv, nh, blend, Math.max)
  for (const roughness of [.09, .32, .46, .7, .94, 1]) {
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

it('lets water mirror the sky at a grazing angle and dry rock hardly at all', () => {
  const body = terrainLighting.match(/float film = [^]*?float sky = [^;]*;/)![0]
  const run = new Function('mat', 'grazing', 'pow2', 'min', 'max', 'sqrt', 'exp2',
    body.replace(/\/\/.*$/gm, '').replaceAll('float ', 'const ') + 'return sky')
  const sky = (roughness: number, f0: number, facing: number) =>
    run({ alpha: roughness ** 2, specular: f0 / .021 }, 1 - facing, (x: number) => x * x, Math.min, Math.max, Math.sqrt, (x: number) => 2 ** x)
  expect(sky(.75, .04, 0)).toBeLessThan(.05)
  expect(sky(.09, .021, 0)).toBeGreaterThan(.25)
  // A milky veil once lay over every far slope, brighter than the dark rock under it.
  for (const facing of [.05, .15, .3]) expect(sky(.75, .04, facing)).toBeLessThan(.045)
  for (const roughness of [.09, .3, .6, .9, 1]) for (let facing = 0; facing <= 1; facing += .1) {
    expect(sky(roughness, .04, facing)).toBeGreaterThanOrEqual(0)
    expect(sky(roughness, .04, facing)).toBeLessThan(1)
  }
})

it('keeps both layer-four reads strictly inside the post-attenuation snow branch', () => {
  const source = highCountry.replace(/\/\/[^\n]*/g, '')
  const gate = /if\s*\(snow\s*>\s*\.02\)\s*\{([^{}]*)\}/.exec(source)!
  const attenuation = source.indexOf('snow *= min(')
  expect(attenuation).toBeGreaterThan(0)
  expect(gate.index).toBeGreaterThan(attenuation)
  const splat = source.indexOf('snow = heightSplat(')
  expect(splat).toBeGreaterThan(gate.index + gate[0].length)
  expect(splat).toBeLessThan(source.indexOf('fracture = mix(fracture,snowNormal,snow)'))
  const reads = /textureGrad\(pbr(?:Albedo|Normal),[^;]*?,4\.\)[^;]*;/g
  const all = source.match(reads)!
  expect(all).toHaveLength(2)
  expect(gate[1].match(reads)).toEqual(all)
  expect(all.map(tap => tap.split(',')[0])).toEqual(['textureGrad(pbrAlbedo', 'textureGrad(pbrNormal'])
})

function groundFilm({ rain = 0, soaked = 0, wet = 0, wear = 0, damp = 0, gravel = 1, rock = 0,
  baseRoughness, height = .5, slope = 1, worldCurv = 0, cavity = 0, rutDepth = 0,
  snow = 0, ice = 0, dist = 10, pool = 0, crownWeight = 0 }: {
    rain?: number; soaked?: number; wet?: number; wear?: number; damp?: number; gravel?: number; rock?: number
    baseRoughness?: number; height?: number; slope?: number; worldCurv?: number; cavity?: number
    rutDepth?: number; snow?: number; ice?: number; dist?: number; pool?: number; crownWeight?: number
  } = {}) {
  const aggregate = terrainSource.match(/surfaceRoughness = mix\(surfaceRoughness,[^;]*,gravel\);/)![0]
  const film = terrainSource.match(/float groundShare = [^]*?float sheen = [^;]*;/)![0]
  const flatten = terrainSource.match(/bump \*= [^;]*puddle[^;]*;/)![0]
  const site = {
    rain, soaked, wet, wear, damp, gravel, rock, height, slope, worldCurv, cavity, rutDepth, snow, ice, dist, pool, crownWeight,
    initRoughness: baseRoughness ?? (.94 - .04 * damp),
  }
  const run = new Function('mix', 'smoothstep', 'clamp', 'site', `
    const { ${Object.keys(site).join(', ')} } = site;
    let surfaceRoughness = initRoughness, bump = 1;
    const land = { w: ice }, iceCover = ice, icy = ice, wxHaze = { z: rain }, diffuseColor = { rgb: 1 };
    const grit = { b: height }, grain = { b: .5 }, groundHeight = .5, submerged = false;
    const wxDust = 0, wxSoaked = soaked, slick = 0, standing = 0, rainBed = 0, nearGround = 1-smoothstep(16,28,dist), { min, max } = Math;
    ${aggregate}
    ${film.replace(/#.*$/gm, '').replaceAll('float ', 'let ')}
    ${flatten}
    return { perceptual, sheen, puddle, bump, albedo: diffuseColor.rgb };
  `)
  return run(blend, smooth, clamp, site)
}

it('keeps dry tundra and gravel strictly matte, including depressions and worn tracks', () => {
  for (const gravel of [0, .5, 1]) for (const damp of [0, .5, 1]) for (const wear of [0, .5, 1]) {
    const dry = groundFilm({ gravel, damp, wear, rutDepth: wear, height: .1, worldCurv: 1 })
    expect(dry.perceptual).toBeGreaterThanOrEqual(.88)
    expect(dry.perceptual).toBeLessThanOrEqual(.94)
    expect(dry).toMatchObject({ sheen: 0, puddle: 0, bump: 1, albedo: 1 })
  }
})

it('preserves native wet-rock sheen and blends snow and ice continuously near the camera', () => {
  // Wet alpine rock (roughness 0.42) at 16 m in dry weather must keep its sheen.
  const wetRock = groundFilm({ gravel: 0, rock: 1, baseRoughness: .42, dist: 16 })
  expect(wetRock.perceptual).toBeCloseTo(.42, 6)
  expect(wetRock.sheen).toBeCloseTo(1.9, 6)
  // Dry rock has a surface as well: a dielectric reflects four hundredths head on, however rough.
  expect(groundFilm({ gravel: 0, rock: 1, baseRoughness: .94 }).sheen * .021).toBeCloseTo(.04, 3)
  expect(groundFilm({ gravel: 0, rock: 1, baseRoughness: .94, snow: 1 }).sheen * .021).toBeCloseTo(.021, 3)
  expect(wetRock.puddle).toBe(0)

  // Mixed rock/snow across snow = 0.5 must have no sheen discontinuity.
  const before = groundFilm({ gravel: 0, rock: .5, baseRoughness: .57, snow: .49, dist: 16 })
  const after = groundFilm({ gravel: 0, rock: .5, baseRoughness: .57, snow: .51, dist: 16 })
  expect(Math.abs(before.sheen - after.sheen)).toBeLessThan(.02)

  // Rainy mixed ground across snow/ice transitions blends puddle and sheen smoothly.
  for (const field of ['snow', 'ice'] as const) {
    const s48 = groundFilm({ gravel: 0, rain: 1, height: .2, dist: 16, [field]: .48 })
    const s52 = groundFilm({ gravel: 0, rain: 1, height: .2, dist: 16, [field]: .52 })
    expect(Math.abs(s48.sheen - s52.sheen)).toBeLessThan(.05)
    expect(Math.abs(s48.puddle - s52.puddle)).toBeLessThan(.05)
  }
})

it('pools rain and shore water in cavities, hollows and ruts while crowns stay rough', () => {
  for (const water of [{ rain: 1 }, { wet: 1 }]) {
    for (const low of [{ height: .24 }, { worldCurv: .95, height: .48 }, { cavity: .85, height: .48 }, { rutDepth: 1, height: .48 }]) {
      const film = groundFilm({ ...water, ...low })
      expect(film.perceptual).toBeCloseTo(.09)
      expect(film).toMatchObject({ sheen: 1, bump: 0, puddle: 1 })
      expect(film.albedo).toBeLessThan(1)
    }
    const raised = groundFilm({ ...water, height: .76, cavity: 1, worldCurv: 1, rutDepth: 1 })
    expect(raised.perceptual).toBeGreaterThanOrEqual(.88)
    expect(raised).toMatchObject({ sheen: 0, puddle: 0, bump: 1 })
    for (const excluded of [{ snow: .5 }, { ice: .5 }, { slope: .93 }, { pool: 1 }, { crownWeight: 1 }, { dist: 28 }]) {
      expect(groundFilm({ ...water, height: .2, ...excluded }).puddle).toBe(0)
    }
  }
})

it('retains a rain film in valley hollows while saturated hillsides drain', () => {
  const hillside = { gravel: 0, slope: .72, dist: 450, worldCurv: -.5 }
  const basin = { ...hillside, worldCurv: .9, slope: 1 }
  expect(groundFilm({ ...hillside, soaked: 1 })).toEqual(groundFilm(hillside))
  expect(groundFilm({ ...basin, soaked: 1 }).perceptual).toBeLessThan(.7)
  const storm = { ...hillside, rain: 1 }
  expect(groundFilm(storm).perceptual).toBeGreaterThan(groundFilm({ ...basin, rain: 1 }).perceptual)
  const plate = { ...storm, rock: 1, baseRoughness: .65 }
  expect(groundFilm({ ...plate, dist: 100 }).perceptual).toBeLessThan(.65)
  expect(groundFilm({ ...plate, dist: 1200 }).perceptual).toBeGreaterThan(.65)
})

it('spreads the glint of a broken surface without blurring still water', () => {
  const body = terrainLighting.match(/float terrainWidth\([^)]*\)\s*\{([^}]+)\}/)![1]
  const width = new Function('alpha', 'variance', 'pool', 'min', 'sqrt', body.replaceAll('float ', 'const '))
  const filtered = (variance: number, puddle = 0) => width(.3, variance, puddle, Math.min, Math.sqrt)
  expect(filtered(0)).toBeCloseTo(.3)
  expect(filtered(1, 1)).toBeCloseTo(.3)
  expect(filtered(.5)).toBeGreaterThan(filtered(.05))
  expect(filtered(100)).toBeLessThan(1)
  expect(terrainSource).toContain('TerrainMaterial(diffuseColor.rgb,filteredAlpha,')
})

it('increases bedding and micro-normal contrast on steep diagonal rock, leaving flats unchanged', () => {
  // Execute the shader arithmetic on one tangent component, isolating
  // each octave with a unit impulse and neutral procedural relief.
  const gain = highCountry.match(/float facets = [^]*?float reliefGain = [^;]+;/)![0]
  const fracture = highCountry.match(/fracture = midGrad[^;]+;/)![0]
  const run = new Function('smoothstep', 'mix', 'slope', 'rockCav', 'midGrad', 'fineGrad', `
    const midPbr = { a: rockCav }, macroGrad = 0, rough = {}, vec3 = () => 0;
    const wallRock = 0, cleft = 0, fan = 0, cutbank = 0;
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

it('exposes rock on steep lowland scarps and keeps thin glacier ice in their joints', () => {
  const scarp = highCountry.match(/float scarp = [^;]+;/)![0]
  const face = highCountry.match(/float outcropFace = [^;]+;/)![0]
  const loss = highCountry.match(/float rib = [^]*?iceBlend -= [^;]+;/)![0]
  const run = new Function('smoothstep', 'slope', 'extent', 'wallRock', 'cavity', `
    const { min, max } = Math, upland = 0, fan = 0, blocks = 0, fault = 0, rock = 1
    const facets = 1, joint = { b: cavity }, cleft = 1 - cavity
    let iceBlend = extent
    ${[scarp, face, loss].join('\n').replaceAll('float ', 'const ')}
    return { outcropFace, iceBlend }
  `)
  expect(run(smooth, .25, .5, 1, 1).outcropFace).toBe(1)
  expect(run(smooth, .85, .5, 0, 1)).toEqual({ outcropFace: 0, iceBlend: .5 })
  expect(run(smooth, .25, .5, 1, .3).iceBlend).toBe(.5)
  expect(run(smooth, .25, .5, 1, 1).iceBlend).toBeLessThan(.3)
  let prior = 0
  for (let i = 0; i <= 100; i++) {
    const extent = i / 100
    const { iceBlend } = run(smooth, .25, extent, 1, 1)
    expect(iceBlend).toBeGreaterThanOrEqual(prior)
    expect(iceBlend).toBeLessThanOrEqual(extent)
    prior = iceBlend
  }
  expect(prior).toBe(1)
})

it('filters unresolved ice splits when either pixel axis looks along the valley', () => {
  const block = highCountry.match(/float span = [^]*?float splitWeight = [^;]+;/)![0]
  const split = new Function('smoothstep', 'iceDx', 'iceDy', `
    const { max, abs: length } = Math, fall = 1
    ${block.replaceAll('float ', 'const ')}
    return splitWeight
  `)
  expect(split(smooth, .001, .001)).toBe(1)
  expect(split(smooth, .001, -.075)).toBe(0)
  expect(split(smooth, .075, .001)).toBe(0)
  expect(split(smooth, .001, .02)).toBeGreaterThan(0)
  expect(split(smooth, .001, .02)).toBeLessThan(1)
})

it('scours windward rock even under deep snow, keeps lee pockets bright, and never expands snow texture fetches', () => {
  const drift = highCountry.match(/float windward = [^]*?snow \*= [^;]+;/)![0]
  const mask = new Function('smoothstep', 'clamp', 'lee', 'snow', 'crest', 'hollow', 'chute', 'cliff', `
    const cornice = crest * lee, bedding = .6;
    const laidCav = .66, macroPbr = { a: .62 }, max = Math.max, min = Math.min;
    ${drift.replaceAll('float ', 'const ')}
    return { baseSnow, snow };
  `)
  const cover = (...args: number[]) => mask(smooth, clamp, ...args).snow
  expect(cover(0, 1, 1, 0, .3, 0)).toBeLessThan(.12)
  expect(cover(1, .72, 1, 0, .3, 0)).toBeGreaterThan(.85)
  expect(cover(1, 0, 1, 0, .3, 0)).toBe(0)
  // Incoming snow 0.21 in a bare hollow/chute must stay 0 so snow PBR texture fetches never expand.
  expect(cover(1, .21, 0, 1, 1, 0)).toBe(0)
  // Even a pixel just below the 0.02 snow-texture threshold must never cross 0.02 under max lee/hollow bias.
  expect(cover(1, .39, 0, 1, .1, 0)).toBeLessThanOrEqual(.02)
  // Steep cliff-attenuated hollow whose baseline post-attenuation snow is <= 0.02 must never cross 0.02.
  const cliff = .941777, incoming = .442526
  const drifts = .82*(.62-.66)+.62*(.60-.62)+.48-.54*cliff
  const before = smooth(.38, .62, incoming+1.75*incoming*(1-incoming)*drifts)
  const after = before*(1-.88*cliff*smooth(.08, .56, .58*.66))
  expect(before).toBeGreaterThan(.02)
  expect(after).toBeLessThanOrEqual(.02)
  const result = mask(smooth, clamp, 1, incoming, 0, 1, 1, cliff)
  expect(result.baseSnow).toBeCloseTo(after, 8)
  expect(result.snow).toBeLessThanOrEqual(.02)
  // The print of the rock jumps from block to block. Snow must not be cut off with it.
  const snowline = highCountry.slice(highCountry.indexOf('float laidCav'), highCountry.indexOf('stone *= 1.-.22*bareRib'))
  expect(snowline).not.toMatch(/midPbr|finePbr|rockCav/)
  // Nor may anything be judged by the flat face of a single triangle, or it comes out as a chequerboard.
  // Only the side a print is laid from may ask it, where the mesh turns far from the smooth slope.
  expect(terrainSource + highCountry).not.toMatch(/facet\.y/)
  expect((terrainSource + highCountry).match(/cross\(drawnD/g)).toHaveLength(1)
  expect(highCountry.match(/drawnFace/g)!.length).toBe(highCountry.slice(highCountry.indexOf('vec3 drawnFace'), highCountry.indexOf('rockPlanes = trimWeights')).match(/drawnFace/g)!.length)
})

it('separates ochre flats, red heath, pale convex ribs and darker wet hollows before crown blending', () => {
  const body = terrainSource.match(/float openings = [^]*?surfaceRoughness -= [^;]+;/)![0]
  const run = new Function('smoothstep', 'mix', 'vec3', 'upland', 'south', 'worldCurv', 'dampSlope', 'near', `
    const broad = { b: .5 }, rough = broad, grain = broad, land = { z: 0 }, slope = 1, crisp = near, fray = 0;
    const hollowGround = Math.max(0, worldCurv), min = Math.min;
    let surfaceRoughness = .94;
    ${body.replace(/\b(float|vec3)\s+/g, 'let ')}
    return [moss, surfaceRoughness];
  `)
  for (const near of [0, 1]) {
  function site(height: number, south: number, curvature: number, damp: number) {
    const rgb = [0, 1, 2].map(i => run(smooth, blend, (...rgb: number[]) => rgb[i], height, south, curvature, damp, near))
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
  expect(draw.roughness).toBeGreaterThanOrEqual(.88)
  expect(draw.roughness).toBeLessThan(rib.roughness)
  }
})

it('gates glacier ice extent above the sea-level waterfall pool rim while keeping headwall ice intact', () => {
  const line = terrainSource.match(/float extent = [^;]+;/)![0]
  const evalExtent = new Function('smoothstep', 'glacier', 'slope', 'y', `
    const rough = { b: .5 }, ground = { y };
    ${line.replace('float ', 'const ')}
    return extent;
  `)
  for (const y of [0, 2, 5, 10]) {
    expect(evalExtent(smooth, 0.7, 0.9, y)).toBe(0)
  }
  expect(evalExtent(smooth, 0.7, 0.9, 85)).toBeGreaterThan(0.5)
  // Whole ice goes on down to the tide.
  expect(evalExtent(smooth, 1, 0.9, 2)).toBeGreaterThan(0.9)
  expect(terrainSource).toContain('max(pool,max(snow,iceCover))')
})

it('fades mip-dead near moss before flight altitude while keeping macro tundra relief active', () => {
  const macroLine = terrainSource.match(/float macroVis = [^;]+;/)![0]
  const openLine = terrainSource.match(/float openGround = [^;]+;/)![0]
  const nearLine = terrainSource.match(/float nearVis = [^;]+;/)![0]
  const evalVis = new Function('smoothstep', 'dist', `
    const land = { z: 0 };
    ${[macroLine, openLine, nearLine].join('\n').replaceAll('float ', 'const ')}
    return { macroVis, nearVis };
  `)
  const flight = evalVis(smooth, 1000)
  expect(flight.nearVis).toBe(0)
  expect(flight.macroVis).toBe(1)
  const farFlight = evalVis(smooth, 4000)
  expect(farFlight.nearVis).toBe(0)
  expect(farFlight.macroVis).toBe(1)
  const walking = evalVis(smooth, 20)
  expect(walking.nearVis).toBe(1)
})

it('preserves runway-edge gravel contrast at mineral = 0.5 via dual-layer height splatting', () => {
  const contrastLine = terrainSource.match(/float contrast = [^;]+;/)![0]
  const splatBody = pbrTerrainLib.match(/float heightSplat\([^{]+\{([^}]+)\}/)![1]
  const edgeBlock = terrainSource.match(/float edgeRise = [^;]+;\s*if\(mineral>\.01 && mineral<\.99\)\{[^}]+\}/)![0]
  const evalEdge = new Function('smoothstep', 'mix', 'clamp', 'dist', 'mineral', 'gravelB', 'litterB', `
    const step = (e, x) => x < e ? 0 : 1;
    function heightSplat(cover, rise, fade){ ${splatBody.replace('float ', 'const ')} }
    const grain = { a: .5 };
    let grit = { b: mineral >= .5 ? gravelB : litterB };
    const textureGrad = (_s, uv) => ({ b: uv[2] >= .5 ? gravelB : litterB });
    const vec3 = (a, b, c) => [a, b, c];
    const uv = 0, dx = 0, dy = 0, bed = 0, floorLayer = 0;
    ${contrastLine.replace('float ', 'const ')}
    ${edgeBlock
      .replaceAll('vec4 ', 'const ')
      .replaceAll('float ', 'let ')
      .replace('grit = mix(litterGrit,gravelGrit,bedMix);', 'grit = { b: mix(litterGrit.b, gravelGrit.b, bedMix) };')}
    return { contrast, gritB: mix(.5, grit.b, contrast), edgeRise };
  `)
  const pebble = evalEdge(smooth, blend, clamp, 12, 0.5, 0.78, 0.40)
  const gap = evalEdge(smooth, blend, clamp, 12, 0.5, 0.30, 0.58)
  expect(pebble.contrast).toBe(1)
  expect(gap.contrast).toBe(1)
  expect(pebble.gritB).toBeGreaterThan(0.75)
  expect(gap.gritB).toBeLessThan(0.60)
  expect(pebble.gritB - gap.gritB).toBeGreaterThan(0.18)
})
