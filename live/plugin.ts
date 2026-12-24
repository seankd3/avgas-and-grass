// Live play loop for `npm run live`. The game streams the microphone and posts screenshots here.
// live/transcribe.py records the session, cuts it into utterances and transcribes them. Each
// utterance becomes a note in .live/log.jsonl, with the game state and a frame from when it began.
// The developer posts status lines (live/say.mjs), which are pushed to the game's crew radio panel.
// The game asks for voices it has no clip for at /__live/tts (live/tts.ts).
import type { Plugin, ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse, voiceCache } from './tts.ts'

export type Status = { working: string; ask?: string; done: { text: string; at: number }[] }
export type Heard = { id: string; at: string; text: string; note: boolean; audio: string | null; again?: boolean }
const keepDone = 6
const maxBody = 8 * 1024 * 1024
const python = process.env.GG_LIVE_PYTHON ?? join(homedir(), '.local/share/gg-live/.venv/bin/python')
// The Kokoro service on the home desktop (docs/VOICES.md), and where its clips are kept.
const ttsUrl = process.env.GG_TTS_URL ?? 'http://sean-desktop:8796'
const ttsCache = process.env.GG_TTS_CACHE ?? join(homedir(), '.cache/gg-voices')

function body(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (part: Buffer) => {
      size += part.length
      if (size > maxBody) reject(new Error('too large'))
      else parts.push(part)
    })
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })
}

// One Python process keeps the models loaded and hears the whole session.
class Listener {
  private child?: ChildProcessWithoutNullStreams
  private exited = 0 // when it last exited; a crash loop waits before the next start

  constructor(
    private readonly script: string,
    private readonly dir: string,
    private readonly on: {
      heard: (h: Heard) => void
      busy: (n: number) => void
      failed: (message: string) => void
      log: (message: string) => void
    },
  ) {}

  /** False while the transcriber is down, when the message is not taken. */
  feed(message: object) {
    if (!this.child && Date.now() - this.exited < 10000) return false
    this.start().stdin.write(JSON.stringify(message) + '\n')
    return true
  }

  // Loads the models ahead of the first words.
  start() {
    return this.child ?? this.spawn()
  }

  private spawn() {
    const child = (this.child = spawn(python, ['-I', this.script, this.dir], {
      env: { ...process.env, HF_HUB_OFFLINE: '1' },
    }))
    let errors = ''
    child.stderr.on('data', (d: Buffer) => (errors = (errors + d).slice(-2000)))
    createInterface({ input: child.stdout }).on('line', (line) => {
      let reply: { heard?: Heard; busy?: number }
      try {
        reply = JSON.parse(line)
      } catch {
        return this.on.log('transcriber printed: ' + line)
      }
      if (reply.heard) this.on.heard(reply.heard)
      if (reply.busy !== undefined) this.on.busy(reply.busy)
    })
    const fail = (error: Error) => {
      if (this.child !== child) return
      this.child = undefined
      this.exited = Date.now()
      this.on.busy(0)
      this.on.failed(error.message)
    }
    child.on('error', fail)
    child.stdin.on('error', fail)
    child.on('exit', (code) => fail(new Error(`transcriber exited (${code}): ${errors.trim()}`)))
    return child
  }

  stop() {
    this.child?.stdin.end()
  }
}

// Recent values by time, to find what was on screen when an utterance began.
class Timeline<T> {
  private items: { at: number; value: T }[] = []
  constructor(private readonly keep: number) {}
  add(at: number, value: T) {
    this.items.push({ at, value })
    this.items.sort((a, b) => a.at - b.at)
    if (this.items.length > this.keep) this.items.shift()
  }
  // The last value at or before `at`, else the first one after it, within `within` ms.
  near(at: number, within: number) {
    const before = this.items.filter((i) => i.at <= at).at(-1)
    const after = this.items.find((i) => i.at > at)
    const best = before && at - before.at <= within ? before : after && after.at - at <= within ? after : undefined
    return best?.value
  }
}

