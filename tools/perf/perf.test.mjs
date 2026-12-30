import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { altitude, strips, worldBounds } from '../../src/land.ts'
import { instrumentScript } from './instrument.mjs'
import { abba, layRoute } from './route.mjs'
import { nameSpikes } from './spikes.mjs'

describe('the benchmark route', () => {
  const route = layRoute({ strips, bounds: worldBounds, altitude }, 60)
  const seen = Array.from({ length: 3600 }, (_, i) => route.at(i / 60))
  it('is the same every time and lasts as long as asked', () => {
    expect(layRoute({ strips, bounds: worldBounds, altitude }, 60).at(33.3)).toEqual(route.at(33.3))
    expect(route.seconds).toBeCloseTo(60, 0)
  })
  it('stays on the map and above the ground', () => {
    for (const p of seen) {
      expect(p.x > worldBounds.minX && p.x < worldBounds.maxX && p.z > worldBounds.minZ && p.z < worldBounds.maxZ).toBe(true)
      expect(p.y - Math.max(0, altitude(p.x, p.z))).toBeGreaterThan(15)
    }
  })
  it('flies smoothly except where it teleports, and turns back once', () => {
    let jumps = 0
    for (let i = 1; i < seen.length; i++) {
      const step = Math.hypot(seen[i].x - seen[i - 1].x, seen[i].z - seen[i - 1].z)
      if (step > 100) jumps++
      else expect(step).toBeLessThan(2.1 * route.speed / 60 + 15)
    }
    expect(jumps).toBeGreaterThanOrEqual(2)
    const turn = seen.filter((p) => p.leg === 'reversal')
    const back = seen.find((p) => p.leg === 'back over new ground')
    expect(back.heading - turn[0].heading).toBeCloseTo(Math.PI, 5)
  })
})

it('runs A B B A every round', () => {
  expect(abba(2)).toEqual(['base', 'cand', 'cand', 'base', 'base', 'cand', 'cand', 'base'])
})

/** The instrumented page, on a clock the test turns by hand. */
function page() {
  let clock = 0, next
  class Storage { setItem() { clock += window.slowSave ?? 0 } }
  class Worker {
    constructor() { this.heard = [] }
    addEventListener(_, fn) { this.heard.push(fn) }
    set onmessage(fn) { this.heard.push(fn) }
    say(data) { for (const fn of this.heard) fn.call(this, { data }) }
  }
  class HTMLCanvasElement { getContext() { return this.gl } }
  const noop = () => {}
  const gl = new Proxy({ drawingBufferWidth: 800, drawingBufferHeight: 500, bufferData: () => (clock += window.slowUpload ?? 0) },
    { get: (t, k) => (k in t ? t[k] : /^[a-z]/.test(String(k)) && k !== '__perfWrapped' ? noop : undefined), has: () => true })
  const window = {
    performance: { now: () => clock }, console: {}, Storage, Worker, HTMLCanvasElement, localStorage: new Storage(),
    requestAnimationFrame: (cb) => (next = cb), innerWidth: 800, innerHeight: 500, devicePixelRatio: 1,
  }
  window.window = window
  vm.runInNewContext(instrumentScript, window)
  const canvas = Object.assign(new HTMLCanvasElement(), { id: 'view', gl })
  const view = canvas.getContext('webgl2')
  return {
    window, view, wait: (ms) => (clock += ms),
    frame(work = noop, ms = 16) {
      window.requestAnimationFrame(() => {
        clock += 4
        view.drawElements(4, 300, 0, 0)
        work()
      })
      const began = clock
      next(clock)
      clock = Math.max(clock, began + ms)
    },
  }
}
const run = (interrupt) => {
  const p = page()
  p.window.__perf.where = { t: 0, leg: 'low', x: 0, z: 0 }
  p.window.__perf.start('test')
  for (let i = 0; i < 60; i++) {
    p.window.__perf.where = { t: i / 60, leg: 'low', x: i, z: -i }
    if (i === 30) interrupt(p)
    else p.frame()
  }
  return nameSpikes(p.window.__perf.stop().frames)
}

describe('naming a slow frame', () => {
  it('blames a 25 ms delay put into one scope, and says where', () => {
    const saved = run((p) => p.frame(() => {
      p.window.slowSave = 25
      p.window.localStorage.setItem('a', 'b')
    }))
    expect(saved.causes).toEqual({ saving: 1 })
    expect(saved.worst[0]).toMatchObject({ ms: 29, causeMs: 25, where: { t: 0.5, x: 30, z: -30 } })
    expect(run((p) => p.frame(() => {
      p.window.slowUpload = 25
      p.view.bufferData()
    })).causes).toEqual({ 'uploading meshes': 1 })
  })
  it('blames a worker reply handled between frames by name, less the upload inside it', () => {
    const spikes = run((p) => {
      const tiles = new p.window.Worker('http://x/src/env/tiles.worker.ts?worker_file&type=module')
      tiles.onmessage = () => {
        p.wait(30)
        p.window.slowUpload = 5
        p.view.bufferData()
      }
      p.frame(undefined, 0)
      tiles.say({})
    })
    expect(spikes.worst[0]).toMatchObject({ cause: 'worker: tiles', causeMs: 30 })
  })
  it('falls back to garbage, the coarse part, and the GPU', () => {
    const steady = (i) => ({ at: i * 16.7, interval: 16.7, cpu: 5, scopes: {}, parts: { simulation: 1, 'world update': 2 } })
    const with_ = (change, gc) => nameSpikes(Array.from({ length: 50 }, (_, i) => ({ ...steady(i), ...(i === 20 && change) })), gc).worst[0]
    expect(with_({ interval: 50, cpu: 38, parts: { simulation: 1, 'world update': 35 } }).cause).toBe('world update')
    expect(with_({ interval: 50, cpu: 38 }, [{ at: 20 * 16.7 + 2, durMs: 30 }]).cause).toBe('garbage collection')
    expect(with_({ interval: 50, cpu: 38 }).cause).toBe('other script')
    expect(with_({ interval: 50 }).cause).toBe('GPU or system')
  })
})
