// A local exercise at a historical site. Finding a signal never marks the site
// discovered in the logbook, which still requires a visit on foot.
import { angle, course, nm, type Point } from './course'

type Position = Point & { y: number }
type Terrain = (x: number, z: number) => number
type Fix = Position & { ground: boolean }
export type Target = Position & { name: string; kind: string; vantage?: Point }

export function lineClear(a: Position, b: Position, terrain: Terrain) {
  const count = Math.min(512, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 30))
  for (let i = 1; i < count; i++) {
    const t = i / count
    const height = terrain(a.x + t * (b.x - a.x), a.z + t * (b.z - a.z))
    if (!Number.isFinite(height) || height >= a.y + t * (b.y - a.y)) return false
  }
  return true
}

export class Search {
  // Nearest 1 NM square. The beacon's exact position is never a GPS waypoint.
  readonly sector: Point
  private beacon: Position
  private untilUpdate = 0
  private untilPulse = 0
  signal = 0
  acquired = false
  reported = false
  elapsed = 0

  constructor(readonly site: Target, private terrain: Terrain) {
    const { x, z } = site.vantage ?? site
    this.beacon = { x, z, y: Math.max(0, terrain(x, z)) + 2 }
    this.sector = { x: nm * Math.round(x / nm), z: nm * Math.round(z / nm) }
  }

  // Return the strength of a pulse only when one is due. The terrain test is
  // four times a second regardless of frame rate and only inside receiver range.
  advance(dt: number, plane: Fix, powered: boolean, daylight: boolean, visibility: number) {
    if (this.reported || !(dt > 0)) return 0
    this.elapsed += dt
    if (!powered) {
      this.signal = this.untilUpdate = 0
      return 0
    }
    this.untilUpdate -= dt
    if (this.untilUpdate <= 0) {
      this.untilUpdate = 0.25
      const d = Math.hypot(plane.x - this.beacon.x, plane.z - this.beacon.z, plane.y - this.beacon.y)
      this.signal = d < 6 * nm && lineClear(plane, this.beacon, this.terrain) ? 1 - Math.sqrt(d / (6 * nm)) : 0
      if (this.signal && !plane.ground && daylight && plane.y > this.beacon.y && d < Math.min(350, visibility))
        this.acquired = true
    }
    this.untilPulse -= dt
    if (!this.signal || this.untilPulse > 0 || this.acquired) return 0
    this.untilPulse = 1.5 - 1.18 * this.signal
    return this.signal
  }

  report(plane: Fix, station: Position, powered: boolean) {
    if (!this.acquired || this.reported || !powered) return false
    if (course(plane, station).distance > 12 || !lineClear(plane, { ...station, y: station.y + 8 }, this.terrain)) return false
    return this.reported = true
  }

  status(plane: Fix, powered: boolean) {
    const leg = course(plane, this.sector)
    if (this.reported) return this.site.name + ' confirmed. Exercise complete in ' + Math.ceil(this.elapsed / 60) + ' min.'
    const radio = powered ? 'Signal ' + Math.round(this.signal * 100) + '%.' : 'No radio power.'
    if (this.acquired) return this.site.name + ' located. Select a station within 12 NM with a clear radio path and report the find. ' + radio
    return 'Search square · ' + angle(leg.bearing) + ' · ' + leg.distance.toFixed(1) + ' NM to center. ' + radio +
      ' The beacon pulses faster as you approach. Ridges block reception. Pass within 350 m in daylight with visibility and radio power, then report to a strip.'
  }
}

// A short receiver chirp, routed through the cockpit effects bus.
export function beaconPulse(ctx: AudioContext, out: AudioNode, strength: number) {
  const osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime
  osc.frequency.setValueAtTime(1320, t)
  osc.frequency.exponentialRampToValueAtTime(710, t + 0.105)
  gain.gain.setValueAtTime(0, t)
  gain.gain.linearRampToValueAtTime(0.018 + 0.044 * strength, t + 0.009)
  gain.gain.linearRampToValueAtTime(0, t + 0.11)
  osc.connect(gain).connect(out)
  osc.start(t)
  osc.stop(t + 0.12)
}
