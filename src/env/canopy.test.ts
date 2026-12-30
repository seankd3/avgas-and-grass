import * as T from 'three'
import { expect, it } from 'vitest'
import { smooth } from '../land'
import { crownAtlas } from './canopy'
import terrain from './terrain.ts?raw'

it('wraps the bough normals and neighbourhood height across all sides of the canopy tile', () => {
  const atlas = crownAtlas()
  const { width, height } = atlas.image
  const data = atlas.image.data!
  expect(atlas.wrapS).toBe(T.RepeatWrapping)
  expect(atlas.wrapT).toBe(T.RepeatWrapping)
  expect(atlas.generateMipmaps).toBe(true)
  const index = (x: number, z: number) => 4 * (((z + height) % height) * width + (x + width) % width)
  const bough = (x: number, z: number) => data[index(x, z) + 2]
  const across = [0, 1, 3, width - 3, width - 1]
  for (const x of across) for (const z of across) {
    const k = index(x, z)
    let total = 0
    for (let u = -8; u <= 8; u++)
      for (let v = -8; v <= 8; v++) total += bough(x + u, z + v)
    expect(data[k + 3]).toBe(Math.min(255, Math.floor(2.4 * total / (17 * 17))))
    const dx = bough(x - 1, z) - bough(x + 1, z)
    const dz = bough(x, z - 1) - bough(x, z + 1)
    expect((data[k] - 127.5) * dx + (data[k + 1] - 127.5) * dz).toBeGreaterThanOrEqual(0)
  }
  let open = 0, closed = 0
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 50) open++
    if (data[i] > 165) closed++
  }
  expect(open).toBeGreaterThan(width * height * .1)
  expect(closed).toBeGreaterThan(width * height * .1)
  atlas.dispose()
})

it('makes hardwood patches in mixed woods while preserving pure conifer and deciduous stands', () => {
  const leaf = terrain.match(/float hardwood = [^]*?float leaf = [^;]+;/)![0]
  const shade = new Function('smoothstep', 'share', 'density', `
    const species = { x: share }, clump = { a: density }, rough = { b: .5 }, max = Math.max
    ${leaf.replaceAll('float ', 'const ')}
    return leaf
  `)
  for (const density of [.05, .4, .8]) {
    expect(shade(smooth, 0, density)).toBe(0)
    expect(shade(smooth, 1, density)).toBe(1)
  }
  expect(shade(smooth, .25, .8)).toBeGreaterThan(shade(smooth, .25, .05) + .3)
})

it('turns the shaded side of a stand with the sun and leaves sun visibility outside crowns alone', () => {
  const body = terrain.match(/float facingSun = [^]*?crownShade = [^;]+;/)![0]
  const apply = terrain.match(/material.sunVisibility \*= [^;]+crownShade[^;]*;/)![0]
  const visibility = new Function('smoothstep', 'sun', 'crownWeight', 'beamVisibility', `
    const sunDir = { xz: sun, y: .25 }, dot = (a,b) => a*b, material = { sunVisibility: .8 }
    const standNormal = .32, crownNormal = .43, pocket = .5, shelter = .67
    let crownShade
    ${body.replace('float ', 'const ')}
    ${apply}
    return material.sunVisibility
  `)
  expect(visibility(smooth, 1, 1, 1)).toBeCloseTo(.8)
  const shaded = visibility(smooth, -1, 1, 1)
  expect(shaded).toBeLessThan(.45)
  expect(visibility(smooth, -1, 0, 1)).toBe(.8)
  expect(visibility(smooth, -1, 0, .5)).toBeCloseTo(.4)
  expect(visibility(smooth, -1, 1, .5)).toBeCloseTo(shaded * .5)
  expect(visibility(smooth, 1, 1, 0)).toBe(0)
})

it('keeps the graded margin clear and trades an outwash tap for scrub in the approach', () => {
  const mask = terrain.match(/bool heathSurface = [^;]+;/)![0]
  const sample = terrain.match(/if\(heathSurface\)\{[^]*?\}else\{[^]*?\}/)![0]
  const tips = terrain.match(/vec4 tips = [^;]+;/)![0]
  // Execute the shader's branch decisions with a counter for each sampler.
  const taps = new Function('margin', 'clearing', 'macroVis', 'hasTrees', `
    const lightResponse = { z: clearing }, patterns = 'scrub', pbrNormal = 'outwash'
    const reads = [], read = sampler => reads.push(sampler)
    ${mask.replace('bool ', 'const ')}
    let lowHeath, mN
    if(macroVis>0.) ${sample.replace(/textureGrad\((\w+),[^;]+;/g,'read($1);').replace('vec4 mNormS','const mNormS').replace(/mN = [^;]+;/g,'')}
    if(hasTrees) { ${tips.replace('vec4 ', 'const ').replace(/textureGrad\((\w+),[^;]+;/,'read($1);')} }
    return reads
  `)
  expect(taps(4, 1, 1, false)).toEqual(['outwash'])
  expect(taps(45, 1, 1, false)).toEqual(['scrub'])
  expect(taps(45, .4, 1, true)).toEqual(['scrub'])
  expect(taps(45, 0, 1, true)).toEqual(['outwash', 'scrub'])
  expect(taps(45, 1, 0, false)).toEqual([])
})
