// Pre-rendered character speech (tools/voices). The manifest lists every clip per speaker; a line
// plays as one whole clip when it was rendered as written, or is joined from shorter clips (place
// names, numbers, the fixed parts of a template) when it has parts that change. Lines that can't
// be covered either way fall back to the browser's speech synthesis.

export interface Clip {
  file: string // relative to the manifest
  text: string
  seconds: number
}
export interface Manifest {
  version: 1
  clips: Record<string, Clip[]> // by speaker
}

const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
// How the voices read a numeral: 140 is "one hundred forty", 2400 "two thousand four hundred".
export function spell(n: number): string {
  if (n < 20) return ones[n]
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '')
  if (n < 1000) return ones[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + spell(n % 100) : '')
  if (n < 1e6) return spell(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + spell(n % 1000) : '')
  return String(n)
}

// The words of a line, for matching: lower case, numerals spelled, punctuation and hyphens gone.
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\d+/g, (d) => ' ' + spell(Number(d)) + ' ')
    .split(/[^a-z0-9']+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
}

export function hash(text: string): string {
  let a = 2166136261,
    b = 5381
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 16777619)
    b = (Math.imul(b, 33) + c) | 0
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}
// One clip per speaker and wording; the file name in the manifest is this key.
export const key = (speaker: string, text: string) => speaker + '/' + hash(words(text).join(' '))

interface Entry {
  clip: Clip
  words: string[]
}

export class Library {
  private exact = new Map<string, Clip>()
  private byFirst = new Map<string, Map<string, Entry[]>>()

  constructor(readonly manifest: Manifest) {
    for (const [speaker, clips] of Object.entries(manifest.clips)) {
      const index = new Map<string, Entry[]>()
      for (const clip of clips) {
        const w = words(clip.text)
        if (!w.length) continue
        this.exact.set(speaker + '/' + w.join(' '), clip)
        index.get(w[0])?.push({ clip, words: w }) ?? index.set(w[0], [{ clip, words: w }])
      }
      this.byFirst.set(speaker, index)
    }
  }

  // The clips that say this line, fewest first: one whole clip if there is one, else the
  // shortest chain of clips whose words run exactly through the line. Undefined if none does.
  plan(speaker: string, text: string): Clip[] | undefined {
    const w = words(text)
    if (!w.length) return undefined
    const whole = this.exact.get(speaker + '/' + w.join(' '))
    if (whole) return [whole]
    const index = this.byFirst.get(speaker)
    if (!index) return undefined
    // best[i]: fewest clips that say words i..end, and the clip that starts that chain.
    const best: { n: number; clip?: Entry }[] = Array.from({ length: w.length + 1 }, () => ({ n: Infinity }))
    best[w.length].n = 0
    for (let i = w.length - 1; i >= 0; i--)
      for (const e of index.get(w[i]) ?? []) {
        const end = i + e.words.length
        if (end > w.length || best[end].n + 1 >= best[i].n) continue
        if (e.words.every((x, j) => w[i + j] === x)) best[i] = { n: best[end].n + 1, clip: e }
      }
    if (!best[0].clip) return undefined
    const out: Clip[] = []
    for (let i = 0; i < w.length; ) {
      const e = best[i].clip!
      out.push(e.clip)
      i += e.words.length
    }
    return out
  }
}

// A Kokoro voice (tools/voices/kokoro.py): stock voices blended by weight, a pace, and a pitch
// that resamples the result, moving formants with it.
export interface Neural {
  blend: string // 'am_fenrir:0.6,am_onyx:0.4'
  speed: number
  pitch: number
}
// The developer's crew radio under `npm run live`: a voice no character in the story has.
export const crewVoice: Neural = { blend: 'bm_george:0.7,bm_fable:0.3', speed: 1.06, pitch: 1 }
