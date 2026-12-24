import { noise } from '../land'
import type { Feature, Kind, Point } from './features'
import { words, type About, type Word } from './words'

export interface Name extends Omit<Feature, 'of'> {
  of?: Name
  /** As printed: "North Fork Loon Creek". */
  name: string
  /** As spoken: "the north fork of Loon Creek". */
  said: string
  /** The part that relatives share. */
  word: string
  about: About | 'place'
  /**
   * The name the people of the place gave it, once someone has asked them.
   * Nothing in the game may invent one.
   */
  consulted?: { name: string; language: string; source: string }
}
/** A field people already know by name. The ground beside it takes its name. */
export type Settled = Point & { name: string; type: string; staked?: boolean }

const endings: [Kind, RegExp][] = [
  ['river', / (Creek|River)$/], ['lake', / Lake$/], ['pass', / Pass$/], ['glacier', / Glacier$/], ['bay', / (Bay|Cove|Inlet)$/], ['island', / Island$/],
]
// What a field is likely to have been called after, if its name does not say.
const beside: Partial<Record<string, Kind>> = { glacier: 'glacier', beach: 'bay', village: 'river', outpost: 'river', sandbar: 'river', mine: 'peak' }
const stem = (name: string) => name.replace(/^Cape /, '').replace(/ (Creek|River|Lake|Pass|Glacier|Bay|Cove|Inlet|Island|Bar|Bench|Landing)$/, '')

/** Metres to the feature, 0 anywhere on it. */
export function away(f: Pick<Feature, 'kind' | 'shape' | 'line' | 'size'>, x: number, z: number) {
  let best = Infinity
  for (let i = 0; i < f.shape.length; i++) {
    const a = f.shape[i], b = f.line ? f.shape[i + 1] ?? a : a
    const dx = b.x - a.x, dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(a.x + t * dx - x, a.z + t * dz - z))
  }
  // Areas are kept as a scatter of points, each standing for the ground around it.
  const grain = f.kind === 'lake' || f.kind === 'bay' || f.kind === 'island' ? Math.sqrt(f.size * 1e6 / f.shape.length) * 0.7 : 0
  return Math.max(0, best - grain)
}

function ending(f: Feature) {
  const { traits: t } = f
  switch (f.kind) {
    case 'river': return f.size > 350 ? 'River' : 'Creek'
    case 'lake': return 'Lake'
    case 'glacier': return 'Glacier'
    case 'pass': return 'Pass'
    case 'bay': return f.size < 4 ? 'Cove' : t.long > 0.72 ? 'Inlet' : 'Bay'
    case 'island': return 'Island'
    case 'range': return t.high > 0.3 ? 'Mountains' : 'Hills'
    case 'peak': return t.sharp > 0.75 ? 'Peak' : t.high < 0.25 ? 'Hill' : 'Mountain'
  }
}

// A name changes slowly over the ground, so when a lake moves a little it is
// still the same people, with the same things on their minds, who named it.
const seeds = new Map<string, number>()
function whim(text: string, p: Point) {
  let seed = seeds.get(text)
  if (seed === undefined) {
    seed = 7
    for (let i = 0; i < text.length; i++) seed = (Math.imul(seed, 31) + text.charCodeAt(i)) | 0
    seeds.set(text, seed = (seed >>> 0) % 90001)
  }
  return noise(p.x / 9000 + seed, p.z / 9000 - 3 * seed)
}
function apt(w: Word, f: Feature) {
  if (w.kinds && !w.kinds.includes(f.kind)) return -Infinity
  let score = 0.9 * whim(w.text, f)
  for (const k in w.likes) score += w.likes[k as keyof typeof w.likes]! * (f.traits[k as keyof typeof f.traits] - 0.35)
  return score
}

