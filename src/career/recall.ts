// What people bring up later. Every rescue is remembered by the people it touched. When one of them
// has the microphone, or meets the pilot in person, the memory that comes to mind is the one that is
// theirs, near where they stand, recent and serious.
import { shortCall, type SpeakerId } from './cast'
import type { Memory } from './model'
import { scenario } from './scenarios'
import { chapter } from './story'

interface Telling {
  who: SpeakerId
  radio?: string
  person?: string
}
export const told: Record<string, Telling[]> = {
  'pass-antibiotics': [
    { who: 'agnes', radio: 'Spruce Creek, Agnes at the clinic. Just so you know, the Evan boy is home and running around. Tell your pilot we said thank you.', person: "The Evan boy asks about your airplane every day. He doesn't remember being sick. I do." },
  ],
  antibiotics: [
    { who: 'agnes', radio: 'Spruce Creek, Agnes. Danny is back in school. Tell your pilot he drew them a picture of the airplane.', person: 'Danny is back in school. He drew you a picture. The airplane has eyebrows.' },
  ],
  'fish-camp-medevac': [
    { who: 'joe', radio: "Spruce Creek, Joe Nicolai. Ada's hand is healing up good. There's a box of smoked fish coming down for that pilot.", person: 'Ada can close her hand all the way now. She says sit down and eat something.' },
  ],
  'overdue-hunters': [
    { who: 'dahl', radio: 'Spruce Creek, Trooper Dahl. Dale Whitcomb is off his crutches. He asked me to pass that along to your pilot.' },
    { who: 'ray', person: "Dale's walking again. He still tells it like he found you." },
  ],
  'elt-downed-cub': [
    { who: 'dahl', radio: "Spruce Creek, Trooper Dahl. Mike Sorensen's paperwork is done. He'd have spent that night out there without your pilot." },
  ],
  'royce-hunters': [
    { who: 'dahl', radio: 'Spruce Creek, Trooper Dahl. The Fenske brothers are home in Fairbanks. Both of them. Good work.' },
    { who: 'royce', person: "I lost those two and you found them. I'm not going to say it twice." },
  ],
  'royce-down': [{ who: 'royce', person: "Leg aches when it's going to snow. I think about that pass a good deal. Watch yourself up there." }],
  'last-light-labor': [{ who: 'ruth', person: "She's gaining every week. We'll tell her who flew the night she was born." }],
}
const anyone = `${shortCall}, base. People are still talking about what you did. Nice to hear for once.`

const settled = 600 // minutes before anyone talks about it
// How much hung on it, 0 to 1, from the kind of call it was.
function gravity(id: string) {
  const s = scenario(id) ?? chapter(id)
  return s?.kind === 'medical' ? 1 : s?.kind === 'search' ? 0.8 : s?.customer === 'health' ? 0.6 : 0.3
}

export interface Recollection {
  memory: Memory
  speaker: SpeakerId
  text: string
  score: number
  key: string // what `heard` keeps, so nobody tells the same story twice
}
// Everything someone could bring up now, best first. `place` is where it would be said; `speakers` is
// who is there to say it (anyone with a radio when omitted).
export function recall(
  memory: readonly Memory[],
  at: { minutes: number; how: 'radio' | 'person'; place?: string; speakers?: readonly SpeakerId[]; heard?: ReadonlySet<string> },
): Recollection[] {
  const out: Recollection[] = []
  for (const m of memory) {
    const age = at.minutes - m.at
    if (!m.saved || m.kind || age <= settled) continue
    const theirs = (told[m.scenario] ?? []).filter((t) => t[at.how])
    const tellings = theirs.length || at.how === 'person' ? theirs : [{ who: 'marge' as const, radio: anyone }]
    for (const t of tellings) {
      const key = 'memory-' + m.at + (at.how === 'person' ? ':' + t.who : '')
      if (at.heard?.has(key) || (at.speakers && !at.speakers.includes(t.who))) continue
      const recent = 0.5 ** ((age - settled) / (3 * 1440))
      const score = (t.who === 'marge' ? 0.3 : 0.8) + (at.place && at.place === m.place ? 0.6 : 0) + recent + gravity(m.scenario)
      out.push({ memory: m, speaker: t.who, text: t[at.how]!, score, key })
    }
  }
  return out.sort((a, b) => b.score - a.score || b.memory.at - a.memory.at)
}
