import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import { Radio, crackleNoise } from './radio'

describe('radio static', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('crackles in short bursts with soft edges, about a third of the time', () => {
    const rate = 48000
    const data = crackleNoise(rate * 3, 2, rate)
    let open = 0,
      bursts = 0,
      hardest = 0
    for (let i = 1; i < data.length; i++) {
      if (data[i] !== 0) open++
      // Where a burst opens, it fades in over about 2 ms instead of jumping to full noise.
      if (data[i - 1] === 0 && data[i] !== 0) {
        bursts++
        hardest = Math.max(hardest, Math.abs(data[i]))
      }
    }
    expect(open / data.length).toBeGreaterThan(0.2)
    expect(open / data.length).toBeLessThan(0.45)
    expect(bursts / 3).toBeGreaterThan(5)
    expect(hardest).toBeLessThan(0.05)
  })

  it('plays on the game mix and schedules nothing per frame while a call is on air', () => {
    const audio = fakeAudio()
    for (const [name, value] of Object.entries(audio.globals)) vi.stubGlobal(name, value)
    vi.stubGlobal('AudioContext', function () {
      throw new Error('the radio opened a context of its own')
    })
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('removeEventListener', () => {})
    const spoken: unknown[] = []
    vi.stubGlobal('SpeechSynthesisUtterance', function (this: Record<string, unknown>, text: string) {
      this.text = text
    })
    vi.stubGlobal('speechSynthesis', {
      speaking: false,
      pending: false,
      getVoices: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      speak: (u: unknown) => spoken.push(u),
      cancel: () => {},
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.advanceTimersByTime(5000)
    const input = audio.node('mix-input')
    const radio = new Radio({ altitude: () => 0, output: () => input as unknown as AudioNode })
    radio.ear = { kind: 'cockpit', at: { x: 0, y: 300, z: 0 } }
    radio.say({ speaker: 'marge', text: 'Cub two one, winds calm, strip is dry', from: 'sky', urgent: false })
    radio.update()
    expect(radio.idle).toBe(false) // keyed up and on air
    const keyed = audio.calls.length
    expect(keyed).toBeGreaterThan(0)
    const clock = audio.ctx as unknown as { currentTime: number }
    for (let frame = 0; frame < 30; frame++) {
      clock.currentTime += frame % 10 === 9 ? 0.15 : 1 / 15
      radio.update()
    }
    expect(audio.calls.length).toBe(keyed)
    radio.dispose()
    vi.useRealTimers()
  })
})
