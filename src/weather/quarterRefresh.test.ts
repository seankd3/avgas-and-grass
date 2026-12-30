import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, shaderFunction, validate } from '../../tests/shaderProbe'
import { weather } from '../env/weather'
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
  return { system, camera, sky: clouds.volumetric, passes, draw: () => clouds.volumetric.renderSky(renderer, camera, 1920, 1080) }
}

it('stays off unless asked for', () => {
  const { sky, draw, passes } = setup()
  expect(sky.quarter).toBe(false)
  draw(); draw()
  expect(passes.map(p => [p.width, p.height])).toEqual([[960, 540], [960, 540]])
})

it('marches a quarter of the rays, visits all four pixels and starts whole after a cut', () => {
  const { system, camera, sky, draw, passes } = setup()
  sky.quarter = true
  draw()
  expect(passes).toHaveLength(1)
  for (let i = 0; i < 4; i++) draw()
  expect(passes.slice(1).map(p => p.width)).toEqual([480, 960, 480, 960, 480, 960, 480, 960])
  const turns = passes.filter(p => p.width === 480).map(p => p.turn!.join())
  expect(new Set(turns).size).toBe(4)
  expect(new Set(refreshOrder.map(o => o.join())).size).toBe(4)
  camera.position.x += 500
  draw()
  expect(passes.at(-1)!.width).toBe(960)
  expect(passes.at(-2)!.width).toBe(960)
  draw()
  system.set('rain', 0)
  system.update(camera)
  const before = passes.length
  draw()
  expect(passes).toHaveLength(before + 1)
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

it.skipIf(!canCompile)('compiles both passes', () => {
  const { sky, draw, passes } = setup()
  sky.quarter = true
  draw(); draw()
  for (const { material } of passes) validate(material.fragmentShader)
})
