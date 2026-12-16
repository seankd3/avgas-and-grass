export type Point = { x: number; z: number }
export type Field = Point & { name: string; y: number; length: number; heading?: number; oneWay?: boolean }
export const nm = 1852

export function degrees(radians: number) {
  return (Math.round(radians * 180 / Math.PI) % 360 + 360) % 360
}

export function headingDeg(a: Point, b: Point) {
  return ((Math.atan2(b.x - a.x, a.z - b.z) * 180 / Math.PI) % 360 + 360) % 360
}

export function course(a: Point, b: Point) {
  const east = b.x - a.x, north = a.z - b.z
  return { bearing: degrees(Math.atan2(east, north)), distance: Math.hypot(east, north) / nm }
}

/** Signed NM right of the directed course. World +Z points south. */
export function crossTrack(from: Point, to: Point, at: Point) {
  const dx = to.x - from.x, dz = to.z - from.z
  const length = Math.hypot(dx, dz)
  if (!length) return { xtk: 0, dtk: undefined as number | undefined }
  const xtk = (dx * (at.z - from.z) - dz * (at.x - from.x)) / (length * nm)
  return { xtk: xtk || 0, dtk: degrees(Math.atan2(dx, -dz)) }
}

const maxEte = 99 + 59 / 60

export function eteMinutes(distanceNm: number, groundSpeedKt: number, bearingDeg: number, trackDeg: number | undefined) {
  if (
    trackDeg === undefined ||
    !Number.isFinite(distanceNm) ||
    !Number.isFinite(groundSpeedKt) ||
    !Number.isFinite(bearingDeg) ||
    !Number.isFinite(trackDeg) ||
    groundSpeedKt < 3
  ) return null
  const closing = Math.cos((trackDeg - bearingDeg) * Math.PI / 180)
  if (closing <= 0.05) return null
  const minutes = distanceNm * 60 / (groundSpeedKt * closing)
  return Number.isFinite(minutes) && minutes >= 0 && minutes <= maxEte ? minutes : null
}

export function formatEte(minutes: number | null) {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0 || minutes > maxEte) return '--:--'
  const seconds = Math.round(minutes * 60)
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
}

export function nearestStrips<T extends Field>(at: Point, list: readonly T[], count = 4) {
  return list.map(field => ({ field, ...course(at, field) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, Math.max(0, count))
}

export function angle(n: number) {
  return String(n).padStart(3, '0') + '°'
}

export function runwayHeadings(field: Field) {
  const h = degrees(field.heading ?? 0)
  return angle(h) + (field.oneWay ? ' ONLY' : '/' + angle((h + 180) % 360))
}

// North up. A single isotropic projection for the printed relief, fields and course plot.
export const width = 1440, height = 1800
export const margin = 40, top = 146, bottom = 1620
export function projection(fields: readonly Point[]) {
  if (!fields.length) fields = [{ x: 0, z: 0 }]
  const xs = fields.map(s => s.x), zs = fields.map(s => s.z)
  const left = Math.min(...xs), right = Math.max(...xs)
  const near = Math.max(...zs), far = Math.min(...zs)
  const scale = Math.min((width - 2 * margin) / Math.max(3500, (right - left) * 1.24),
    (bottom - top) / Math.max(4200, (near - far) * 1.24))
  const x0 = width / 2 - (left + right) * scale / 2
  const y0 = (top + bottom) / 2 - (near + far) * scale / 2
  return { scale, x0, y0, project: ({ x, z }: Point) => ({ x: x0 + x * scale, y: y0 + z * scale }) }
}
