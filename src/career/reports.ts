import type { Observe } from '../weather/fronts'
import { clockText } from './clock'
import { advice, phrase, type Ground } from './ground'
import type { Place } from './places'

export interface Weather {
  windKt?: number
  windFromDeg?: number
  visibilityKm?: number
  ceilingFt?: number
  temperatureC?: number
}

const finite = (v: number | undefined, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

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
    `In one hour, ${trend} with ${visibility(next.visibilityM)} m visibility.`
  )
}

export function groundReport(ground: Ground) {
  const tip = advice(ground)
  return tip ? `${phrase(ground)}. ${tip}` : undefined
}
