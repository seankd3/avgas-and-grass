import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cachePath, parse, voiceCache, type Line } from './tts.ts'

const voice = { blend: 'bm_george:0.7,bm_fable:0.3', speed: 1.06, pitch: 1 }
const line: Line = { speaker: 'crew', voice, text: 'Update landed. Fog over the river.' }
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

function service() {
  const calls: string[] = []
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push(url + ' ' + init?.body)
    await new Promise((r) => setTimeout(r, 5))
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/ogg' } })
  }
  const dir = mkdtempSync(join(tmpdir(), 'gg-tts-'))
  dirs.push(dir)
  return { calls, fetch, dir }
}

describe('live voice cache', () => {
  it('renders a line once on the desktop and serves it from disk after', async () => {
    const s = service()
    const speak = voiceCache('http://desktop:8796/', s.dir, s.fetch)
    expect([...(await speak(line))]).toEqual([1, 2, 3])
    expect(existsSync(cachePath(s.dir, line))).toBe(true)
    const again = voiceCache('http://desktop:8796', s.dir, s.fetch) // a restarted dev server
    expect([...(await again({ ...line, text: 'update landed fog over the river' }))]).toEqual([1, 2, 3])
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0]).toMatch(/^http:\/\/desktop:8796\/tts /)
  })

  it('asks once for a line requested twice at the same time, and again for a new voice', async () => {
    const s = service()
    const speak = voiceCache('http://desktop:8796', s.dir, s.fetch)
    await Promise.all([speak(line), speak(line)])
    expect(s.calls).toHaveLength(1)
    await speak({ ...line, voice: { ...voice, speed: 1 } })
    expect(s.calls).toHaveLength(2)
  })

  it('reports a failed render and keeps nothing', async () => {
    const s = service()
    const speak = voiceCache('http://desktop:8796', s.dir, async () => new Response('', { status: 500 }))
    await expect(speak(line)).rejects.toThrow(/500/)
    expect(existsSync(cachePath(s.dir, line))).toBe(false)
  })

  it('only accepts well-formed requests', () => {
    expect(parse(line)).toEqual(line)
    expect(parse({ ...line, speaker: '../etc' })).toBeUndefined()
    expect(parse({ ...line, text: 'x'.repeat(900) })).toBeUndefined()
    expect(parse({ ...line, voice: { ...voice, blend: 'af_heart; rm -rf' } })).toBeUndefined()
    expect(parse({ ...line, voice: { ...voice, pitch: 9 } })).toBeUndefined()
    expect(parse(null)).toBeUndefined()
  })
})
