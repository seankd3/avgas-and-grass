import { expect, it } from 'vitest'
import { fold, noise } from '../../land'
import { glsl } from '../../../tests/glsl'
import { rockKind, rockSheet, type Rock } from './bedrock'
import { bedrockMap, cuts, fabrics, inRock, proud, strata } from './strata'
import { highCountry } from './material'

it('hands the shader the bedrock map cell for cell', () => {
  const data = bedrockMap().image.data as Uint8Array
  let wrong = 0
  const seen = new Set<Rock>()
  for (let row = 2; row < rockSheet.rows; row += 7) for (let col = 1; col < rockSheet.cols; col += 7) {
    // Undo the wander of the contact to land in the middle of a cell.
    const x = rockSheet.west + (col + 0.5) * rockSheet.cell, z = rockSheet.north + (row + 0.5) * rockSheet.cell
    const u = x + 2 * rockSheet.wander * (noise(x / 130 + 31, z / 130) - 0.5), v = z + 2 * rockSheet.wander * (noise(x / 130, z / 130 - 47) - 0.5)
    const c = Math.floor((u - rockSheet.west) / rockSheet.cell), r = Math.floor((v - rockSheet.north) / rockSheet.cell)
    const kind = (data[((r >> 2) * 512 + (c >> 2)) * 4 + (r & 3)] >> (2 * (c & 3))) & 3
    if (kind !== rockKind(x, z)) wrong++
    seen.add(kind as Rock)
  }
  expect(wrong).toBe(0)
  expect(seen.size).toBe(4)
})

it('folds the beds alike in the land and in the shader', () => {
  const gl = glsl(strata.slice(strata.indexOf('float dice'), strata.indexOf('// rockKind()'))) as unknown as Record<string, (...a: unknown[]) => number>
  expect(highCountry).toContain('34.*landNoise(ground.xz/vec2(430.,390.))+7.*landNoise(ground.xz/vec2(137.,121.))')
  for (const [x, z] of [[812.5, -5600.25], [-10800, 1600], [48600, -40900], [-131096, 22371]]) {
    const lift = 34 * gl.landNoise([x / 430, z / 390]) + 7 * gl.landNoise([x / 137, z / 121])
    expect(lift).toBeCloseTo(fold(x, z), 4)
  }
})

it('breaks every kind into blocks with worn edges, within bounds and never in one step', () => {
  for (const kind of [0, 1, 2, 3] as Rock[]) for (const cut of [0, 1, 2]) {
    let low = Infinity, high = -Infinity, jump = 0, before = NaN
    for (let y = 300; y < 700; y += 0.05) {
      const h = proud(kind, cut, inRock(kind, 800 + y / 9, y, -5600))
      low = Math.min(low, h)
      high = Math.max(high, h)
      if (before === before) jump = Math.max(jump, Math.abs(h - before))
      before = h
    }
    expect(high - low, `${kind} at ${cuts[cut]} m`).toBeGreaterThan(0.7)
    expect(Math.max(-low, high)).toBeLessThan(1.7)
    expect(jump).toBeLessThan(0.35)
  }
})

it('lets joints wander, alike in the cliffs and in the shader', () => {
  const gl = glsl(strata.slice(strata.indexOf('float dice'), strata.indexOf('// rockKind()'))) as unknown as Record<string, (...a: unknown[]) => number[]>
  expect(highCountry).toContain('inRock += wander(inRock);')
  // Granite's first joints, followed up a wall: the way in from the plain frame is the wander alone.
  let least = Infinity, most = -Infinity
  for (let y = 300; y < 700; y += 20) {
    const [u, v, w] = inRock(1, 812.5, y, -5600.25)
    // Undo it by trial, then ask the shader for the same.
    let p = [u, v, w]
    for (let i = 0; i < 60; i++) { const d = gl.wander(p); p = [u - d[0], v - d[1], w - d[2]] }
    const d = gl.wander(p)
    expect(p[0] + d[0]).toBeCloseTo(u, 3)
    const up = fabrics[1].bed.clone().normalize()
    expect(p[2]).toBeCloseTo(up.x * 812.5 + up.y * y - up.z * 5600.25 + fold(812.5, -5600.25), 2)
    least = Math.min(least, d[0]), most = Math.max(most, d[0])
  }
  expect(most - least).toBeGreaterThan(4)
})