/** Give every feature a name. The same land always gets the same names. */
export function nameLand(found: readonly Feature[], settled: readonly Settled[] = []): Name[] {
  const features = [...found]
  const given = new Map<Feature, { word: string; about: Name['about']; ending?: string }>()
  const taken = new Set<string>()

  // People came first and the map maker asked them. A field that says what it is goes ahead.
  const fields = settled.filter(s => !s.staked).map(s => {
    const says = endings.find(([, end]) => end.test(s.name))
    return { ...s, word: stem(s.name), kind: says?.[0] ?? beside[s.type], says: !!says }
  }).sort((a, b) => +b.says - +a.says)
  for (const s of fields) {
    taken.add(s.word)
    if (!s.kind) continue
    let best: Feature | undefined, near = s.kind === 'pass' ? 1500 : 4000
    for (const f of features) {
      if (f.kind !== s.kind || f.fork || given.has(f)) continue
      const d = away(f, s.x, s.z)
      if (d < near) [best, near] = [f, d]
    }
    if (!best && s.says && s.kind === 'pass') {
      // Low enough for a strip, and too gentle for the search to have found it.
      const { x, z } = s
      best = { kind: 'pass', x, z, size: 0, rank: 0.5, shape: [{ x, z }], line: false, traits: { wood: 0, ice: 0, coast: 0, high: 0, big: 0, long: 0, round: 0, crooked: 0, fast: 0, sharp: 0, bare: 0 } }
      features.push(best)
    }
    if (best) given.set(best, { word: s.word, about: 'place', ending: s.says ? s.name.slice(s.word.length + 1) : undefined })
  }

  // Relatives share a name: the lake a creek runs from, the pass at its head, the bay at its mouth.
  const kin = new Map<Feature, Feature>(), branches = new Map<string, Feature>()
  const once = new Set<string>()
  // What people already named has the first say, and the forks must be known before anything hangs on them.
  const byRank = [...features].sort((a, b) => +(b.kind === 'river') - +(a.kind === 'river') || +given.has(b) - +given.has(a) || b.rank - a.rank || a.x - b.x || a.z - b.z)
  const ids = new Map(features.map((f, i) => [f, i]))
  const mouths = features.filter(f => f.kind === 'river')
  for (const f of byRank) {
    let of = f.of
    if (f.kind === 'river' && f.fork && of) {
      const key = ids.get(of) + f.fork
      if (!branches.has(key)) {
        branches.set(key, f)
        kin.set(f, of)
      }
      continue
    }
    if (f.kind === 'bay') of = mouths.filter(r => away(f, r.shape[0].x, r.shape[0].z) < 900).sort((a, b) => b.size - a.size)[0]
    if (given.has(f) && f.kind === 'lake') of ??= mouths.find(r => away(r, f.x, f.z) < 1500)
    if (!of || of.kind !== 'river' || !['lake', 'glacier', 'pass', 'bay'].includes(f.kind)) continue
    // A branch passes on the name of the whole river, which may already have such a relative.
    while (of.fork && of.of && branches.get(ids.get(of.of) + of.fork) === of) of = of.of
    const key = ids.get(of) + f.kind
    if (once.has(key) || (given.has(f) && given.has(of)) || (!given.has(f) && whim('kin', f) < 0.3)) continue
    once.add(key)
    if (given.has(f)) given.set(of, { word: given.get(f)!.word, about: 'place' })
    else kin.set(f, of)
  }

  // Everything else goes to the word that suits it best, the best fits first.
  const free = features.filter(f => !given.has(f) && !kin.has(f))
  // When the good words run out people say which one they mean.
  for (const which of ['', 'Little ', 'Upper ', 'Lower ', 'Far ', 'Second ']) {
    const bids: { f: Feature; word: string; about: About; score: number }[] = []
    for (const f of free) if (!given.has(f)) for (const w of words) {
      const score = apt(w, f)
      if (score > -Infinity) bids.push({ f, word: which + w.text, about: w.about, score })
    }
    bids.sort((a, b) => b.score - a.score || (a.word < b.word ? -1 : a.word > b.word ? 1 : a.f.x - b.f.x || a.f.z - b.f.z))
    for (const { f, word, about } of bids) {
      if (given.has(f) || taken.has(word)) continue
      taken.add(word)
      given.set(f, { word, about })
    }
  }

  const names = new Map<Feature, Name>()
  const finish = (f: Feature): Name => {
    const done = names.get(f)
    if (done) return done
    const parent = kin.get(f), { of: _, ...rest } = f
    let out: Name
    if (parent && f.kind === 'river') {
      const of = finish(parent)
      out = { ...rest, name: `${f.fork} Fork ${of.name}`, said: `the ${f.fork!.toLowerCase()} fork of ${of.name}`, word: of.word, about: of.about }
    } else {
      const own = parent ? { word: finish(parent).word, about: finish(parent).about } : given.get(f)!
      const name = `${own.word} ${'ending' in own && own.ending || ending(f)}`
      out = { ...rest, name, said: f.kind === 'range' ? 'the ' + name : name, word: own.word, about: own.about }
    }
    names.set(f, out)
    return out
  }
  const all = features.map(finish)
  for (const [f, n] of names) if (f.of) n.of = names.get(f.of)
  return all.sort((a, b) => b.rank - a.rank || a.x - b.x || a.z - b.z)
}
