// Customers who pay for work and the people heard on the radio.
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

// A voice for each character. speechSynthesis voices differ by machine, so a character asks for a
// kind of voice and gets the closest the browser has, with its own pitch and pace on top.
export interface Voice {
  sex: 'f' | 'm'
  pitch: number
  rate: number
  accent?: 'us' | 'gb' | 'any'
}
export interface Speaker {
  id: string
  name: string
  voice: Voice
}
export const cast = {
  marge: { id: 'marge', name: 'Marge, Spruce Creek base', voice: { sex: 'f', pitch: 0.92, rate: 1.02, accent: 'us' } },
  hank: { id: 'hank', name: 'Hank, mechanic', voice: { sex: 'm', pitch: 0.78, rate: 0.94, accent: 'us' } },
  agnes: { id: 'agnes', name: 'Agnes, village health aide', voice: { sex: 'f', pitch: 1.08, rate: 0.98, accent: 'us' } },
  dahl: { id: 'dahl', name: 'Sgt. Dahl, State Troopers', voice: { sex: 'm', pitch: 0.9, rate: 1.06, accent: 'us' } },
  ray: { id: 'ray', name: 'Ray Haskins, guide', voice: { sex: 'm', pitch: 0.84, rate: 1.0, accent: 'us' } },
  joe: { id: 'joe', name: 'Joe Nicolai, fish camp', voice: { sex: 'm', pitch: 0.96, rate: 0.92, accent: 'us' } },
  rescued: { id: 'rescued', name: 'Survivor', voice: { sex: 'm', pitch: 1.0, rate: 0.9, accent: 'any' } },
  bev: { id: 'bev', name: 'Bev, Kettle River Lodge', voice: { sex: 'f', pitch: 1.14, rate: 1.08, accent: 'us' } },
  fss: { id: 'fss', name: 'Flight Service', voice: { sex: 'm', pitch: 1.0, rate: 1.12, accent: 'us' } },
  pilotA: { id: 'pilotA', name: 'Beaver pilot', voice: { sex: 'm', pitch: 0.86, rate: 1.1, accent: 'us' } },
  pilotB: { id: 'pilotB', name: 'Cessna pilot', voice: { sex: 'f', pitch: 1.0, rate: 1.14, accent: 'gb' } },
  pilotC: { id: 'pilotC', name: 'Cub pilot', voice: { sex: 'm', pitch: 1.1, rate: 1.04, accent: 'us' } },
} as const satisfies Record<string, Speaker>
export type SpeakerId = keyof typeof cast

// Callsigns are written out so speech synthesis says them the way pilots do.
export const callsign = 'Seven Two Alpha Kilo'
export const shortCall = 'Two Alpha Kilo'
