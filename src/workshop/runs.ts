import * as T from 'three'
import * as E from '../engineering'
import { axis, mesh, ring } from './machining'
import type { Palette } from './materials'

const steps = 24,
  sides = 8,
  minSpan = 1e-4
const circle = Array.from({ length: sides + 1 }, (_, i) => {
  const a = (i * 2 * Math.PI) / sides
  return [-Math.cos(a), Math.sin(a)]
})

// Solve y = a cosh(x/a + offset) through the endpoints. The smooth
// near-vertical limit is a straight drop. Limit free sag on long runs
// (the document has no intermediate anchors or service-loop locations).
function span(points: T.Vector3[], start: T.Vector3, end: T.Vector3, up: T.Vector3, slack: number) {
  const dy = (end.x - start.x) * up.x + (end.y - start.y) * up.y + (end.z - start.z) * up.z
  const distance = start.distanceTo(end)
  const width = Math.sqrt(Math.max(0, distance * distance - dy * dy))
  const bend = (Math.min(slack, 0.36 / Math.max(distance, 1e-6)) * width) / Math.max(distance, 1e-6)
  const a = bend > 1e-5 ? width / (2 * bend) : 0
  const offset = a ? Math.asinh(dy / (2 * a * Math.sinh(bend))) : 0
  const last = points.length - 1
  for (let i = 0; i <= last; i++) {
    const t = i / last
    const point = points[i].lerpVectors(start, end, t)
    if (a && i && i < last) {
      const y = a * (Math.cosh(offset + (2 * t - 1) * bend) - Math.cosh(offset - bend))
      point.addScaledVector(up, y - dy * t)
    }
  }
}

