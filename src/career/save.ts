// Versioned saves in localStorage. Each version bump adds a migration from the one before, so an
// old save always loads. A save this game cannot read stays where it is, and the career goes on in
// the next slot, so neither a full disk nor an older build can lose it.
//
// Every write puts a new stamp on the save. A career may replace only the save it came from: once
// another tab has written, the stamps differ and the older copy is refused.
import { deliveredCount, freshState, scenario, type CareerState } from './model'
import { startMinutes } from './clock'
import { freshStory } from './plot'
import { normalize } from '../sim/damage'
import { capacity } from '../systems/electrics'
import { readWear } from '../systems/maintenance'
import { readFuel } from './machine'
import { readFloor } from '../build/power'
import { validParcel } from '../build/outfit'
import { readKills } from '../wildlife/kills'
import { fingerprint, onMap } from '../build/extent'
import { readBuilds, readStrips } from '../build/state'

export const saveKey = 'gg-career'
export const currentVersion = 3
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { key?(i: number): string | null; length?: number }

// Version 0 is the game before the career: it kept only best times per route under gg-time-*.
// Those carry into the new logbook as remarks so a returning player keeps their records.
export interface Legacy {
  version: 0
  times: Record<string, number>
}
type AnySave = Legacy | CareerState

const migrations: Record<number, (old: any, seed: number) => any> = {
  0: (old: Legacy, seed: number): CareerState => {
    const s = freshState(seed)
    for (const [route, seconds] of Object.entries(old.times)) {
      if (!Number.isFinite(seconds)) continue
      const [from, practice] = route.split('-')
      s.log.push({
        out: startMinutes - 1440,
        from: from === '0' ? 'Spruce Creek' : 'Otter Bar',
        to: from === '0' ? 'Otter Bar' : 'Spruce Creek',
        air: Math.round((seconds / 60) * 10) / 10,
        landings: 1,
        remarks: `Best time before the career${practice === 'true' ? ' (practice)' : ''}: ${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`,
      })
    }
    return s
  },
  // Version 2 adds the story. A career already under way starts it from where the pilot is now,
  // so the opening week plays from today instead of being skipped or crammed into the past.
  1: (old: Omit<CareerState, 'version' | 'story' | 'builds' | 'customStrips'> & { version: 1 }) => ({
    ...old,
    version: 2,
    story: freshStory(Number.isFinite(old.minutes) ? old.minutes : startMinutes),
  }),
  // Version 3 adds what the pilot builds in the field and the strips they stake. Nothing was built
  // before it, so an older career starts with an empty field.
  2: (old: Omit<CareerState, 'version' | 'builds' | 'customStrips'> & { version: 2 }): CareerState => ({
    ...old,
    version: 3,
    builds: [],
    customStrips: [],
  }),
}

export function migrate(save: AnySave, seed: number): CareerState {
  let s: any = save
  if (typeof s.version !== 'number' || s.version > currentVersion) throw new Error('Unknown save version ' + s.version)
  while (s.version < currentVersion) s = migrations[s.version](s, seed)
  return validate(s)
}

