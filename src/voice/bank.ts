// Finds and decodes the audio for a character's line: pre-rendered clips from public/voices, or
// under `npm run live` a clip the dev server renders on the desktop (live/tts.ts). Undefined means
// neither has it, and the caller falls back to speech synthesis.
import { Library, type Manifest, type Neural } from './library'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
export interface BankOptions {
  base: string // where manifest.json and the clips are served
  live?: boolean // ask the dev server for lines no clip covers
  fetch?: Fetch
}

const keep = 160 // decoded clips held for reuse

export class VoiceBank {
  private library?: Promise<Library | undefined>
  private decoded = new Map<string, Promise<AudioBuffer | undefined>>()
  readonly missed = new Set<string>() // lines that fell back, for the docs and the dev console

  constructor(private readonly opts: BankOptions) {}

  private get fetch(): Fetch {
    return this.opts.fetch ?? ((url, init) => fetch(url, init))
  }

  manifest() {
    if (!this.library) {
      const load = this.fetch(this.opts.base + 'manifest.json')
        .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : undefined))
        .then((m) => (m?.version === 1 ? new Library(m) : undefined))
        .catch(() => undefined)
        .then((lib) => {
          if (!lib && this.library === load) this.library = undefined
          return lib
        })
      this.library = load
    }
    return this.library
  }

  // The buffers to play in order, or undefined when only speech synthesis can say it.
  async line(ctx: BaseAudioContext, speaker: string, voice: Neural, text: string): Promise<AudioBuffer[] | undefined> {
    const plan = (await this.manifest())?.plan(speaker, text)
    if (plan) {
      const buffers = await Promise.all(plan.map((c) => this.decode(ctx, this.opts.base + c.file)))
      if (buffers.every((b) => b)) return buffers as AudioBuffer[]
    }
    if (this.opts.live) {
      const live = await this.decode(ctx, '/__live/tts', JSON.stringify({ speaker, voice, text }))
      if (live) return [live]
    }
    this.missed.add(speaker + ': ' + text)
    return undefined
  }

  private decode(ctx: BaseAudioContext, url: string, body?: string) {
    const id = body ? url + '\u0000' + body : url
    let hit = this.decoded.get(id)
    if (hit) {
      this.decoded.delete(id) // most recent last
      this.decoded.set(id, hit)
      return hit
    }
    hit = this.fetch(url, body ? { method: 'POST', body, headers: { 'content-type': 'application/json' } } : undefined)
      .then((r) => (r.ok ? r.arrayBuffer() : undefined))
      .then((data) => (data ? ctx.decodeAudioData(data) : undefined))
      .catch(() => undefined)
    // A failed fetch is not remembered, so the next line tries again.
    void hit.then((b) => b || this.decoded.delete(id))
    this.decoded.set(id, hit)
    while (this.decoded.size > keep) this.decoded.delete(this.decoded.keys().next().value!)
    return hit
  }
}

// The game's bank: clips shipped with the build, plus the dev server's renderer under `npm run live`.
export const voices = new VoiceBank({ base: import.meta.env.BASE_URL + 'voices/', live: !!import.meta.env.VITE_LIVE })
