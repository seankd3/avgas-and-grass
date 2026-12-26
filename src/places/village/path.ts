import type { Point } from '../solid'

/** A line on the map, measured along its length. */
export class Path {
  private at: number[] = [0]
  readonly length: number
  constructor(readonly points: readonly Point[]) {
    if (points.length < 2) throw Error('A path needs two points')
    for (let i = 1; i < points.length; i++)
      this.at.push(this.at[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z))
    this.length = this.at[points.length - 1]
  }
  private leg(s: number) {
    let i = 1
    while (i < this.points.length - 1 && this.at[i] < s) i++
    return i
  }
  point(s: number): Point {
    const i = this.leg(s), a = this.points[i - 1], b = this.points[i]
    const t = (s - this.at[i - 1]) / (this.at[i] - this.at[i - 1] || 1)
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
  }
  /** Unit direction of travel, eased round the corners. */
  along(s: number): Point {
    const a = this.point(Math.max(0, s - 6)), b = this.point(Math.min(this.length, s + 6))
    const d = Math.hypot(b.x - a.x, b.z - a.z) || 1
    return { x: (b.x - a.x) / d, z: (b.z - a.z) / d }
  }
  /** A point to one side. Positive is to the right of travel, with z running south. */
  beside(s: number, off: number): Point {
    const p = this.point(s), t = this.along(s)
    return { x: p.x - t.z * off, z: p.z + t.x * off }
  }
  nearest(x: number, z: number) {
    let best = { s: 0, distance: Infinity }
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1], b = this.points[i], dx = b.x - a.x, dz = b.z - a.z
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
      const distance = Math.hypot(a.x + dx * t - x, a.z + dz * t - z)
      if (distance < best.distance) best = { s: this.at[i - 1] + t * (this.at[i] - this.at[i - 1]), distance }
    }
    return best
  }
  slice(from: number, to: number) {
    const inner = this.points.filter((_, i) => this.at[i] > from + 0.01 && this.at[i] < to - 0.01)
    return new Path([this.point(from), ...inner, this.point(to)])
  }
  /** Evenly spaced points, both ends included, about `step` apart. */
  stations(step: number) {
    const n = Math.max(1, Math.round(this.length / step))
    return Array.from({ length: n + 1 }, (_, i) => this.point(this.length * i / n))
  }
}
