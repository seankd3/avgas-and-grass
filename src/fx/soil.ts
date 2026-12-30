import * as T from 'three'
import { altitude, smooth } from '../land'
import { sampleSurface } from '../surface'
import { contact } from '../wilderness/water'
import { baseline, type Season } from '../wilderness/seasons'
import { air } from './air'

// Dry fines are paler than the ground they lie in. What each reflects, linear.
export const silt = new T.Color(0.36, 0.32, 0.26),
  sand = new T.Color(0.46, 0.4, 0.31),
  frost = new T.Color(0.84, 0.89, 0.95),
  /** Drops over a clean bottom, and off a wet strip. */
  water = new T.Color(0.64, 0.75, 0.82),
  muddy = new T.Color(0.46, 0.44, 0.4),
  /** Dark wet earth in lumps. */
  mould = new T.Color(0.07, 0.048, 0.03)
const stone = new T.Color(0.2, 0.18, 0.155), grain = new T.Color(0.3, 0.23, 0.15), rock = new T.Color(0.3, 0.3, 0.29)

export type Thrown = {
  /** The ground's height, or the water's. */
  y: number
  wet: boolean
  snowy: boolean
  /** How much of it flies as dust, 0 to 1. */
  dust: number
  puff: T.Color
  grit: T.Color
}
/** What flies up when something hits the ground at a point. */
export function thrown(x: number, z: number, season: Season = baseline, y = altitude(x, z), out = {} as Thrown): Thrown {
  const { top, bed, ice } = contact(x, z, season, y), lying = air.weather?.lying.x ?? 0, damp = air.weather?.wetness ?? 0
  out.wet = !ice && top - bed > 0.03
  out.snowy = !out.wet && (lying > 0.015 || ice)
  out.y = Math.max(y, top)
  if (out.wet || out.snowy) {
    out.puff = out.grit = out.wet ? water : frost
    out.dust = 1
    return out
  }
  const { kind, moisture } = sampleSurface(x, z, damp, y), dry = 1 - smooth(0.05, 0.5, moisture)
  out.puff = kind === 'sand' ? sand : silt
  out.grit = kind === 'sand' ? grain : kind === 'gravel' ? stone : kind === 'rock' ? rock : mould
  out.dust = dry * (kind === 'sand' || kind === 'gravel' ? 1 : kind === 'rock' ? 0.3 : 0.25)
  return out
}
