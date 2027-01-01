import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { expect, it, vi } from 'vitest'
import { compile, hasCompiler } from '../shaderTest'
import { adapted, daytime, exposureFor, eyes } from './meter'

it('opens in the shade, closes on snow, and leaves the night to the lamps', () => {
  expect(exposureFor(.02, 1)).toBeGreaterThan(1.7)
  expect(exposureFor(.6, 1)).toBeLessThan(.9)
  expect(exposureFor(.002, 0)).toBeLessThan(1.2)
  // Closing is quicker than opening, and neither passes its mark however long the frame.
  const opening = adapted(1, 2, .1), closing = adapted(2, 1, .1)
  expect(opening).toBeGreaterThan(1)
  expect(2 / closing).toBeGreaterThan(opening)
  expect(adapted(1, 2, 60)).toBeCloseTo(2)
})

it('lets the woods darken towards sunset', () => {
  const woods = [.6, .35, .2, .08, .01, -.07, -.2].map(sun => exposureFor(.02, daytime(sun)))
  expect(woods[1]).toBe(woods[0])
  for (let i = 2; i < woods.length; i++) expect(woods[i]).toBeLessThan(woods[i - 1])
  // The sun on the horizon is much nearer night than day.
  expect(woods[4]).toBeLessThan(1.3)
})

it('reads one texel at a time and hands the exposure back as it found it', async () => {
  let answer = [0, 0]
  const read = vi.fn(async (...args: unknown[]) => { (args[5] as Uint8Array).set(answer) })
  const renderer = { toneMappingExposure: .93, setRenderTarget() {}, readRenderTargetPixelsAsync: read }
  const quad = { material: undefined, render() {} } as unknown as FullScreenQuad
  const eye = eyes(renderer as unknown as T.WebGLRenderer, quad, {})!, camera = new T.PerspectiveCamera()
  // A dark view: 2 ** (-12 + 16 * 100 / 255).
  answer = [100, 0]
  eye.update(camera, 1)
  eye.update(camera, 1)
  expect(read).toHaveBeenCalledTimes(1)
  await Promise.resolve()
  await Promise.resolve()
  eye.update(camera, 1)
  const open = renderer.toneMappingExposure
  expect(open).toBeGreaterThan(.93)
  for (let i = 0; i < 5; i++) eye.update(camera, 1)
  expect(renderer.toneMappingExposure).toBeCloseTo(open)
  // Somebody else sets the base: the eye works from that.
  renderer.toneMappingExposure = .5
  eye.update(camera, 1)
  expect(renderer.toneMappingExposure).toBeCloseTo(.5 * open / .93)
  eye.dispose()
  expect(renderer.toneMappingExposure).toBeCloseTo(.5)
})

it.skipIf(!hasCompiler)('compiles the meter', () => {
  const eye = eyes({ readRenderTargetPixelsAsync() {} } as unknown as T.WebGLRenderer, {} as FullScreenQuad, {})!
  expect(compile(eye.material.fragmentShader, 'frag')).toBe('')
  eye.dispose()
})
