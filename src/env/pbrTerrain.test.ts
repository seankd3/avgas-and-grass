// @ts-ignore Node typings are omitted from the browser project.
import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildReliefBytes } from './fields'
import { createPbrTerrain, PBR_LAYERS, pbrTerrainLib } from './pbrTerrain'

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

  it('uses explicit textureGrad everywhere and ships packed CC0 assets', () => {
    expect(pbrTerrainLib).not.toMatch(/\btexture(2D)?\s*\(/)
    expect(pbrTerrainLib).toContain('textureGrad(')
    expect(existsSync('public/textures/terrain/albedo.webp')).toBe(true)
    expect(existsSync('public/textures/terrain/normal.webp')).toBe(true)
    expect(existsSync('public/textures/terrain/LICENSE.txt')).toBe(true)
  })
})
