import { describe, expect, it } from 'vitest'
import { compile, hasCompiler, scalars } from '../shaderTest'
import { cameraImage } from './camera'
import { easu, fsrMaths, rcas, SHARPNESS } from './fsr'

const { easuWeight, rcasLobe } = scalars(fsrMaths)

describe('enlarging', () => {
  it('weighs a tap fully in place, negatively past an edge and not at all beyond its window', () => {
    for (const lob of [0.5, 0.21]) {
      const clp = 1 / lob
      expect(easuWeight(0, lob, clp)).toBe(1)
      expect(easuWeight(clp, lob, clp)).toBeCloseTo(0, 9)
      expect(easuWeight(50, lob, clp)).toBeCloseTo(0, 9)
    }
    expect(easuWeight(1.5, 0.21, 1 / 0.21)).toBeLessThan(0)
  })
})

describe('sharpening', () => {
  const sharpen = (ring: number[], e: number) => {
    const lobe = Math.max(-0.1875, Math.min(rcasLobe(Math.min(...ring), Math.max(...ring)), 0)) * SHARPNESS
    return (lobe * ring.reduce((a, b) => a + b, 0) + e) / (4 * lobe + 1)
  }
  it('leaves flat colour alone, lifts contrast, and never leaves the range of the screen', () => {
    for (const x of [0.02, 0.5, 0.98]) expect(sharpen([x, x, x, x], x)).toBeCloseTo(x, 9)
    expect(sharpen([0.4, 0.4, 0.4, 0.4], 0.5)).toBeGreaterThan(0.5)
    for (const ring of [[0, 1, 0, 1], [0.1, 0.9, 0.5, 0.2], [0.95, 1, 1, 0.9]])
      for (const e of [Math.min(...ring), Math.max(...ring)]) {
        expect(sharpen(ring, e)).toBeGreaterThanOrEqual(-1e-6)
        expect(sharpen(ring, e)).toBeLessThanOrEqual(1 + 1e-6)
      }
  })
})

it('reads the world once a pixel, then twelve taps and five', () => {
  const calls = (s: string) => s.split('void main()')[1].match(/TAP\(-?\d/g)!.length
  expect(calls(easu)).toBe(12)
  expect(calls(rcas)).toBe(5)
  const once = cameraImage(false, true)
  expect(once.match(/sampleClouded\(vUv\)/g)).toHaveLength(1)
  expect(once).not.toContain('tap(vec2(0.,1.))')
})

it.skipIf(!hasCompiler)('compiles every way of finishing the picture', () => {
  for (const source of [easu, rcas]) expect(compile(source, 'frag')).toBe('')
  for (const motion of ['', '#define MOTION'])
    for (const [temporal, once] of [[false, false], [false, true], [true, false]])
      expect(compile(cameraImage(temporal, once), 'frag', '#define CAMERA_HDR\n' + motion + '\n' + (once ? 'vec4 sRGBTransferOETF(vec4 v){ return v; }' : ''))).toBe('')
})