function validate(s: CareerState): CareerState {
  const fresh = freshState(s.seed ?? 1)
  const ok =
    Number.isFinite(s.minutes) && Array.isArray(s.ledger) && Array.isArray(s.active) && typeof s.cargo === 'object' && s.cargo
  if (!ok) throw new Error('Save is missing required fields')
  // Regional weather derives from the saved seed and clock. Only a live
  // story override needs storage. Reconstruct active story cues from legacy saves.
  const cue = s.frontCue
  if (cue && (!['storm', 'freeze'].includes(cue.cue) || !Number.isFinite(cue.start) ||
    !Number.isFinite(cue.until) || cue.start > s.minutes || cue.until <= s.minutes)) delete s.frontCue
  if (!s.frontCue) {
    for (const a of s.active) {
      if (!a.job?.scenario || a.job.deadline <= s.minutes) continue
      const beats = scenario(a.job.scenario)?.beats ?? []
      for (let i = 0; i < beats.length; i++) {
        const b = beats[i]
        const effect = b.effects?.find((e): e is 'storm' | 'freeze' => e === 'storm' || e === 'freeze')
        if (!effect || !a.fired?.includes(b.on + '#' + i)) continue
        const start = b.on.startsWith('remaining:')
          ? Math.min(s.minutes, a.job.deadline - Number(b.on.slice(10)))
          : b.on === 'call'
            ? a.accepted
            : (a.tookOff ?? a.accepted)
        const until = Math.max(start + 30, a.job.deadline)
        if (start <= s.minutes && until > s.minutes) s.frontCue = { cue: effect, start, until }
      }
    }
  }
  for (const a of s.active) {
    if (a.extension && a.extended === undefined) a.extended = 120
    if (a.flewFreight === undefined && a.job && deliveredCount(s.cargo, a.job) > 0) a.flewFreight = true
  }
  if (!Number.isSafeInteger(s.outfitSerial) || (s.outfitSerial ?? 0) < 0 || (s.outfitSerial ?? 0) > 1e9)
    delete s.outfitSerial
  for (const [id, c] of Object.entries(s.cargo)) {
    if (id.startsWith('shop-') && !validParcel(id, c)) delete s.cargo[id]
  }
  // Before tie-downs, freight rode fixed at its station. Preserve that on reload.
  for (const cargo of Object.values(s.cargo)) {
    if (cargo.at === 'aboard') cargo.secured ??= true
  }
  if (!Array.isArray(s.discoveries) || !s.discoveries.every(id => typeof id === 'string')) delete s.discoveries
  if (s.kills) s.kills = readKills(s.kills)
  // Each build's assembly is re-validated part by part; a malformed build or strip is dropped, not the save.
  s.builds = readBuilds(s.builds)
  if (s.shopFloor) s.shopFloor = readFloor(s.shopFloor)
  // A strip off this map waits for a survey that reaches it.
  const staked = readStrips(s.customStrips)
  s.customStrips = staked.filter((c) => onMap(c.x, c.z))
  const waiting = [...staked.filter((c) => !onMap(c.x, c.z)), ...readStrips(s.strandedStrips)]
  if (waiting.length) s.strandedStrips = waiting
  else delete s.strandedStrips
  // Fields added within a version default from a fresh career. Saves from before systems wear was
  // kept hold a machine fresh from its annual.
  const wear = readWear(s.plane?.wear)
  const rawLine = s.plane?.lineWater
  const lineWater = typeof rawLine === 'number' && Number.isFinite(rawLine) && rawLine > 0 ? Math.min(100, rawLine) : 0
  const rawCharge = s.plane?.charge
  const charge =
    typeof rawCharge === 'number' && Number.isFinite(rawCharge) ? Math.min(capacity(wear), Math.max(0, rawCharge)) : undefined
  const fuel = readFuel(s.plane?.fuel, Array.isArray(s.upgrades) && s.upgrades.includes('longRange'))
  const plane = { ...fresh.plane, ...s.plane, damage: normalize(s.plane?.damage), wear }
  if (lineWater > 0) plane.lineWater = lineWater
  else delete plane.lineWater
  if (charge !== undefined) plane.charge = charge
  else delete plane.charge
  if (fuel !== undefined) plane.fuel = fuel
  else delete plane.fuel
  return {
    ...fresh,
    ...s,
    plane,
    story: { ...fresh.story, ...s.story, flags: { ...s.story?.flags } },
  }
}

function legacy(store: Store): Legacy | undefined {
  if (!store.key || store.length === undefined) return
  const times: Record<string, number> = {}
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i)
    if (!k?.startsWith('gg-time-')) continue
    times[k.slice(8)] = Number(store.getItem(k))
  }
  return Object.keys(times).length ? { version: 0, times } : undefined
}

/** The stamp on a stored save. One from before stamps is named by its contents. */
function stampOf(raw: string) {
  return /^\{"stamp":"([^"]+)"/.exec(raw)?.[1] ?? fingerprint(raw)
}

export interface Loaded {
  state: CareerState
  note: string
  slot: string // where this career is kept
  unread?: string // why the save in an earlier slot was passed over
}

export function load(store: Store | undefined, seed: number): Loaded {
  const fresh = (note: string, slot = saveKey, unread?: string): Loaded => ({ state: freshState(seed), note, slot, unread })
  if (!store) return fresh('no storage')
  let unread: string | undefined
  try {
    for (let n = 1; ; n++) {
      const slot = n === 1 ? saveKey : `${saveKey}-${n}`
      const raw = store.getItem(slot)
      if (raw) {
        try {
          const state = migrate(JSON.parse(raw), seed)
          state.stamp = stampOf(raw)
          return { state, note: 'loaded', slot, unread }
        } catch (e) {
          unread = (e as Error).message
          continue
        }
      }
      if (unread) return fresh('unreadable save kept: ' + unread, slot, unread)
      const old = legacy(store)
      return old ? { state: migrate(old, seed), note: 'imported best times', slot } : fresh('new career', slot)
    }
  } catch {
    return fresh('no storage') // the browser refuses to read it
  }
}

/** Whether the stored save has moved on from the one this career came from. */
export function superseded(store: Store | undefined, state: CareerState, slot = saveKey) {
  const raw = store?.getItem(slot)
  return !!raw && stampOf(raw) !== state.stamp
}

/** Writes the career. False if another tab's career is newer (see superseded) or it did not fit. */
export function save(store: Store | undefined, state: CareerState, slot = saveKey) {
  if (!store) return false
  try {
    if (superseded(store, state, slot)) return false
    const { stamp: _, ...rest } = state
    const stamp = `${state.minutes.toFixed(1)}-${Math.random().toString(36).slice(2, 10)}`
    store.setItem(slot, JSON.stringify({ stamp, ...rest }))
    state.stamp = stamp
    return true
  } catch {
    return false
  }
}
