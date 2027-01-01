import type { Observe } from '../weather/fronts'
import { clockText } from './clock'
import { advice, phrase, type Ground } from './ground'
import { runwayWind, type Place } from './places'

export interface Weather {
  windKt?: number
  windFromDeg?: number
  visibilityKm?: number
  ceilingFt?: number
  temperatureC?: number
}

const finite = (v: number | undefined, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

// Use a heading, not a runway number. These strips can be unmarked and the
// wind alone cannot tell us whether terrain clears an approach from that end.
function stripWind(place: Place, wx: number, wz: number, nextX: number, nextZ: number) {
  if (place.length <= 0 || place.surface === 'water' || !Number.isFinite(place.heading)) return ''
  const { head, cross } = runwayWind(place.heading, wx, wz)
  const knots = (v: number) => Math.round(v * 1.944)
  const along = knots(Math.abs(head)), across = knots(Math.abs(cross))
  if (!along && !across) return ''
  if (!along && !place.oneWay) return ` Crosswind ${across} kt either way.`
  const sign = head < 0 && !place.oneWay ? -1 : 1
  const heading = (Math.round(place.heading * 180 / Math.PI) + (sign < 0 ? 180 : 0) + 360) % 360 || 360
  const side = sign * cross > 0 ? 'left' : 'right'
  const change = knots(-sign * runwayWind(place.heading, nextX, nextZ).head)
  if (!along) return ` On ${String(heading).padStart(3, '0')}° only, ${across} kt crosswind from the ${side}.`
  const tail = sign * head < 0
  return ` Now on ${String(heading).padStart(3, '0')}°${place.oneWay ? ' only' : ''}, ${along} kt ${tail ? 'tailwind' : 'headwind'}` +
    (across ? `, ${across} kt crosswind from the ${side}.` : '.') +
    (change > 0 && !tail ? ` In an hour, ${change} kt tailwind on that heading.` : '')
}

export function weatherReport(place: Place, minutes: number, observe: Observe) {
  const w = observe(place, minutes), next = observe(place, minutes + 60)
  const wx = finite(w.windX, 0), wz = finite(w.windZ, 0)
  const wind = Math.min(59, Math.round(Math.hypot(wx, wz) * 1.944))
  const dir = Math.round(Math.atan2(-wx, wz) * 18 / Math.PI + 36) % 36 || 36
  const temp = Math.max(-59, Math.min(59, Math.round(finite(w.temperatureC, 0))))
  const precip = w.rain && w.snow ? 'Rain and snow' : w.snow ? 'Snow' : w.rain ? 'Rain' : 'Dry'
  const visibility = (meters: number) => Math.round(Math.max(0, finite(meters, 9999)))
  const trend = w.trend === 'improving' || w.trend === 'deteriorating' ? w.trend : 'steady'
  const time = clockText(minutes)
  return (
    `${place.name}, ${time.slice(0, 2)}:${time.slice(2)} local. ` +
    (wind < 1 ? 'Wind calm. ' : `Wind ${dir * 10}° at ${wind} kt. `) +
    `Visibility ${visibility(w.visibilityM)} m. Ceiling ${Math.round(Math.max(0, finite(w.ceilingM, 3000)) * 3.281)} ft. ` +
    `${precip}. ${temp} °C. Altimeter ${finite(w.altimeterInHg, 29.92).toFixed(2)} inHg. ` +
    `In one hour, ${trend} with ${visibility(next.visibilityM)} m visibility.` +
    stripWind(place, wx, wz, next.windX, next.windZ)
  )
}

export function groundReport(ground: Ground) {
  const tip = advice(ground)
  return tip ? `${phrase(ground)}. ${tip}` : undefined
}
