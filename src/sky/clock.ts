import { Vector3 } from 'three'
import { dark, date } from '../career/clock'
import { noise, smooth } from '../land'

const rad = Math.PI / 180
const latitude = 62.3 * rad
const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude)
const epoch = (date(0).getTime() - Date.UTC(2000, 0, 1, 12)) / 86400000

// Equatorial hour angle and declination to east, up, south. The game uses
// Alaska daylight time and places mean solar noon at 14:00 (150° W).
function horizontal(out: Vector3, angle: number, dec: number) {
  const meridian = Math.cos(angle) * Math.cos(dec)
  return out.set(-Math.sin(angle) * Math.cos(dec),
    sinLat * Math.sin(dec) + cosLat * meridian,
    sinLat * meridian - cosLat * Math.sin(dec))
}

export class SkyClock {
  readonly sun = new Vector3()
  readonly moon = new Vector3()
  /** The body that casts shadows. The moon takes over once the sun is down. */
  get source() {
    return this.sun.y < -0.015 ? this.moon : this.sun
  }
  readonly pole = new Vector3(0, sinLat, -cosLat)
  sidereal = 0
  aurora = 0
  private hours = NaN
  constructor(hours = 18) { this.setTime(hours) }

  get time() { return this.hours }
  get isDark() { return dark(this.hours * 60) }

  // Continuous career hours, including the day number. Never reset the
  // moon, stars or geomagnetic activity at local midnight.
  setTime(hours: number) {
    if (!Number.isFinite(hours)) throw new RangeError('Invalid sky time')
    if (this.hours === hours) return
    this.hours = hours
    const days = epoch + (hours + 8) / 24
    const tilt = 23.439 * rad
    const anomaly = (357.529 + 0.98560028 * days) * rad
    const longitude = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) +
      0.020 * Math.sin(2 * anomaly)) * rad
    this.sidereal = ((280.46 + 360.98564737 * days - 150) % 360) * rad
    const ra = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude))
    horizontal(this.sun, this.sidereal - ra, Math.asin(Math.sin(tilt) * Math.sin(longitude)))

    // Leading lunar longitude, latitude and parallax terms. Keeping both
    // bodies in the same frame lets the fragment shader light the lunar limb.
    const lambda = (218.316 + 13.176396 * days +
      6.289 * Math.sin((134.963 + 13.064993 * days) * rad)) * rad
    const beta = 5.128 * rad * Math.sin((93.272 + 13.229350 * days) * rad)
    const moonRA = Math.atan2(Math.sin(lambda) * Math.cos(tilt) - Math.tan(beta) * Math.sin(tilt), Math.cos(lambda))
    const dec = Math.asin(Math.sin(beta) * Math.cos(tilt) + Math.cos(beta) * Math.sin(tilt) * Math.sin(lambda))
    horizontal(this.moon, this.sidereal - moonRA, dec)
    this.moon.y -= 0.0166
    this.moon.normalize()

    const night = Math.floor((hours - 12) / 24)
    this.aurora = smooth(0.60, 0.88, noise(night, 1997)) * smooth(-0.10, -0.24, this.sun.y)
  }
}
