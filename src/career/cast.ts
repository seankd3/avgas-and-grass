// Customers who pay for work and the people heard on the radio.
import type { Neural } from '../voice/library'

export const customers = {
  mail: { name: 'U.S. Mail', contact: 'the postmaster' },
  store: { name: 'Tanana Valley Trading', contact: 'Walt at the store' },
  mine: { name: 'Caribou Bench Placer', contact: 'Lloyd at the camp' },
  guide: { name: 'Haskins Guide Service', contact: 'Ray Haskins' },
  lodge: { name: 'Kettle River Lodge', contact: 'Bev at the lodge' },
  health: { name: 'Public Health Nursing', contact: 'the health aide' },
  troopers: { name: 'Alaska State Troopers', contact: 'Sergeant Dahl' },
  private: { name: 'Private party', contact: 'the customer' },
} as const
export type CustomerId = keyof typeof customers
export const customerIds = Object.keys(customers) as CustomerId[]

// A voice for each character. `neural` is the Kokoro voice their lines are rendered with
// (tools/voices, docs/VOICES.md): a blend of stock voices, a pace, and a pitch that also moves the
// formants, so a lower value sounds like a bigger, older person. The rest picks the closest
// speechSynthesis voice for the few lines that fall back to the browser.
export interface Voice {
  sex: 'f' | 'm'
  pitch: number
  rate: number
  accent?: 'us' | 'gb' | 'any'
  neural: Neural
}
export interface Speaker {
  id: string
  name: string
  voice: Voice
}
export const cast = {
  marge: { id: 'marge', name: 'Marge, Spruce Creek base', voice: { sex: 'f', pitch: 0.92, rate: 1.02, accent: 'us', neural: { blend: 'af_heart:0.55,af_sarah:0.45', speed: 1.0, pitch: 0.96 } } },
  hank: { id: 'hank', name: 'Hank, mechanic', voice: { sex: 'm', pitch: 0.78, rate: 0.94, accent: 'us', neural: { blend: 'am_fenrir:0.6,am_michael:0.4', speed: 0.9, pitch: 0.9 } } },
  agnes: { id: 'agnes', name: 'Agnes, village health aide', voice: { sex: 'f', pitch: 1.08, rate: 0.98, accent: 'us', neural: { blend: 'af_kore:0.6,af_aoede:0.4', speed: 0.97, pitch: 1.0 } } },
  dahl: { id: 'dahl', name: 'Sgt. Dahl, State Troopers', voice: { sex: 'm', pitch: 0.9, rate: 1.06, accent: 'us', neural: { blend: 'am_michael:0.7,am_onyx:0.3', speed: 1.04, pitch: 0.97 } } },
  ray: { id: 'ray', name: 'Ray Haskins, guide', voice: { sex: 'm', pitch: 0.84, rate: 1.0, accent: 'us', neural: { blend: 'am_puck:0.5,am_fenrir:0.5', speed: 1.0, pitch: 0.95 } } },
  joe: { id: 'joe', name: 'Joe Nicolai, fish camp', voice: { sex: 'm', pitch: 0.96, rate: 0.92, accent: 'us', neural: { blend: 'am_echo:0.5,am_puck:0.5', speed: 0.9, pitch: 0.97 } } },
  rescued: { id: 'rescued', name: 'Survivor', voice: { sex: 'm', pitch: 1.0, rate: 0.9, accent: 'any', neural: { blend: 'am_liam:0.6,am_puck:0.4', speed: 1.1, pitch: 1.02 } } },
  bev: { id: 'bev', name: 'Bev, Kettle River Lodge', voice: { sex: 'f', pitch: 1.14, rate: 1.08, accent: 'us', neural: { blend: 'af_nova:0.5,af_bella:0.5', speed: 1.06, pitch: 1.02 } } },
  fss: { id: 'fss', name: 'Flight Service', voice: { sex: 'm', pitch: 1.0, rate: 1.12, accent: 'us', neural: { blend: 'am_michael:0.6,am_eric:0.4', speed: 1.12, pitch: 1.0 } } },
  pilotA: { id: 'pilotA', name: 'Beaver pilot', voice: { sex: 'm', pitch: 0.86, rate: 1.1, accent: 'us', neural: { blend: 'am_fenrir', speed: 1.06, pitch: 0.93 } } },
  pilotB: { id: 'pilotB', name: 'Cessna pilot', voice: { sex: 'f', pitch: 1.0, rate: 1.14, accent: 'gb', neural: { blend: 'bf_emma:0.7,bf_isabella:0.3', speed: 1.1, pitch: 1.0 } } },
  pilotC: { id: 'pilotC', name: 'Bush pilot', voice: { sex: 'm', pitch: 1.1, rate: 1.04, accent: 'us', neural: { blend: 'am_puck', speed: 1.06, pitch: 1.05 } } },
  // The story's people (docs/STORY.md). Each sounds different enough to know without a name.
  royce: { id: 'royce', name: 'Royce Tulley, Tulley Air', voice: { sex: 'm', pitch: 0.72, rate: 1.14, accent: 'us', neural: { blend: 'am_onyx:0.5,am_fenrir:0.5', speed: 1.1, pitch: 0.92 } } },
  lloyd: { id: 'lloyd', name: 'Lloyd Brandt, Caribou Bench', voice: { sex: 'm', pitch: 0.66, rate: 0.9, accent: 'us', neural: { blend: 'am_onyx:0.6,am_santa:0.4', speed: 0.9, pitch: 0.88 } } },
  ruth: { id: 'ruth', name: 'Ruth Haldane, Last Light', voice: { sex: 'f', pitch: 0.98, rate: 1.0, accent: 'us', neural: { blend: 'af_bella:0.7,af_heart:0.3', speed: 1.0, pitch: 1.0 } } },
  sadie: { id: 'sadie', name: 'Sadie Haldane, age nine', voice: { sex: 'f', pitch: 1.6, rate: 1.12, accent: 'us', neural: { blend: 'af_sky:0.7,af_bella:0.3', speed: 1.06, pitch: 1.15 } } },
  elsie: { id: 'elsie', name: 'Elsie Esai, Tamarack elder', voice: { sex: 'f', pitch: 0.86, rate: 0.82, accent: 'us', neural: { blend: 'af_sarah:0.5,af_kore:0.5', speed: 0.84, pitch: 0.9 } } },
  elmer: { id: 'elmer', name: 'Elmer Pike, trapper', voice: { sex: 'm', pitch: 0.6, rate: 0.86, accent: 'any', neural: { blend: 'am_santa:0.6,am_fenrir:0.4', speed: 0.86, pitch: 0.88 } } },
  vern: { id: 'vern', name: 'Vern Iverson, neighbor', voice: { sex: 'm', pitch: 0.8, rate: 0.96, accent: 'us', neural: { blend: 'am_eric:0.5,am_michael:0.5', speed: 0.96, pitch: 0.93 } } },
} as const satisfies Record<string, Speaker>
export type SpeakerId = keyof typeof cast

// Callsigns are written out so speech synthesis says them the way pilots do.
export const callsign = 'Seven Two Alpha Kilo'
export const shortCall = 'Two Alpha Kilo'
