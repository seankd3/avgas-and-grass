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
  pilotC: { id: 'pilotC', name: 'Bush pilot', voice: { sex: 'm', pitch: 1.1, rate: 1.04, accent: 'us' } },
  // The story's people (docs/STORY.md). Each sounds different enough to know without a name.
  royce: { id: 'royce', name: 'Royce Tulley, Tulley Air', voice: { sex: 'm', pitch: 0.72, rate: 1.14, accent: 'us' } },
  lloyd: { id: 'lloyd', name: 'Lloyd Brandt, Caribou Bench', voice: { sex: 'm', pitch: 0.66, rate: 0.9, accent: 'us' } },
  ruth: { id: 'ruth', name: 'Ruth Haldane, Last Light', voice: { sex: 'f', pitch: 0.98, rate: 1.0, accent: 'us' } },
  sadie: { id: 'sadie', name: 'Sadie Haldane, age nine', voice: { sex: 'f', pitch: 1.6, rate: 1.12, accent: 'us' } },
  elsie: { id: 'elsie', name: 'Elsie Esai, Tamarack elder', voice: { sex: 'f', pitch: 0.86, rate: 0.82, accent: 'us' } },
  elmer: { id: 'elmer', name: 'Elmer Pike, trapper', voice: { sex: 'm', pitch: 0.6, rate: 0.86, accent: 'any' } },
  vern: { id: 'vern', name: 'Vern Iverson, neighbor', voice: { sex: 'm', pitch: 0.8, rate: 0.96, accent: 'us' } },
} as const satisfies Record<string, Speaker>
export type SpeakerId = keyof typeof cast

// Callsigns are written out so speech synthesis says them the way pilots do.
export const callsign = 'Seven Two Alpha Kilo'
export const shortCall = 'Two Alpha Kilo'
