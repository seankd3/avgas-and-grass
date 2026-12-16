// @ts-ignore Node typings are omitted from the browser project.
import { existsSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { blend, clamp, smooth } from '../land'
import { slabs } from './alpine/material'
import terrainSource from './terrain.ts?raw'
import { buildReliefBytes } from './fields'
import { createPbrTerrain, highCountry, PBR_LAYERS, pbrTerrainLib, terrainLighting } from './pbrTerrain'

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

it('takes derivatives before branching and limits extra bed reads to the near ray and a single sun tap', () => {
  const fragment = terrainSource.slice(terrainSource.indexOf('bool submerged'))
  const branches = fragment.slice(fragment.indexOf('if(!submerged')) + highCountry + slabs + pbrTerrainLib + terrainLighting
  expect(branches).not.toMatch(/\b(?:texture2D|texture|fwidth|dFdx|dFdy)\s*\(/)
  const ray = fragment.match(/if\(dist<28\.\)\{[^]*?uv = bedHit\([^;]+;\s*\}\s*\}/)![0]
  expect(ray).toContain('max(abs(viewDir.y),.25)')
  expect(ray).toContain('1.-smoothstep(16.,28.,dist)')
  expect(fragment.match(/bedHit\(/g)).toHaveLength(1)
  const sun = fragment.match(/if\(dist<24\. && [^{}]+\{[^{}]+\}/)![0]
  expect(sun.match(/textureGrad\(bed,/g)).toHaveLength(1)
  expect(sun).toContain('1.-smoothstep(16.,24.,dist)')
  expect(fragment.replace(sun, '').match(/textureGrad\(bed,/g)).toHaveLength(1)
  expect(pbrTerrainLib.match(/textureGrad\(bed,/g)).toHaveLength(2)
  expect(fragment).toContain('if(dist<24.) material.sunVisibility *= microShade;')
  const detail = pbrTerrainLib.split('vec4 rockDetail(')[1].split('return d;')[0]
  expect(detail.match(/textureGrad\(/g)).toHaveLength(1)
  for (const sample of ['hexPbr', 'triHexPbr', 'triDetailPbr', 'slabField']) {
    expect((fragment + highCountry).split(sample + '(')).toHaveLength(2)
  }
})

it('interpolates the first bed crossing and anchors a neutral mip even at grazing incidence', () => {
  // Execute one component of the GLSL ray against a controlled height field.
  const body = pbrTerrainLib.match(/vec2 bedHit\([^]*?\)\{([^]*?)\n  \}/)![1]
  const hit = new Function('uv', 'ray', 'textureGrad', `
    const bed = 0, dx = 0, dy = 0, layer = 0, vec3 = x => x, max = Math.max;
    ${body.replace(/\b(float|int|vec2) /g, 'let ').replace('float(i)', 'i')}
  `)
  for (const ray of [-.018, 0, .018]) for (const b of [0, .18, .5, .73, 1]) {
    expect(hit(.5, ray, () => ({ b }))).toBeCloseTo(.5 + ray * (b - .5), 7)
  }
  const crown = hit(.5, .018, (_: number, uv: number) => ({ b: uv > .503 ? .8 : .1 }))
  expect(crown).toBeCloseTo(.5054, 7)
})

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

function groundFilm({ rain = 0, wet = 0, wear = 0, damp = 0, gravel = 1, height = .5, slope = 1,
  worldCurv = 0, cavity = 0, rutDepth = 0, snow = 0, ice = 0, dist = 10, pool = 0, crownWeight = 0 } = {}) {
  const aggregate = terrainSource.match(/surfaceRoughness = mix\(surfaceRoughness,[^;]*,gravel\);/)![0]
  const film = terrainSource.match(/float groundShare = [^]*?float sheen = [^;]*;/)![0]
  const flatten = terrainSource.match(/bump \*= [^;]*puddle[^;]*;/)![0]
  const site = { rain, wet, wear, damp, gravel, height, slope, worldCurv, cavity, rutDepth, snow, ice, dist, pool, crownWeight }
  const run = new Function('mix', 'smoothstep', 'clamp', 'site', `
    const { ${Object.keys(site).join(', ')} } = site;
    let surfaceRoughness = .94-.04*damp, bump = 1;
    const land = { w: ice }, iceCover = ice, wxHaze = { z: rain }, diffuseColor = { rgb: 1 };
    const grit = { b: height }, grain = { b: .5 }, groundHeight = .5, submerged = false;
    const wxDust = 0, nearGround = 1-smoothstep(16,28,dist), { min, max } = Math;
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

it('scours windward rock even under deep snow, keeps lee pockets bright, and never expands snow texture fetches', () => {
  const drift = highCountry.match(/float windward = [^]*?snow \*= [^;]+;/)![0]
  const mask = new Function('smoothstep', 'clamp', 'lee', 'snow', 'crest', 'hollow', 'chute', 'cliff', `
    const cornice = crest * lee, bedding = .6;
    const midPbr = { a: .66 }, macroPbr = { a: .62 }, max = Math.max, min = Math.min;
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
  expect(draw.roughness).toBeGreaterThanOrEqual(.88)
  expect(draw.roughness).toBeLessThan(rib.roughness)
})
