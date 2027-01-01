import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { plotSize, streamStands } from './stands'
import { crownArrival, StandCover } from './flora/standCover'
import { plant } from './plant'
import { smooth } from '../land'
import * as survey from '../worldsim'
import { landMoved } from '../roam'
import { shadeField } from './shade'
import { sceneReadiness } from './readiness'
import { viewOrder } from './viewOrder'

it('keeps the foreground radial and loses the view bias when looking straight down', () => {
  const view = new T.Vector3(0, 0, -1)
  const order = (z: number) => viewOrder(Math.abs(z), 0, z, view, 160)
  expect(order(155)).toBe(order(-155))
  expect(order(-900)).toBeLessThan(order(500))
  view.set(0, -1, 0)
  expect(order(900)).toBe(order(-900))
  expect(order(500)).toBeLessThan(order(-900))
})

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

it('spends the first jobs on woods across a clearing and reuses the survey through a turn', () => {
  const asked: [number, number][] = []
  vi.stubGlobal('Worker', class {
    postMessage({ i, j }: { i?: number; j?: number }) {
      if (i !== undefined && j !== undefined) asked.push([i, j])
    }
    terminate() {}
  })
  const density = vi.spyOn(survey, 'canopyAt').mockImplementation((_, z) => z >= plotSize ? 1 : 0)
  const cards = new T.PlaneGeometry(), material = new T.MeshBasicMaterial()
  try {
    const stands = streamStands(new T.Scene(), [], cards, material, [])
    const eye = new T.Vector3(plotSize / 2, 100, plotSize / 2)
    const view = new T.Vector3(0, 0, -1)
    stands.update(eye, view)
    expect(asked).toContainEqual([0, 2])
    expect(asked).not.toContainEqual([0, -2])
    expect(stands.stems(0, -1)).toBeDefined()
    expect(density).toHaveBeenCalled()
    density.mockClear()
    stands.update(eye, view.negate())
    expect(density).not.toHaveBeenCalled()
    for (const moved of landMoved) moved()
    stands.update(eye, view)
    expect(density).toHaveBeenCalled()
    expect(asked.length).toBe(8)
  } finally {
    cards.dispose()
    material.dispose()
    density.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('waits for undispatched plots, worker replies, attachment and the final shadow upload', () => {
  const replies: (() => void)[] = [], issued = new Set<number>()
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: { id: number; data: Float32Array } }) => void
    postMessage({ id }: { id: number }) {
      if (id === undefined) return
      expect(issued.has(id)).toBe(false)
      issued.add(id)
      replies.push(() => this.onmessage({ data: { id, data: new Float32Array() } }))
    }
    terminate() {}
  })
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const cards = new T.PlaneGeometry()
  try {
    const stands = streamStands(new T.Scene(), [], cards, new T.MeshBasicMaterial(), [])
    const shadows = shadeField(() => {}, stands.stems)
    const camera = new T.Vector3(plotSize / 2, 100, plotSize / 2)
    const view = new T.Vector3(0, 0, -1)
    stands.update(camera, view)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) expect(stands.stems(i, j)).toBeDefined()
    expect(replies.length).toBe(8)
    expect(stands.pending()).toBeGreaterThan(replies.length)
    for (let frame = 0; frame < 100 && replies.length; frame++) {
      const pending = stands.pending()
      replies.splice(0).forEach(reply => reply())
      expect(stands.pending()).toBe(pending)
      if (frame === 7) view.negate()
      stands.update(camera, view)
      expect(replies.length).toBeLessThanOrEqual(8)
      if (frame === 7) {
        expect(stands.stems(0, -6)).toBeDefined()
        expect(stands.stems(0, 4)).toBeUndefined()
      }
      if (frame === 9) expect(stands.stems(0, 4)).toBeDefined()
    }
    expect(stands.cover.fading).toBe(true)
    clock.mockReturnValue(500)
    stands.update(camera, view)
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

it('shades complete ground ahead while a stand behind is missing, then fills the gap', () => {
  const baked: number[] = []
  let waiting = true
  const shadows = shadeField(
    (x, z) => baked.push(Math.floor(x / plotSize) * 1024 + Math.floor(z / plotSize)),
    (i, j) => waiting && i === -2 && j === 0 ? undefined : [],
  )
  try {
    const eye = new T.Vector3()
    for (let frame = 0; frame < 50; frame++) shadows.update(eye)
    expect(baked).toContain(1)
    expect(baked).not.toContain(-1024)
    expect(shadows.pending()).toBeGreaterThan(0)
    waiting = false
    for (let frame = 0; frame < 50; frame++) shadows.update(eye)
    expect(baked).toContain(-1024)
    expect(new Set(baked).size).toBe(baked.length)
    expect(shadows.pending()).toBe(0)
  } finally {
    shadows.texture.dispose()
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