export function runTube(root: T.Group, link: E.FlatConnection, finish: Palette, a: E.Port, b: E.Port) {
  const hose = link.behavior === 'hose',
    wire = link.behavior === 'wire'
  const jacket =
    hose || link.behavior === 'belt'
      ? 'natural-rubber'
      : wire
        ? a.kind === 'wire-neg' && b.kind === 'wire-neg'
          ? 'nylon'
          : 'red'
        : link.behavior === 'signal'
          ? 'signal'
          : 'steel-304'
  const radius = hose
    ? (a.diameterMm ?? b.diameterMm ?? 6) * 0.0005 + 0.004
    : wire
      ? E.awgDiameterM(link.source.wire?.awg ?? a.gaugeAwg ?? 12) / 2 + 0.0008
      : 0.004
  const lead = hose ? 0.029 : wire || link.behavior === 'signal' ? 0.013 : 0
  const segments = lead ? steps + 2 : steps
  const geometry = new T.TubeGeometry(new T.LineCurve3(new T.Vector3(), axis), segments, radius, sides)
  const tube = mesh(root, geometry, finish(jacket))
  tube.name = link.behavior
  const { position, normal } = geometry.attributes
  for (const attr of [position, normal])
    if (attr instanceof T.BufferAttribute) attr.setUsage(T.DynamicDrawUsage)

  const ends = [new T.Group(), new T.Group()]
  const tie = new T.Group()
  if (lead) {
    root.add(...ends, tie)
    for (const fitting of ends) {
      if (hose) {
        ring(fitting, radius * 1.55, 0, 0.011, finish('bronze'), 0.0055, 6).name = 'union'
        ring(fitting, radius * 1.16, 0, 0.018, finish('steel-304'), 0.02, 16)
        ring(fitting, radius * 1.28, radius, 0.005, finish('chrome'), 0.024, 16).name = 'clamp'
      } else {
        ring(fitting, 0.008, 0.004, 0.002, finish('copper'), 0.003, 16).name = 'lug'
        ring(fitting, radius * 1.23, radius * 0.8, 0.008, finish('copper'), 0.009, 12).name = 'crimp'
      }
    }
    ring(tie, radius + 0.001, radius, 0.005, finish('nylon'), 0, 12).name = 'tie'
    mesh(tie, new T.BoxGeometry(0.005, 0.003, 0.004), finish('nylon'), 0, radius + 0.001)
  }

  const free = Array.from({ length: steps + 1 }, () => new T.Vector3())
  // The two short straight sections inside the fittings terminate exactly
  // on the port centres. Only the span between the crimps hangs free.
  const points = lead ? [new T.Vector3(), ...free, new T.Vector3()] : free
  const directions = Array.from({ length: segments }, () => new T.Vector3())
  const start = new T.Vector3(),
    end = new T.Vector3()
  const direction = new T.Vector3(),
    across = new T.Vector3(),
    radial = new T.Vector3()
  const tangent = new T.Vector3(),
    vertex = new T.Vector3()
  const previous = new T.Vector3()
  const turn = new T.Quaternion()
  const z = new T.Vector3(0, 0, 1)
  function perpendicular(v: T.Vector3) {
    across.crossVectors(v, Math.abs(v.x) < 0.8 ? axis : z).normalize()
  }

  // A bend needs radius * tan(half angle) of clearance on both
  // segments. Reject duplicate points and folds before taking bisectors.
  function measure() {
    let available = Infinity
    for (let i = 0; i < segments; i++) {
      const dir = directions[i].subVectors(points[i + 1], points[i])
      const length = dir.length()
      if (length < 1e-8) return false
      dir.divideScalar(length)
      const cos = i ? T.MathUtils.clamp(dir.dot(directions[i - 1]), -1, 1) : 1
      const inset = radius * Math.sqrt((1 - cos) / (1 + cos))
      if (inset >= available || inset >= length) return false
      available = length - inset
    }
    return true
  }

  function route(up: T.Vector3, d: number, slack: number, gap: number) {
    const first = ends[0].position,
      last = ends[1].position
    if (gap < minSpan) {
      // A short service loop keeps both end rings on their terminals,
      // even when the entire free span would collapse to a single point.
      const r = Math.max(0.015, 3 * radius)
      direction.copy(axis).applyQuaternion(ends[0].quaternion)
      perpendicular(direction)
      for (let i = 0; i <= segments; i++) {
        const t = i / segments
        points[i]
          .lerpVectors(first, last, t)
          .addScaledVector(direction, r * Math.sin(2 * Math.PI * t))
          .addScaledVector(across, r * (1 - Math.cos(2 * Math.PI * t)))
      }
    } else {
      if (d >= minSpan) {
        points[0].copy(first)
        points[segments].copy(last)
        span(free, start, end, up, slack)
        if (measure()) return true
      }
      // If a fitting turns the run back on itself, resample directly
      // between the ports, keeping all rings in the existing buffers.
      span(points, first, last, up, gap < 2 * radius ? 0 : slack)
    }
    return measure()
  }

  function anchor(index: number, port: E.Port, matrix: T.Matrix4, point: T.Vector3) {
    const fitting = ends[index]
    fitting.position.fromArray(port.position).applyMatrix4(matrix)
    direction.fromArray(port.normal).transformDirection(matrix)
    fitting.quaternion.setFromUnitVectors(axis, direction)
    point.copy(fitting.position).addScaledVector(direction, lead)
  }
  return (first: T.Matrix4, second: T.Matrix4, up: T.Vector3) => {
    anchor(0, a, first, start)
    anchor(1, b, second, end)
    const d = start.distanceTo(end)
    const slack = link.source.wire
      ? Math.sqrt(6 * Math.max(0, link.source.wire.lengthM / Math.max(d, 1e-6) - 1))
      : 0.38
    const gap = ends[0].position.distanceTo(ends[1].position)
    tube.visible = route(up, d, link.behavior === 'belt' ? 0 : Math.min(slack, 0.48), gap)
    if (!tube.visible) {
      tie.visible = false
      return
    }
    for (let i = 0; i <= segments; i++) {
      tangent.copy(directions[Math.max(0, i - 1)])
      if (i && i < segments) tangent.add(directions[i]).normalize()
      else if (gap < minSpan) tangent.addVectors(directions[0], directions[segments - 1]).normalize()
      // Transport the previous ring by the shortest rotation, keeping
      // (across, radial, tangent) right-handed for TubeGeometry's indices.
      if (i === 0) perpendicular(tangent)
      else across.applyQuaternion(turn.setFromUnitVectors(previous, tangent))
      radial.crossVectors(tangent, across).normalize()
      across.crossVectors(radial, tangent)
      previous.copy(tangent)
      if (i === 8) {
        tie.position.copy(points[i])
        tie.quaternion.setFromUnitVectors(axis, tangent)
        tie.visible = d > 0.03
      }
      for (let j = 0; j <= sides; j++) {
        const k = i * (sides + 1) + j
        vertex.copy(across).multiplyScalar(circle[j][0]).addScaledVector(radial, circle[j][1])
        normal.setXYZ(k, vertex.x, vertex.y, vertex.z)
        vertex.multiplyScalar(radius).add(points[i])
        position.setXYZ(k, vertex.x, vertex.y, vertex.z)
      }
    }
    position.needsUpdate = normal.needsUpdate = true
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
  }
}
