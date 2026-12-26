import type { Conditions } from '../../weather/atmosphere'

export type Air = Pick<Conditions, 'rain' | 'snow' | 'temp' | 'wx' | 'wz'>

/**
 * The weather the ground has been through, as running totals. A mark keeps the
 * totals from the moment it was made, and its age is the difference.
 */
export class Exposure {
  /** Career minutes already counted. */
  minutes = NaN
  /** New snow lying now, m. */
  fresh = 0
  /** All snow that has fallen, m. */
  snow = 0
  /** Depth that snowfall, drifting and thaw have taken from marks in snow, m. */
  fill = 0
  /** Rain and wind on bare ground. A mark in gravel keeps e^-0.7 of its depth per unit. */
  wear = 0
  /** How soaked the soil is, 0 to 1. Rain and melting snow fill it, and it dries over a day or so. */
  soak = 0
  /** The ground is frozen hard, soaked or not. */
  frozen = false

  /** Catch up to a career time. Sleeping through a storm counts all of it. */
  advance(minutes: number, air: (minutes: number) => Air) {
    if (!Number.isFinite(minutes)) return
    // The first look back covers a day, so a storm that just passed has left its snow.
    if (!(this.minutes <= minutes)) this.minutes = Number.isNaN(this.minutes) ? minutes - 1440 : minutes
    if (minutes - this.minutes < 0.5) return
    // Two weeks settles any mark. Do not replay a whole winter.
    this.minutes = Math.max(this.minutes, minutes - 20160)
    while (this.minutes < minutes) {
      const span = Math.min(15, minutes - this.minutes)
      this.weather(span / 60, air(this.minutes + span / 2))
      this.minutes = span < 15 ? minutes : this.minutes + span
    }
  }

  private weather(hours: number, { rain, snow, temp, wx, wz }: Air) {
    const wind = Math.hypot(wx, wz)
    // Heavy snow lays 3 cm an hour and heavy rain 8 mm. Snow drifts above
    // 5 m/s and thaws about 4 cm a day for each degree above freezing.
    const fell = 0.03 * snow * hours
    const thaw = (0.0017 * Math.max(0, temp) + 0.01 * rain) * hours
    const drift = temp < 0 ? 0.0008 * Math.max(0, wind - 5) * hours : 0
    // Two and a half hours of heavy rain soak dry ground. Melted snow gives about a seventh of its depth.
    const melt = Math.min(thaw, this.fresh) / 7
    this.frozen = temp < -1
    if (!this.frozen) this.soak = Math.min(1, this.soak * Math.exp(-hours / 16) + 50 * (0.008 * rain * hours + melt))
    this.snow += fell
    this.fill += fell + thaw + drift
    this.fresh = Math.min(0.6, Math.max(0, this.fresh * Math.exp(-hours / 72) + fell - thaw))
    // Snow on the ground shelters what lies under it.
    if (this.fresh < 0.004) this.wear += (8 * rain / 30 + (rain > 0.05 ? 0 : 0.002 * Math.max(0, wind - 6))) * hours
  }
}
