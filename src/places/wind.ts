import * as T from 'three'
import { smooth } from '../land'
import { finish } from './materials'
import { cream, iron, sides, type Yard } from './yard'

// Offsets of parcels released 0, 1, ... 15 seconds ago. Integrate the wind
// between whole seconds once per street, independent of the number of flues.
export class SmokeDrift {
  readonly path = Array.from({ length: 16 }, () => new T.Vector2())
  private seconds = this.path.map(() => new T.Vector2())
  private partial = new T.Vector2()
  private last = -Infinity

  update(time: number, x: number, z: number) {
    if (time === this.last) return
    const wind = this.seconds
    let t = this.last
    this.last = time
    // First sight, a long absence or a different save. Fill in the unknown past.
    if (time < t || time - t > 15) {
      for (const v of wind) v.set(x, z)
      t = Math.floor(time)
      this.partial.set(0, 0)
    }
    while (t < time) {
      const end = Math.min(time, Math.floor(t) + 1)
      this.partial.x += x * (end - t)
      this.partial.y += z * (end - t)
      if (Number.isInteger(end)) {
        wind.unshift(wind.pop()!.copy(this.partial))
        this.partial.set(0, 0)
      }
      t = end
    }
    const fraction = time % 1
    for (let i = 1; i < this.path.length; i++) {
      const d = this.path[i].copy(i === 1 ? this.partial : this.path[i - 1])
      if (i > 1) d.addScaledVector(wind[i - 2], fraction)
      d.addScaledVector(wind[i - 1], 1 - fraction)
    }
  }
}

const rings = 15, length = 2.6

export function windsock(near: Yard) {
  // Cut both ends open and carry one fold pattern through all five gores.
  for (let i = 0; i < 5; i++) {
    const panel = new T.CylinderGeometry(0.358 - i * 0.049, 0.407 - i * 0.049, 0.52, 16, 3, true)
    const p = panel.attributes.position
    for (let j = 0; j < p.count; j++) {
      const t = i + 0.5 + p.getY(j) / 0.52,
        a = Math.atan2(p.getZ(j), p.getX(j))
      const scale = 1 + t * (0.009 * Math.cos(4 * a + t) + 0.006 * Math.sin(7 * a - 4 * t))
      p.setXYZ(j, p.getX(j) * scale, p.getY(j), p.getZ(j) * scale + 0.003 * t * t * Math.sin(2 * t))
    }
    panel.computeVertexNormals()
    panel.rotateZ(-Math.PI / 2)
    near.shape(i % 2 ? cream : 0xff6822, panel, 0.26 + i * 0.52, 0, 0, finish.cloth)
  }
  near.shape(iron, new T.TorusGeometry(0.406, 0.015, 6, 24), 0, 0, 0).rotation.y = Math.PI / 2
  for (const k of sides) near.rod(iron, [0, 0, 0], [0, 0, k * 0.41], 0.012)
  const pieces = near.pieces()
  const fly = sleeve(pieces.merged!)
  return { pieces, fly }
}

// Each ring follows the preceding one at a fixed distance. The mouth stays
// on the hoop. The tail sags under gravity and twists as gusts travel aft.
function sleeve(geometry: T.BufferGeometry) {
  const { position, finishId } = geometry.attributes
  const rest = position.clone()
  const sections = Array.from({ length: rings + 1 }, () => [] as number[])
  for (let i = 0; i < rest.count; i++) {
    if (finishId.getX(i) === finish.cloth) sections[Math.round(rest.getX(i) * rings / length)].push(i)
  }
  geometry.boundingSphere = new T.Sphere(new T.Vector3(), length + 0.42)
  const flow = new T.Vector2()
  let last = -Infinity, yaw = 0
  return (time: number, x: number, z: number) => {
    if (time === last) return yaw
    const dt = time - last
    last = time
    const response = dt < 0 ? 1 : 1 - Math.exp(-dt * 5)
    flow.x += (x - flow.x) * response
    flow.y += (z - flow.y) * response
    const speed = flow.length()
    if (speed > 0.15) yaw = -Math.atan2(flow.y, flow.x)
    const flutter = smooth(0.3, 3, speed)
    const pressure = speed * speed
    let cx = 0, cy = 0, cz = 0
    for (let i = 1; i <= rings; i++) {
      const u = i / rings
      const phase = time * 9 - 8 * u
      const sag = Math.atan2(3 + 5 * u, pressure) * smooth(0, 0.38, u)
      const tilt = -sag + flutter * u * 0.11 * Math.sin(phase)
      const bend = flutter * u * (0.16 * Math.cos(phase) + 0.06 * Math.sin(phase * 1.7))
      const a = Math.cos(tilt), b = Math.sin(tilt), c = Math.cos(bend), d = Math.sin(bend)
      cx += length / rings * a * c
      cy += length / rings * b
      cz += length / rings * a * d
      const flat = 1 - 0.6 * u * (1 - smooth(0, 4, speed))
      for (const j of sections[i]) {
        const y = rest.getY(j), side = rest.getZ(j) * flat
        position.setXYZ(j, cx - y * b * c - side * d, cy + y * a, cz - y * b * d + side * c)
      }
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
    return yaw
  }
}
