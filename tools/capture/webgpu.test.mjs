import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Plane } from '../../src/flight'
import { stageView, VIEWS } from './scorecard.mjs'
import { captureFrame } from './webgpu.mjs'

afterEach(() => vi.unstubAllGlobals())

function scene(gg) {
  vi.stubGlobal('window', { __gg: gg })
  return { evaluate: (fn, arg) => fn(arg), screenshot: vi.fn() }
}

it('sets bank and the actual velocity used for an exterior scorecard view', async () => {
  const plane = new Plane()
  plane.crash = 'test'
  const stage = { lock: spec => spec.holdPlane(plane), waitFrames: vi.fn() }
  const view = VIEWS['B-exterior']
  await stageView(scene({ plane, stage }), view, 5)
  expect(plane.bank).toBeCloseTo(6 * Math.PI / 180)
  expect(plane.groundSpeed).toBeCloseTo(plane.speed)
  expect(Math.atan2(plane.vx, -plane.vz)).toBeCloseTo(20 * Math.PI / 180)
  expect(plane.crash).toBe('')
  expect(stage.waitFrames).toHaveBeenCalledWith(5)
})

it('only reads the canvas after a submitted frame and uses the page for frozen menus', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'gg-frame-'))
  try {
    let mode = 'flight', callbacks = 0
    const render = { calls: 77 }
    vi.stubGlobal('requestAnimationFrame', done => {
      if (++callbacks === 3) render.calls++
      done()
    })
    const domElement = { toDataURL: () => 'data:image/png;base64,' + btoa(String(render.calls)) }
    const page = scene({ renderer: { info: { render }, domElement }, state: () => ({ mode }) })
    const file = join(folder, 'frame.png')
    await captureFrame(page, file)
    expect(await readFile(file, 'utf8')).toBe('78')
    expect(page.screenshot).not.toHaveBeenCalled()
    mode = 'home'
    await captureFrame(page, file)
    expect(page.screenshot).toHaveBeenCalledWith({ path: file })
    expect(callbacks).toBe(3)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
