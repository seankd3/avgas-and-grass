import * as T from 'three'
import { expect, it } from 'vitest'
import { shaderFunction } from '../../tests/shaderProbe'
import { weather } from '../env/weather'
import { compile, hasCompiler } from '../render/shaderTest'
import { carriedForward, refreshOrder } from './volumetric'

function setup() {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 30000)
  const { system, clouds } = weather(scene, new T.Texture())
  system.update(camera)
  const passes: { width: number; height: number; material: T.ShaderMaterial; turn?: number[] }[] = []
  let target: T.WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true, getRenderTarget: () => target, setRenderTarget: (t: T.WebGLRenderTarget | null) => { target = t },
    render: (m: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) =>
      passes.push({ width: target!.width, height: target!.height, material: m.material, turn: m.material.uniforms.wxTurn?.value.toArray() }),
  } as unknown as T.WebGLRenderer
  return { system, camera, renderer, sky: clouds.volumetric, passes, draw: () => clouds.volumetric.renderSky(renderer, camera, 1920, 1080) }
}

it('draws the sky as sharp as the land from a quarter of the rays, and forgets it all after a cut', () => {
  const { system, camera, draw, passes } = setup()
  const remembers = () => passes.at(-1)!.material.uniforms.wxHistoryValid.value
  draw()
  expect(remembers()).toBe(0)
  for (let i = 0; i < 4; i++) draw()
  expect(remembers()).toBe(1)
  expect(passes.slice(2).map(p => [p.width, p.height])).toEqual(Array(4).fill([[960, 540], [1920, 1080]]).flat())
  const turns = passes.filter(p => p.width === 960).slice(1).map(p => p.turn!.join())
  expect(new Set(turns).size).toBe(4)
  expect(new Set(refreshOrder.map(o => o.join())).size).toBe(4)
  camera.position.x += 500
  draw()
  expect(remembers()).toBe(0)
  draw()
  expect(remembers()).toBe(1)
  system.set('rain', 0)
  system.update(camera)
  draw()
  expect(remembers()).toBe(0)
})

it('follows the eye from the last frame to this one', () => {
  const { camera, draw, passes } = setup()
  draw()
  camera.position.x += 12
  camera.rotation.y = 0.01
  draw()
  const { wxCamDelta, wxPrevFwd, wxCamFwd, wxPrevFrustum, wxFrustum } = passes.at(-1)!.material.uniforms
  expect(wxCamDelta.value.x).toBeCloseTo(12)
  expect(wxPrevFwd.value.x).toBeCloseTo(0)
  expect(wxCamFwd.value.x).toBeCloseTo(-Math.sin(0.01))
  expect(wxPrevFrustum.value.toArray()).toEqual(wxFrustum.value.toArray())
})

it('drops what it remembers when the neighbours have moved on', () => {
  const held = shaderFunction(carriedForward, 'wxHeld')
  // Bright cloud remembered over what is now open sky: gone within one frame.
  expect(held(0.9, 0.1, 0.12)).toBeLessThan(0.13)
  expect(held(0.0, 0.5, 0.6)).toBeGreaterThan(0.48)
  // A wisp inside the range of its neighbours is kept exactly.
  expect(held(0.33, 0.2, 0.5)).toBe(0.33)
})

it('tracks a drifting wisp without a jump a viewer could catch', () => {
  // One row of sky: a soft wisp crossing at 0.2 pixels a frame, refreshed one pixel in four.
  const held = shaderFunction(carriedForward, 'wxHeld'), n = 64
  const wisp = (x: number, f: number) => 0.5 * Math.exp(-(((x - 20 - 0.2 * f) / 6) ** 2))
  let row = Float64Array.from({ length: n }, (_, x) => wisp(x, 0)), worst = 0, error = 0
  for (let f = 1; f <= 40; f++) {
    const next = new Float64Array(n), at = [0, 2, 1, 3][f % 4]
    for (let x = 0; x < n; x++) {
      const block = Math.floor(x / 4), near = [block - 1, block, block + 1].map(b => wisp(Math.min(n - 1, Math.max(0, 4 * b + at)), f))
      const from = Math.max(0, x - 0.2), i = Math.floor(from), t = from - i
      const old = held(row[i] * (1 - t) + row[Math.min(n - 1, i + 1)] * t, Math.min(...near), Math.max(...near))
      next[x] = x % 4 === at ? old + (near[1] - old) * 0.34 : old
      worst = Math.max(worst, Math.abs(next[x] - (row[i] * (1 - t) + row[Math.min(n - 1, i + 1)] * t)))
      error = Math.max(error, Math.abs(next[x] - wisp(x, f)))
    }
    row = next
  }
  expect(worst).toBeLessThan(12 / 255)
  expect(error).toBeLessThan(12 / 255)
})

it.skipIf(!hasCompiler)('compiles every cloud pass', () => {
  const { camera, sky, renderer, draw, passes } = setup()
  draw()
  sky.renderScene(renderer, camera, new T.DepthTexture(1920, 1080), 1920, 1080)
  expect(passes).toHaveLength(4)
  for (const { material } of passes) expect(compile(material.fragmentShader, 'frag')).toBe('')
})
