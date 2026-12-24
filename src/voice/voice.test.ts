import { describe, expect, it } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import { callsign, customers, shortCall } from '../career/cast'
import { sampleFront } from '../weather/fronts'
import { chatter } from '../career/chatter'
import { at, spokenTime } from '../career/clock'
import { placesFrom } from '../career/places'
import { inEarshot } from '../career/radio'
import { rng } from '../career/rng'
import { routineBeats, scenarios, type World } from '../career/scenarios'
import { chapters, named, scenes } from '../career/story'
import { altitude, strips } from '../land'
import { VoiceBank } from './bank'
import { crackle, crackleLevel, dropouts, transmit } from './fx'
import { key, Library, words, type Manifest } from './library'

const clip = (file: string, text: string) => ({ file, text, seconds: 1 })
const manifest: Manifest = {
  version: 1,
  clips: {
    marge: [
      clip('m/whole.ogg', "Copy, Tamarack signed for it. That's your first one, hon."),
      clip('m/copy.ogg', 'Copy, Tamarack signed for it.'),
      clip('m/one.ogg', 'one'),
      clip('m/hundred.ogg', 'hundred'),
      clip('m/forty.ogg', 'forty'),
      clip('m/dollars.ogg', 'dollars'),
      clip('m/books.ogg', 'on the books.'),
    ],
    fss: [clip('f/wind.ogg', 'Wind'), clip('f/three.ogg', 'Three'), clip('f/at.ogg', 'zero at')],
  },
}

describe('voice manifest', () => {
  it('reads numerals and punctuation the way the clips were named', () => {
    expect(words("Copy, Tamarack signed for it. 140 dollars on the books.")).toEqual(
      'copy tamarack signed for it one hundred forty dollars on the books'.split(' '),
    )
    expect(words('P-A eighteen, Two-oh-six')).toEqual(['p', 'a', 'eighteen', 'two', 'oh', 'six'])
    expect(words('It’s on')).toEqual(["it's", 'on'])
    expect(key('marge', 'Copy, Tamarack!')).toBe(key('marge', 'copy tamarack'))
    expect(key('marge', 'Copy')).not.toBe(key('hank', 'Copy'))
  })

  it('plays a whole clip when the line was rendered as written', () => {
    const lib = new Library(manifest)
    expect(lib.plan('marge', "Copy, Tamarack signed for it. That's your first one, hon.")?.map((c) => c.file)).toEqual(['m/whole.ogg'])
  })

  it('joins the fewest clips that say a line with a changing part', () => {
    const lib = new Library(manifest)
    const plan = lib.plan('marge', 'Copy, Tamarack signed for it. 140 dollars on the books.')
    expect(plan?.map((c) => c.file)).toEqual(['m/copy.ogg', 'm/one.ogg', 'm/hundred.ogg', 'm/forty.ogg', 'm/dollars.ogg', 'm/books.ogg'])
    expect(lib.plan('fss', 'Wind three three zero at')).toHaveLength(4)
  })

  it("gives up on a line no clips cover, and never borrows another speaker's clips", () => {
    const lib = new Library(manifest)
    expect(lib.plan('marge', 'Copy, Tamarack signed for it. 147 dollars on the books.')).toBeUndefined()
    expect(lib.plan('hank', 'Copy, Tamarack signed for it.')).toBeUndefined()
    expect(lib.plan('marge', '...')).toBeUndefined()
  })
})