export function live(): Plugin {
  return {
    name: 'gg-live',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      if (!process.env.VITE_LIVE) return
      const dir = join(server.config.root, '.live'),
        notes = join(dir, 'notes'),
        log = join(dir, 'log.jsonl'),
        statusFile = join(dir, 'status.json'),
        tracks = join(dir, 'tracks')
      let status: Status = { working: '', done: [] }
      try {
        status = JSON.parse(readFileSync(statusFile, 'utf8')) as Status
      } catch {
        /* First session. */
      }
      const send = (event: string, data: unknown) => server.ws.send(event, data)
      const speak = voiceCache(ttsUrl, ttsCache)
      const states = new Timeline<unknown>(240) // about four minutes at one a second
      const frames = new Timeline<Buffer>(24)
      // Only one tab streams at a time; another takes over once this one ends or goes quiet.
      // Replies go to the tab that streamed last.
      let stream = '',
        owner = '',
        streamed = 0,
        heardTo = -Infinity // when the last chunk of this stream began, to know a repeat

      const listener = new Listener(join(server.config.root, 'live/transcribe.py'), dir, {
        heard: (h) => note(h),
        busy: (n) => send('gg:busy', { stream: owner, n }),
        failed: (m) => {
          server.config.logger.error('[live] ' + m)
          send('gg:heard', { stream: owner, id: '', text: '', error: 'Transcriber unavailable' })
        },
        log: (m) => server.config.logger.warn('[live] ' + m),
      })
      listener.start()
      // When the audio stops without an end (tab closed or crashed), finish what was said. A game
      // that stalls for a few seconds delivers the held-up audio late, so this waits well past that.
      const idle = setInterval(() => {
        if (!stream || Date.now() - streamed < 20000) return
        listener.feed({ end: true })
        stream = ''
      }, 1000)
      server.httpServer?.on('close', () => {
        clearInterval(idle)
        listener.stop()
      })

      // The transcriber keeps a phrase's audio until told it is written down, and hears it again
      // after a restart otherwise.
      function note(h: Heard) {
        if (keepNote(h)) listener.feed({ kept: h.id })
      }
      function keepNote(h: Heard) {
        if (!h.note) return true
        if (h.again && existsSync(log) && readFileSync(log, 'utf8').includes(`"id":"${h.id}"`)) return true
        const start = Date.parse(h.at)
        const jpg = frames.near(start, 8000)
        const shot = jpg ? join(notes, h.id + '.jpg') : null
        const state = states.near(start + 300, 5000) ?? null
        const entry = { id: h.id, at: new Date().toISOString(), text: h.text, audio: h.audio, shot, state }
        try {
          if (shot) writeFileSync(shot, jpg!)
          appendFileSync(log, JSON.stringify(entry) + '\n')
        } catch (error) {
          server.config.logger.error('[live] ' + (error as Error).message)
          send('gg:heard', { stream: owner, id: h.id, text: h.text, error: 'Could not save the note' })
          return false
        }
        send('gg:heard', { stream: owner, id: h.id, text: h.text })
        return true
      }

      server.middlewares.use('/__live', (req: IncomingMessage, res: ServerResponse, next) => {
        const url = new URL(req.url ?? '/', 'http://local')
        const [kind, id = ''] = url.pathname.split('/').filter(Boolean)
        const reply = (code: number, data: unknown = {}) => {
          res.statusCode = code
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(data))
        }
        if (req.method === 'GET' && kind === 'status') return reply(200, status)
        if (req.method !== 'POST') return next()
        // Only the game page and local scripts may post. Other sites could otherwise inject notes.
        const origin = req.headers.origin
        let foreign = req.headers['sec-fetch-site'] === 'cross-site'
        try {
          foreign ||= !!origin && new URL(origin).host !== req.headers.host
        } catch {
          foreign = true
        }
        if (foreign) return reply(403)
        if (['shot', 'track', 'audio'].includes(kind) && !/^[\w-]{1,64}$/.test(id)) return reply(400)
        body(req).then(
          (data) => {
            try {
              mkdirSync(notes, { recursive: true })
              handle(data)
            } catch (error) {
              server.config.logger.error('[live] ' + (error as Error).message)
              reply(500)
            }
          },
          () => reply(413),
        )
        function handle(data: Buffer) {
          if (kind === 'tts') {
            let line
            try {
              line = parse(JSON.parse(data.toString()))
            } catch {
              /* Not JSON. */
            }
            if (!line) return reply(400)
            speak(line).then(
              (audio) => {
                res.statusCode = 200
                res.setHeader('content-type', 'audio/ogg')
                res.end(audio)
              },
              (error: Error) => {
                server.config.logger.warn('[live] voice: ' + error.message)
                reply(502)
              },
            )
            return
          }
          if (kind === 'shot') {
            writeFileSync(join(notes, id + '.jpg'), data)
            if (id.startsWith('tl-')) frames.add(Date.now(), data) // time-lapse frames are screenshots too
            return reply(200)
          }
          // Frames grabbed as the player starts talking, for the note's screenshot.
          if (kind === 'frame') {
            const at = Number(url.searchParams.get('at'))
            if (!Number.isFinite(at)) return reply(400)
            frames.add(at, data)
            return reply(200)
          }
          // About a second of 16 kHz mono 16-bit audio, with the game state at the time.
          if (kind === 'audio') {
            // The mic turned off: finish the note in progress.
            if (url.searchParams.get('end') === '1') {
              if (id === stream) {
                listener.feed({ end: true })
                stream = ''
              }
              return reply(200)
            }
            const at = Number(url.searchParams.get('at'))
            if (!Number.isFinite(at) || data.length % 2) return reply(400)
            const now = Date.now()
            if (id !== stream) {
              if (stream) return reply(409)
              if (owner !== id) heardTo = -Infinity
              stream = owner = id
            }
            streamed = now
            if (at <= heardTo) return reply(202) // sent again because the first reply was lost
            const header = (name: string) => decodeURIComponent(String(req.headers[name] ?? ''))
            try {
              const state = header('x-live-state')
              if (state) states.add(at + data.length / 32, JSON.parse(state)) // taken as the chunk ended
            } catch {
              /* State is optional context. */
            }
            const taken = listener.feed({
              audio: data.toString('base64'),
              at,
              hidden: url.searchParams.get('hidden') === '1',
              radio: header('x-live-radio'),
            })
            if (!taken) return reply(503)
            heardTo = at
            return reply(202)
          }
          // Flight recorder samples (src/record), one JSON object per line, for tools/evolution.
          if (kind === 'track') {
            mkdirSync(tracks, { recursive: true })
            appendFileSync(join(tracks, id + '.jsonl'), data.toString().trim() + '\n')
            return reply(200)
          }
          if (kind === 'status') {
            const update = JSON.parse(data.toString() || '{}') as { working?: unknown; done?: unknown; ask?: unknown }
            const text = (v: unknown) => v === undefined || typeof v === 'string'
            if (!text(update.working) || !text(update.done) || !text(update.ask)) return reply(400)
            if (typeof update.done === 'string' && update.done) {
              status.done = [{ text: update.done, at: Date.now() }, ...status.done].slice(0, keepDone)
              if (status.working === update.done) status.working = ''
            }
            if (typeof update.working === 'string') status.working = update.working
            if (typeof update.ask === 'string') status.ask = update.ask
            writeFileSync(statusFile, JSON.stringify(status))
            send('gg:status', status)
            return reply(200, status)
          }
          next()
        }
      })
    },
  }
}
