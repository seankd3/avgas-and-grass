// On-demand voices for `npm run live`: the crew radio's lines, and any character line no shipped
// clip covers. Each is rendered by the Kokoro service on the home desktop (tools/voices/kokoro.py
// serve, docs/VOICES.md) and kept on disk, so a line is only ever rendered once per voice.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { words, type Neural } from '../src/voice/library.ts'

export interface Line {
  speaker: string
  voice: Neural
  text: string
}
type Fetch = (url: string, init?: RequestInit) => Promise<Response>

// A request from the page, checked before it reaches the service.
export function parse(body: unknown): Line | undefined {
  const b = body as Partial<Line> | null
  const v = b?.voice
  if (typeof b?.speaker !== 'string' || !/^[\w-]{1,32}$/.test(b.speaker)) return undefined
  if (typeof b.text !== 'string' || b.text.length > 800 || !/[a-z0-9]/i.test(b.text)) return undefined
  if (!v || typeof v.blend !== 'string' || !/^[a-z_]+(:[\d.]+)?(,[a-z_]+(:[\d.]+)?)*$/.test(v.blend)) return undefined
  const range = (n: unknown) => typeof n === 'number' && n >= 0.5 && n <= 2
  if (!range(v.speed) || !range(v.pitch)) return undefined
  return { speaker: b.speaker, text: b.text, voice: { blend: v.blend, speed: v.speed, pitch: v.pitch } }
}

export function cachePath(dir: string, line: Line) {
  const id = createHash('sha1')
    .update(JSON.stringify(line.voice) + '\u0000' + words(line.text).join(' '))
    .digest('hex')
    .slice(0, 20)
  return join(dir, line.speaker, id + '.ogg')
}

export function voiceCache(url: string, dir: string, fetchFn: Fetch = (u, i) => fetch(u, i)) {
  const pending = new Map<string, Promise<Buffer>>()
  return function speak(line: Line): Promise<Buffer> {
    const path = cachePath(dir, line)
    if (existsSync(path)) return Promise.resolve(readFileSync(path))
    let job = pending.get(path)
    if (job) return job
    job = fetchFn(url.replace(/\/$/, '') + '/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voice: line.voice, text: line.text }),
      signal: AbortSignal.timeout(120000), // a busy desktop is slow; a late clip is still kept
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`voice service answered ${res.status}`)
        const data = Buffer.from(await res.arrayBuffer())
        mkdirSync(join(path, '..'), { recursive: true })
        writeFileSync(path + '.tmp', data)
        renameSync(path + '.tmp', path)
        return data
      })
      .finally(() => pending.delete(path))
    pending.set(path, job)
    return job
  }
}
