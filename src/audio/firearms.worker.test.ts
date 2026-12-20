import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import { sounds } from '../player/effects'
import { firearms, firearmSounds, render, variants, type Clip, type ClipRequest } from './firearms'

class AudioWorker {
  requests: ClipRequest[] = []
  onmessage!: (e: { data: Clip }) => void
  onerror!: () => void
  onmessageerror!: () => void
  postMessage(request: ClipRequest) {
    this.requests.push(request)
  }
  terminate = vi.fn()
  start = () => this as unknown as Worker
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('warms one variant at a time in playback order and transfers the original stereo samples', async () => {
  const worker = new AudioWorker()
  const bank = firearms()
  // Run the actual worker entry point, including the transfer that detaches its buffers.
  let reply: Clip
  const scope = {
    onmessage: undefined as undefined | ((event: { data: ClipRequest }) => void),
    postMessage(clip: Clip, options: StructuredSerializeOptions) {
      reply = structuredClone(clip, options)
      expect(clip.channels.map(c => c.byteLength)).toEqual([0, 0])
      worker.onmessage({ data: reply })
    },
  }
  vi.stubGlobal('self', scope)
  await import('./firearms.worker')
  const start = vi.fn(worker.start)
  bank.warm(start)
  bank.warm(start)
  vi.advanceTimersByTime(999)
  expect(start).not.toHaveBeenCalled()
  vi.advanceTimersByTime(500)
  expect(worker.requests).toEqual([['shotgun', 0]])

  // Always pick the newest available variant. Warming itself must not consume random draws.
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.999)
  let count = 0, bytes = 0
  for (let v = 0; v < Math.max(...firearmSounds.map(variants)); v++) {
    for (const name of firearmSounds) {
      if (v >= variants(name)) continue
      expect(worker.requests[count]).toEqual([name, v])
      scope.onmessage!({ data: worker.requests[count++] })
      const clip = bank.pick(name)
      expect(clip).toBe(reply!)
      const expected = render(name, v)
      expect(clip.rate).toBe(expected.rate)
      clip.channels.forEach((c, i) => {
        bytes += c.byteLength
        expect(c.length).toBe(expected.channels[i].length)
        expect(c.every((x, j) => Object.is(x, expected.channels[i][j]))).toBe(true)
      })
      vi.advanceTimersByTime(49)
      expect(worker.requests).toHaveLength(count)
      vi.advanceTimersByTime(1)
    }
  }
  expect(random).toHaveBeenCalledTimes(count)
  expect(bytes).toBeLessThan(16 * 1024 * 1024)
  expect(worker.terminate).toHaveBeenCalledOnce()
  bank.warm(start)
  vi.runAllTimers()
  expect(start).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps on-demand clips and resumes only missing work across player rebuilds', () => {
  const workers: AudioWorker[] = []
  vi.stubGlobal('Worker', class extends AudioWorker {
    constructor(url: URL) {
      super()
      expect(url.pathname).toMatch(/firearms\.worker\.ts$/)
      workers.push(this)
    }
  })
  const { ctx, nodes, node } = fakeAudio()
  Object.assign(ctx, { createDelay: () => node('delay') })
  const player = () => sounds(() => ctx, () => false)
  player().dispose()
  vi.runAllTimers()
  expect(workers).toHaveLength(0)
  const first = player()
  first.shot('revolver')
  vi.advanceTimersByTime(1000)
  const worker = workers[0]
  expect(worker.requests).toEqual([['shotgun', 0]])
  const buffers = vi.spyOn(ctx, 'createBuffer')
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.25)
  const start = nodes.length
  first.shot('shotgun')
  worker.onmessage({ data: render('shotgun') })
  first.shot('shotgun')
  expect(buffers.mock.calls.map(([, , rate]) => rate)).toEqual([48000, 24000])
  expect(random).toHaveBeenCalledTimes(12)
  const played = nodes.slice(start)
  const rates = played.filter(n => n.kind === 'buffer-source').map(n => (n.playbackRate as AudioParam).value)
  const gains = played.filter(n => n.kind === 'gain').map(n => (n.gain as AudioParam).value)
  expect(rates).toEqual([0.9875, 0.985, 0.9875, 0.985])
  expect(gains).toEqual([0.97, 0.97, 0.97, 0.97])
  vi.advanceTimersByTime(50)
  expect(worker.requests[1]).toEqual(['pump', 0])
  first.dispose()
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  const next = player()
  worker.onmessage({ data: render('pump') })
  vi.advanceTimersByTime(1000)
  expect(workers[1].requests).toEqual([['pump', 0]])
  next.dispose()
  expect(workers[1].terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['constructor', 'postMessage', 'onerror', 'onmessageerror', 'timeout'] as const)(
  'falls back to paced local rendering on worker %s failure',
  (failure) => {
    const bank = firearms()
    const worker = new AudioWorker()
    const blocked = () => { throw Error('Worker unavailable') }
    if (failure === 'postMessage') worker.postMessage = blocked
    bank.warm(failure === 'constructor' ? blocked : worker.start)
    vi.advanceTimersByTime(1000)
    if (failure === 'onerror' || failure === 'onmessageerror') worker[failure]()
    if (failure === 'timeout') vi.advanceTimersByTime(10000)
    if (failure !== 'constructor') {
      expect(worker.terminate).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(50)
    }
    bank.stopWarming()
    const replacement = new AudioWorker()
    bank.warm(replacement.start)
    vi.advanceTimersByTime(1000)
    expect(replacement.requests).toEqual([['revolver', 0]])
    bank.stopWarming()
    expect(vi.getTimerCount()).toBe(0)
  },
)