describe('voice bank', () => {
  const ctx = { decodeAudioData: async (b: ArrayBuffer) => ({ duration: b.byteLength }) as unknown as AudioBuffer } as BaseAudioContext
  const voice = { blend: 'af_heart', speed: 1, pitch: 1 }
  function server(clips: Manifest | null, live = true) {
    const calls: string[] = []
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push((init?.method ?? 'GET') + ' ' + url)
      if (url.endsWith('manifest.json')) return clips ? new Response(JSON.stringify(clips)) : new Response('', { status: 404 })
      if (url === '/__live/tts') return live ? new Response(new Uint8Array(7)) : new Response('', { status: 502 })
      return new Response(new Uint8Array(3))
    }
    return { calls, fetch }
  }

  it('decodes the clips from the manifest and reuses them', async () => {
    const s = server(manifest)
    const bank = new VoiceBank({ base: '/voices/', fetch: s.fetch })
    expect((await bank.line(ctx, 'marge', voice, 'Copy, Tamarack signed for it.'))?.length).toBe(1)
    await bank.line(ctx, 'marge', voice, 'Copy, Tamarack signed for it.')
    expect(s.calls).toEqual(['GET /voices/manifest.json', 'GET /voices/m/copy.ogg'])
  })

  it('asks the dev server for a line no clip covers, under npm run live', async () => {
    const s = server(manifest)
    const bank = new VoiceBank({ base: '/voices/', fetch: s.fetch, live: true })
    const got = await bank.line(ctx, 'crew', voice, 'Update landed. Fog over the river.')
    expect(got?.[0].duration).toBe(7)
    expect(s.calls).toContain('POST /__live/tts')
  })

  it('falls back to speech synthesis when nothing can say the line, and remembers which', async () => {
    const s = server(null, false)
    const bank = new VoiceBank({ base: '/voices/', fetch: s.fetch, live: true })
    expect(await bank.line(ctx, 'marge', voice, 'Something new.')).toBeUndefined()
    expect([...bank.missed]).toEqual(['marge: Something new.'])
    // A failed render isn't cached: the next try asks again.
    await bank.line(ctx, 'marge', voice, 'Something new.')
    expect(s.calls.filter((c) => c === 'POST /__live/tts')).toHaveLength(2)
  })

  it('retries the manifest after a transient fetch failure', async () => {
    let attempts = 0
    const fetch = async (url: string) => {
      if (url.endsWith('manifest.json')) {
        attempts++
        return attempts === 1 ? new Response('', { status: 503 }) : new Response(JSON.stringify(manifest))
      }
      return new Response(new Uint8Array(3))
    }
    const bank = new VoiceBank({ base: '/voices/', fetch })
    expect(await bank.line(ctx, 'marge', voice, 'Copy, Tamarack signed for it.')).toBeUndefined()
    expect((await bank.line(ctx, 'marge', voice, 'Copy, Tamarack signed for it.'))?.length).toBe(1)
    expect(attempts).toBe(2)
  })

  it('resolves transmit().done when stop() interrupts playback', async () => {
    const { ctx } = fakeAudio()
    const handle = transmit(ctx, ctx.destination, [{ duration: 2 } as AudioBuffer])
    handle.stop()
    await expect(handle.done).resolves.toBeUndefined()
  })
})

describe('lightning on the radio', () => {
  const strike = { distance: 3000, power: 0.8, second: 0, shape: 0.4 }
  it('is louder the closer it is, and never a bang', () => {
    const at = (distance: number) => crackleLevel({ ...strike, distance })
    expect(at(1500)).toBeGreaterThan(at(6000) * 2)
    expect(at(6000)).toBeGreaterThan(at(20000) * 2)
    expect(crackleLevel({ distance: 0, power: 1 })).toBeLessThan(0.3)
  })
  it('crackles once for each stroke', () => {
    const peaks = (second: number) => {
      const { ctx, calls } = fakeAudio()
      crackle(ctx, ctx.destination, { ...strike, second })
      return calls.filter((c) => c.method === 'linearRampToValueAtTime')
    }
    expect(peaks(0)).toHaveLength(1)
    const [first, again] = peaks(0.55)
    expect(again.args[1]).toBeGreaterThan(first.args[1])
    expect(again.args[0]).toBeCloseTo(first.args[0] * 0.55)
  })
})

describe('in person', () => {
  const at = { x: 100, y: 0, z: 100 }, turn = { x: 0, y: 0, z: 0, w: 1 }
  it('is heard near where it was said, or in the cabin in flight', () => {
    expect(inEarshot(at, { at: { x: 120, y: 0, z: 110 }, turn, airborne: false })).toBe(true)
    expect(inEarshot(at, { at: { x: 400, y: 0, z: 100 }, turn, airborne: false })).toBe(false)
    expect(inEarshot('cabin', { at, turn, airborne: true })).toBe(true)
    expect(inEarshot('cabin', { at, turn, airborne: false })).toBe(false)
    expect(inEarshot('cabin', { at, turn, airborne: false, seated: true })).toBe(true)
    expect(inEarshot(at, null)).toBe(false)
    expect(inEarshot(undefined, { at, turn, airborne: false })).toBe(false)
  })
})

