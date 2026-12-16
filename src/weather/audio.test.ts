import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Atmosphere, presets } from './atmosphere'
import { weatherAudio, type Beds } from './audio'

// Just enough Web Audio and Worker to watch what the weather beds build and how loud they play.
class Param {
  targets: number[] = []
  value = 0
  setTargetAtTime(v: number) {
    this.targets.push(v)
  }
  get last() {
    return this.targets.at(-1)
  }
}
function context() {
  const made = { buffers: 0, sources: 0, gains: [] as Param[], stopped: 0 }
  const node = () => ({ connect: (next: unknown) => next, disconnect() {} })
  const ctx = {
    state: 'running',
    sampleRate: 8000,
    currentTime: 0,
    createBuffer: () => (made.buffers++, { copyToChannel() {} }),
    createBufferSource: () => (made.sources++, { ...node(), buffer: null, loop: false, start() {}, stop: () => made.stopped++ }),
    createBiquadFilter: () => ({ ...node(), frequency: { value: 0 } }),
    createGain: () => {
      const gain = new Param()
      made.gains.push(gain)
      return { ...node(), gain }
    },
  }
  return { out: { ...node(), context: ctx } as unknown as AudioNode, made }
}
class FakeWorker {
  static made: FakeWorker[] = []
  posted: unknown[] = []
  terminated = false
  onmessage?: (e: { data: Beds }) => void
  constructor(readonly url: URL) {
    FakeWorker.made.push(this)
  }
  postMessage(message: unknown) {
    this.posted.push(message)
  }
  terminate() {
    this.terminated = true
  }
}

// Run the real worker's bake on the main thread.
async function bake(rate: number) {
  let baked: Beds | undefined
  const scope = { onmessage: undefined as undefined | ((e: { data: number }) => void), postMessage: (d: Beds) => (baked = d) }
  vi.stubGlobal('self', scope)
  vi.resetModules()
  await import('./beds.worker')
  scope.onmessage!({ data: rate })
  return baked!
}

function storm(conditions: Partial<typeof presets.clear>) {
  const weather = new Atmosphere()
  weather.set({ ...presets.clear, ...conditions }, 0)
  // Water streaming over the airframe in cruise.
  weather.film = 1
  weather.speed = 50
  return weather
}

beforeEach(() => {
  FakeWorker.made = []
  vi.stubGlobal('Worker', FakeWorker)
})
afterEach(() => vi.unstubAllGlobals())

describe('weatherAudio', () => {
  it('never starts the bed worker when it is dry or only raining and blowing', () => {
    for (const weather of [storm({}), storm({ ...presets.rain, hail: 0 }), storm({ ...presets.snow })]) {
      const { out, made } = context()
      const sound = weatherAudio(weather)
      for (let i = 0; i < 5; i++) sound.update(out)
      expect(FakeWorker.made).toHaveLength(0)
      expect(made.sources).toBe(0)
      sound.dispose()
    }
  })

  it('bakes only hail: rain and wind are synthesized with the airplane', async () => {
    const beds = await bake(8000)
    expect(Object.keys(beds)).toEqual(['hail'])
    expect(beds.hail).toHaveLength(2)
    expect(beds.hail[0].length).toBe(Math.floor(8000 * 6.41))
    expect(beds.hail[0].some((v) => v !== 0)).toBe(true)
    expect(beds.hail.every((ch) => ch.every(Number.isFinite))).toBe(true)
  })

  it('plays hail once it falls, and fades it out when it stops or the sound goes away', async () => {
    const weather = storm({ ...presets.rain })
    expect(weather.conditions.hail).toBeGreaterThan(0)
    const { out, made } = context()
    const sound = weatherAudio(weather)
    sound.update(out)
    sound.update(out)
    expect(FakeWorker.made).toHaveLength(1)
    const worker = FakeWorker.made[0]
    expect(worker.url.pathname).toMatch(/beds\.worker\.ts$/)
    expect(worker.posted).toEqual([8000])

    worker.onmessage!({ data: await bake(8000) })
    expect(worker.terminated).toBe(true)
    // One looping hail bed: no glass, fabric or wind loops alongside it.
    expect(made.sources).toBe(1)
    expect(made.gains).toHaveLength(1)
    const hail = made.gains[0]

    sound.update(out)
    expect(hail.last).toBeGreaterThan(0)
    // Hail ends: the bed fades to exact silence and no new worker starts.
    weather.set({ ...weather.conditions, hail: 0 }, 0)
    sound.update(out)
    expect(hail.last).toBe(0)
    weather.set({ ...presets.rain }, 0)
    sound.update(out)
    expect(hail.last).toBeGreaterThan(0)
    // Muted, paused or out of the cockpit, main passes no bus.
    sound.update(undefined)
    expect(hail.last).toBe(0)
    sound.update(out)
    expect(FakeWorker.made).toHaveLength(1)
    expect(made.sources).toBe(1)

    sound.dispose()
    expect(made.stopped).toBe(1)
  })
})
