import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { expect, it } from 'vitest'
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

/** A card that answers the questions put to it only when told to. */
function card() {
  const asked: number[] = [], drawn = new Set<object>()
  let current: object, told = 0, ready = false, missing = -1
  const queries: object[] = [], released: object[] = []
  const gl = {
    ANY_SAMPLES_PASSED: 1, QUERY_RESULT_AVAILABLE: 2, QUERY_RESULT: 3, POINTS: 0,
    createQuery() {
      const query = {}
      queries.push(query)
      return query
    },
    deleteQuery(query: object) { released.push(query) },
    endQuery() {},
    beginQuery(_: number, query: object) { drawn.delete(current = query) },
    drawArrays(_: number, bit: number) { if (told >> bit & 1) drawn.add(current) },
    getQueryParameter(query: object, what: number) {
      if (what === 2) return ready && query !== queries[missing]
      if (!ready || missing !== -1) throw new Error('read an incomplete exposure')
      return drawn.has(query)
    },
    getBufferSubData() { throw new Error('the page waited for the card') },
  }
  const renderer = {
    toneMappingExposure: .93, setRenderTarget() {}, getContext: () => gl,
    render(o: T.Object3D) {
      asked.push(told)
      ready = false
      ;(o.onAfterRender as () => void)()
    },
  }
  const quad = { material: undefined, render() {} } as unknown as FullScreenQuad
  return {
    renderer, asked, queries, released, eye: eyes(renderer as unknown as T.WebGLRenderer, quad, {})!,
    tell(n: number) { told = n },
    answer(except = -1) {
      ready = true
      missing = except
    },
  }
}

it('asks once at a time, never waits for the card, and hands the exposure back as it found it', () => {
  const { renderer, asked, eye, tell, answer } = card(), camera = new T.PerspectiveCamera()
  tell(100 << 8 | 173)
  eye.update(camera, 1)
  eye.update(camera, 1)
  expect(asked).toHaveLength(1)
  expect(renderer.toneMappingExposure).toBe(.93)
  answer()
  eye.update(camera, 1)
  const open = renderer.toneMappingExposure
  expect(open / .93).toBeCloseTo(exposureFor(2 ** (-12 + 16 * (100 + 173 / 255) / 255), 1), 12)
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

it('waits for every bit and releases the queries even when an answer is pending', () => {
  const { renderer, eye, answer, queries, released, asked } = card()
  const camera = new T.PerspectiveCamera()
  eye.update(camera, 1)
  answer(3)
  eye.update(camera, 1)
  expect(renderer.toneMappingExposure).toBe(.93)
  expect(asked).toHaveLength(1)
  expect(queries).toHaveLength(16)
  eye.dispose()
  expect(released).toEqual(queries)
})

it('releases the first queries if the card cannot allocate a full set', () => {
  const answers = [{}, {}, {}], released: object[] = []
  const available = [...answers]
  const gl = { createQuery: () => available.shift() ?? null, deleteQuery: (q: object) => released.push(q) }
  expect(eyes({ getContext: () => gl } as unknown as T.WebGLRenderer, {} as FullScreenQuad, {})).toBeUndefined()
  expect(released).toEqual(answers)
})

it('preserves the original two-byte exposure including the low and high bits', () => {
  for (const [coarse, fine] of [[125, 0], [125, 1], [125, 255], [128, 128], [129, 254]]) {
    const { renderer, eye, tell, answer } = card(), camera = new T.PerspectiveCamera()
    tell(coarse << 8 | fine)
    eye.update(camera, 1)
    answer()
    eye.update(camera, 1)
    expect(renderer.toneMappingExposure / .93).toBeCloseTo(exposureFor(2 ** (-12 + 16 * (coarse + fine / 255) / 255), 1), 12)
    eye.dispose()
  }
})

it.skipIf(!hasCompiler)('compiles the meter and its questions', () => {
  const { eye } = card()
  expect(compile(eye.material.fragmentShader, 'frag')).toBe('')
  expect(compile(eye.points.material.vertexShader, 'vert')).toBe('')
  eye.dispose()
})
