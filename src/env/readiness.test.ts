import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { plotSize, streamStands } from './stands'
import { crownArrival, StandCover } from './flora/standCover'
import { plant } from './plant'
import { smooth } from '../land'
import { shadeField } from './shade'
import { sceneReadiness } from './readiness'

it('counts consecutive rendered frames after survey, texture and stream completion', () => {
  const scene = sceneReadiness(true)
  for (let i = 0; i < 5; i++) scene.rendered(false, 0, 0, 'ready')
  expect(scene.ready()).toEqual({ settled: false, surveyLoaded: false, pendingTiles: 0, pendingGroves: 0, frames: 0, error: null })
  scene.rendered(true, 0, 0, 'pending')
  expect(scene.ready().frames).toBe(0)
  const clear = () => scene.rendered(true, 0, 0, 'ready')
  for (const [tiles, groves] of [[4, 0], [0, 2]]) {
    clear()
    clear()
    for (let poll = 0; poll < 5; poll++) expect(scene.ready().settled).toBe(false)
    scene.rendered(true, tiles, groves, 'ready')
    expect(scene.ready()).toEqual({ settled: false, surveyLoaded: true, pendingTiles: tiles, pendingGroves: groves, frames: 0, error: null })
  }
  clear()
  clear()
  clear()
  expect(scene.ready()).toMatchObject({ settled: true, frames: 3, error: null })
  scene.reset()
  expect(scene.ready()).toMatchObject({ settled: false, frames: 0, error: null })
  // Failed terrain PBR textures must never report settled.
  for (let i = 0; i < 5; i++) scene.rendered(true, 0, 0, 'failed')
  expect(scene.ready()).toMatchObject({ settled: false, frames: 0, error: expect.stringMatching(/failed/i) })
})

it('allows analytic scenes to settle without claiming a loaded survey', () => {
  const scene = sceneReadiness(false)
  for (let i = 0; i < 3; i++) scene.rendered(false, 0, 0, true)
  expect(scene.ready()).toMatchObject({ settled: true, surveyLoaded: false })
  scene.rendered(false, 1, 0, true)
  expect(scene.ready().settled).toBe(false)
})

it('waits for undispatched plots, worker replies, attachment and the final shadow upload', () => {
  const replies: (() => void)[] = []
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: { id: number; data: Float32Array } }) => void
    postMessage({ id }: { id: number }) {
      replies.push(() => this.onmessage({ data: { id, data: new Float32Array() } }))
    }
    terminate() {}
  })
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const cards = new T.PlaneGeometry()
  try {
    const stands = streamStands(new T.Scene(), [], cards, new T.MeshBasicMaterial(), [])
    const shadows = shadeField(() => {}, stands.stems)
    const camera = new T.Vector3(0, 100, 0)
    stands.update(camera)
    expect(replies.length).toBeGreaterThan(0)
    expect(stands.pending()).toBeGreaterThan(replies.length)
    for (let frame = 0; frame < 100 && replies.length; frame++) {
      const pending = stands.pending()
      replies.splice(0).forEach(reply => reply())
      expect(stands.pending()).toBe(pending)
      stands.update(camera)
    }
    expect(stands.cover.fading).toBe(true)
    clock.mockReturnValue(500)
    stands.update(camera)
    expect(stands.pending()).toBe(0)
    expect(stands.cover.origin.z).toBe(0)
    shadows.update(camera)
    expect(shadows.pending()).toBeGreaterThan(0)
    for (let i = 0; i < 50; i++) shadows.update(camera)
    expect(shadows.pending()).toBe(0)
    shadows.texture.dispose()
  } finally {
    cards.dispose()
    clock.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('keeps the canopy in world coordinates and fades only the plots that arrived', () => {
  const cover = new StandCover()
  const lookup = (x: number, z: number) => {
    const edge = Math.sqrt(cover.gaps.length)
    return cover.gaps[(z - cover.origin.y) * edge + x - cover.origin.x]
  }
  const ready = (x: number, z: number) => x === -4 && z === 3 ? 100 : undefined
  cover.update(-5, 2, 100, true, ready)
  expect(cover.origin.z).toBe(1)
  expect(lookup(-4, 3)).toBe(1)
  cover.update(-4, 3, 310, false, ready)
  expect(lookup(-4, 3)).toBeCloseTo(.5)
  expect(lookup(-5, 2)).toBe(1)
  cover.update(-4, 3, 530, false, ready)
  expect(cover.fading).toBe(false)
  expect(lookup(-4, 3)).toBe(0)
  cover.update(-5, 2, 1000, false, ready)
  expect(lookup(-4, 3)).toBe(0)
  expect(lookup(-5, 2)).toBe(1)
})

it('reveals a delivered forest one crown at a time across a moving plot boundary', () => {
  const cover = new StandCover()
  const trees = plant(-2, -16)
  const body = crownArrival.match(/float crownShare\([^)]+\)\{([^}]+)\}/)![1]
  const share = new Function('smoothstep', 'gap', 'seed', 'range', body.replaceAll('float ', 'let ')).bind(null, smooth)
  const arrival = (i: number, j: number) => i === -2 && j === -16 ? 100 : undefined
  let last = 0
  for (let frame = 0; frame <= 26; frame++) {
    cover.update(-2, frame < 10 ? -12 : -13, 100 + frame * 1000 / 60, frame === 0, arrival)
    const width = Math.sqrt(cover.gaps.length)
    const k = (-16 - cover.origin.y) * width - 2 - cover.origin.x
    const gap = cover.gaps[k]
    expect(cover.gaps[k + 1]).toBe(1)
    // No solid can disappear within walking or wing-strike distance.
    expect(share(gap, .9, 52)).toBe(1)
    const visible = trees.filter(t => share(gap, (t.angle * 13.73) % 1, 600) >= .5).length
    if (!frame) expect(visible).toBe(0)
    expect(visible).toBeGreaterThanOrEqual(last)
    expect(visible - last).toBeLessThan(trees.length * .15)
    last = visible
  }
  expect(last).toBe(trees.length)
  expect(cover.fading).toBe(false)
})

it('refills the worker on slow frames and admits ready collision plots ahead of the queue', () => {
  const replies: { i: number; j: number; data: Float32Array; answer: () => void }[] = []
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: { id: number; data: Float32Array } }) => void
    postMessage({ id, i, j }: { id: number; i: number; j: number }) {
      if (id === undefined) return
      const data = new Float32Array()
      replies.push({ i, j, data, answer: () => this.onmessage({ data: { id, data } }) })
    }
    terminate() {}
  })
  let tick = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => tick++)
  const cards = new T.PlaneGeometry()
  try {
    const stands = streamStands(new T.Scene(), [], cards, new T.MeshBasicMaterial(), [])
    const eye = new T.Vector3(0, 100, 0)
    stands.update(eye)
    expect(replies.length).toBe(8)
    replies.shift()!.answer()
    stands.update(eye)
    expect(replies.length).toBe(8)
    replies.shift()!.answer()
    const target = replies.shift()!
    target.answer()
    stands.update(eye.set(target.i * plotSize, 100, target.j * plotSize))
    expect(stands.stems(target.i, target.j)).toBe(target.data)
    expect(replies.length).toBeLessThanOrEqual(8)
  } finally {
    cards.dispose()
    clock.mockRestore()
    vi.unstubAllGlobals()
  }
})