describe('dropouts', () => {
  it('loses nothing on a clear signal and some of a weak one, inside the line', () => {
    let s = 7
    const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
    expect(dropouts(6, 1, random)).toEqual([])
    const weak = dropouts(6, 0.25, random)
    expect(weak.length).toBeGreaterThan(0)
    for (const [a, b] of weak) expect(a >= 0.2 && b <= 6.2 && b > a).toBe(true)
  })
})

// The shipped clips (tools/voices/build.mjs) against lines the game actually generates.
const shipped = Object.values(import.meta.glob<Manifest>('../../public/voices/manifest.json', { eager: true, import: 'default' }))[0]
describe.runIf(shipped)('shipped voices', () => {
  const lib = shipped ? new Library(shipped) : new Library({ version: 1, clips: {} })
  const places = placesFrom(strips)

  it('cover every kind of background radio traffic', () => {
    const missing = new Set<string>()
    for (let i = 0; i < 3000; i++) {
      const r = rng(i * 977 + 3)
      const c = chatter(r, places, 1440 * 3 + (i * 13) % 4320, (p, t) => sampleFront(i, t, p.x, p.z, p.y), [], i % 2 === 0)
      if (!lib.plan(c.speaker, c.text)) missing.add(c.speaker + ': ' + c.text)
    }
    // Mine-only improving trend (Copper Jack trend:open) must also be covered by shipped clips.
    const mine = places.find((p) => p.type === 'mine')!
    const steady = { ...sampleFront(1997, 1440 * 3 + 12 * 60, mine.x, mine.z, mine.y), windX: 2, windZ: 1, gusts: 0, visibilityM: 12000, ceilingM: 2500, temperatureC: 8, rain: 0, snow: 0, cover: 0.2, icingRisk: 0, trend: 'steady' as const }
    let sawMineOpen = false
    for (let i = 0; i < 200; i++) {
      const c = chatter(rng(500 + i), places, 1440 * 3 + 12 * 60, (p) => (p === mine ? { ...steady, trend: 'improving' as const } : steady), [], false)
      if (c.key === 'trend:open') sawMineOpen = true
      if (!lib.plan(c.speaker, c.text)) missing.add(c.speaker + ': ' + c.text)
    }
    expect(sawMineOpen).toBe(true)
    expect([...missing].slice(0, 5)).toEqual([])
  })

  it('cover every story and rescue line, wherever the job sends you', () => {
    const missing = new Set<string>()
    const check = (speaker: string, text: string) => lib.plan(speaker, text) || missing.add(speaker + ': ' + text)
    const base = places.find((p) => p.home)!
    for (const s of [...scenarios, ...chapters])
      for (let i = 0; i < 120; i++) {
        const w: World = { places, base, now: at(3 + (i % 40), 4 + (i % 19)), altitude }
        const b = s.build(rng(123457 + i * 104729), w)
        if (!b) continue
        const near = b.search && places.find((p) => p.id === b.search!.near)?.name
        const vars: Record<string, string> = {
          call: callsign, short: shortCall, to: b.to.name, from: b.from.name, near: near ?? '', time: spokenTime(b.deadline),
          customer: customers[s.customer].name, title: s.title.toLowerCase(), pay: s.pay + ' dollars', ...b.vars,
        }
        for (const beat of s.beats) for (const [speaker, text] of beat.say ?? []) check(speaker, text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? ''))
      }
    const story = { ...named(places), call: callsign, short: shortCall }
    for (const sc of scenes) for (const [speaker, text] of sc.say ?? []) check(speaker, text.replace(/\{(\w+)\}/g, (_, k: string) => story[k as keyof typeof story] ?? ''))
    const job = { call: callsign, short: shortCall, to: 'Tamarack', customer: 'Tanana Valley Trading', title: 'store freight', time: 'nine forty-five tonight', pay: '1235 dollars', load: 'Marlys Demientieff is waiting at Needle Pass.' }
    for (const beat of routineBeats) for (const [speaker, text] of beat.say ?? []) check(speaker, text.replace(/\{(\w+)\}/g, (_, k: string) => job[k as keyof typeof job] ?? ''))
    expect([...missing].slice(0, 5)).toEqual([])
  }, 30000)

  it('cover every deadline Marge can give', () => {
    for (let m = 0; m < 1440; m++)
      expect(lib.plan('marge', `They need it by ${spokenTime(m)}.`), spokenTime(m)).toBeDefined()
  })
})
