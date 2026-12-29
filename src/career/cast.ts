// Customers for work orders and radio voice profiles.
import type { Neural } from '../voice/library'

export const customers = {
  mail: { name: 'U.S. Mail' },
  store: { name: 'Tanana Valley Trading' },
  mine: { name: 'Caribou Bench Placer' },
  guide: { name: 'Guide service' },
  lodge: { name: 'Kettle River Lodge' },
  health: { name: 'Public Health Nursing' },
  troopers: { name: 'Alaska State Troopers' },
  private: { name: 'Private party' },
} as const
export type CustomerId = keyof typeof customers

// A voice for each radio service. `neural` is the Kokoro voice their lines are rendered with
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
  fss: { id: 'fss', name: 'Flight Service', voice: { sex: 'm', pitch: 1.0, rate: 1.12, accent: 'us', neural: { blend: 'am_michael:0.6,am_eric:0.4', speed: 1.12, pitch: 1.0 } } },
  pilotA: { id: 'pilotA', name: 'Beaver pilot', voice: { sex: 'm', pitch: 0.86, rate: 1.1, accent: 'us', neural: { blend: 'am_fenrir', speed: 1.06, pitch: 0.93 } } },
  pilotB: { id: 'pilotB', name: 'Cessna pilot', voice: { sex: 'f', pitch: 1.0, rate: 1.14, accent: 'gb', neural: { blend: 'bf_emma:0.7,bf_isabella:0.3', speed: 1.1, pitch: 1.0 } } },
  pilotC: { id: 'pilotC', name: 'Bush pilot', voice: { sex: 'm', pitch: 1.1, rate: 1.04, accent: 'us', neural: { blend: 'am_puck', speed: 1.06, pitch: 1.05 } } },
} as const satisfies Record<string, Speaker>
export type SpeakerId = keyof typeof cast

// Callsigns are written out so speech synthesis says them the way pilots do.
export const callsign = 'Seven Two Alpha Kilo'
