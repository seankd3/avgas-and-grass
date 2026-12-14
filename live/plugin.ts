// Live play loop for `npm run live`. The game posts voice notes and screenshots here.
// Notes are transcribed locally and appended to .live/log.jsonl for the developer to act on.
// The developer posts status lines (live/say.mjs), which are pushed to the game's crew radio panel.
// The game asks for voices it has no clip for at /__live/tts (live/tts.ts).
import type { Plugin, ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse, voiceCache } from './tts.ts'

export type Status = { working: string; ask?: string; done: { text: string; at: number }[] }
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

// One Python process keeps the model loaded. Each reply names the file it answers.
class Transcriber {
  private child?: ChildProcessWithoutNullStreams
  private waiting = new Map<string, (text: string | Error) => void>()

  constructor(
    private readonly script: string,
    private readonly log: (message: string) => void,
  ) {}

  text(path: string): Promise<string> {
    const child = this.start()
    return new Promise((resolve, reject) => {
      this.waiting.set(path, (reply) => (reply instanceof Error ? reject(reply) : resolve(reply)))
      child.stdin.write(path + '\n')
    })
  }

  // Loads the model ahead of the first note.
  start() {
    return this.child ?? this.spawn()
  }

  private spawn() {
    const child = (this.child = spawn(python, ['-I', this.script], {
      env: { ...process.env, HF_HUB_OFFLINE: '1' },
    }))
    let errors = ''
    child.stderr.on('data', (d: Buffer) => (errors = (errors + d).slice(-2000)))
    createInterface({ input: child.stdout }).on('line', (line) => {
      let reply: { ready?: boolean; path?: string; text?: string; error?: string }
      try {
        reply = JSON.parse(line)
      } catch {
        return this.log('transcriber printed: ' + line)
      }
      const done = reply.path === undefined ? undefined : this.waiting.get(reply.path)
      if (!done) return
      this.waiting.delete(reply.path!)
      done(reply.error === undefined ? (reply.text ?? '') : new Error(reply.error))
    })
    const fail = (error: Error) => {
      if (this.child !== child) return
      this.child = undefined
      for (const done of this.waiting.values()) done(error)
      this.waiting.clear()
    }
    child.on('error', fail)
    child.stdin.on('error', fail)
    child.on('exit', (code) => fail(new Error(`transcriber exited (${code}): ${errors.trim()}`)))
    return child
  }

  stop() {
    this.child?.kill()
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
      const transcriber = new Transcriber(join(server.config.root, 'live/transcribe.py'), (m) =>
        server.config.logger.warn('[live] ' + m),
      )
      transcriber.start()
      server.httpServer?.on('close', () => transcriber.stop())
      const send = (event: string, data: unknown) => server.ws.send(event, data)
      const speak = voiceCache(ttsUrl, ttsCache)

      async function voice(id: string, wav: Buffer, state: unknown) {
        const audio = join(notes, id + '.wav'),
          shot = join(notes, id + '.jpg')
        let text: string
        try {
          writeFileSync(audio, wav)
          text = await transcriber.text(audio)
        } catch (error) {
          send('gg:heard', { id, text: '', error: 'Transcriber unavailable' })
          server.config.logger.error('[live] ' + (error as Error).message)
          return
        }
        // Drop noise that held the mic open but had no words.
        if (!/[a-z0-9]/i.test(text)) {
          rmSync(audio, { force: true })
          rmSync(shot, { force: true })
          send('gg:heard', { id, text: '' })
          return
        }
        const note = {
          id,
          at: new Date().toISOString(),
          text,
          audio,
          shot: existsSync(shot) ? shot : null,
          state,
        }
        try {
          appendFileSync(log, JSON.stringify(note) + '\n')
        } catch (error) {
          server.config.logger.error('[live] ' + (error as Error).message)
          return send('gg:heard', { id, text, error: 'Could not save the note' })
        }
        send('gg:heard', { id, text })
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
        if ((kind === 'shot' || kind === 'voice' || kind === 'track') && !/^[\w-]{1,64}$/.test(id)) return reply(400)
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
            return reply(200)
          }
          if (kind === 'voice') {
            let state: unknown = null
            try {
              state = JSON.parse(decodeURIComponent(String(req.headers['x-live-state'] ?? 'null')))
            } catch {
              /* State is optional context. */
            }
            void voice(id, data, state)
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
