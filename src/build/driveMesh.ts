// Shared casting details in part-local coordinates. The field bakes them
// into the settlement atlas. The drawing bench uses its close-up finishes.
import * as T from 'three'
import type { PartSpec } from '../engineering'
import { engineCasting } from './engineMesh'

// Each shade is also a workshop finish (workshop/materials.ts), so the bench and the field agree.
export const paints = {
  red: 0xb5412c,
  ochre: 0xd29637,
  chrome: 0xb4bcc1,
  casing: 0x383d3d,
  nylon: 0x191d21,
  insert: 0x375976,
  'steel-304': 0x8b9391,
  'steel-4130': 0x7d8584,
  'steel-52100': 0xa3a8a8,
  'al-6061-t6': 0xc4c7c2,
  'cast-iron': 0x57534d,
  bronze: 0xc28a45,
  copper: 0xd07c48,
  ptfe: 0xece6d6,
  heat: 0x9c8c78,
}
export type Shade = keyof typeof paints
export function casting(p: PartSpec) {
  const engine = engineCasting(p)
  if (engine) return engine
  const pieces: { g: T.BufferGeometry; shade: Shade }[] = []
  const block = (shade: Shade, x: number, y: number, z: number, w: number, h: number, d: number) =>
    pieces.push({ shade, g: new T.BoxGeometry(w, h, d).translate(x, y, z) })
  const ring = (shade: Shade, x: number, r: number, w: number) =>
    pieces.push({ shade, g: new T.CylinderGeometry(r, r, w, 28).rotateZ(-Math.PI / 2).translate(x, 0, 0) })
  if (p.type === 'shop-ram') {
    block('red', 0, 0, 0, 0.116, 0.26, 0.116)
    for (const k of [-1, 1]) block('casing', 0, k * 0.12, 0, 0.12, 0.028, 0.12)
    block('chrome', 0, 0.155, 0, 0.056, 0.05, 0.056)
    block('casing', 0, -0.155, 0, 0.12, 0.05, 0.12)
    return pieces
  }
  if (p.shape.kind !== 'cylinder') return
  const { radius: r, length: w } = p.shape
  const hub = Number(p.params.boreMm ?? p.params.shaftMm) * 0.0005
  if (p.type === 'petrol-engine') {
    ring('red', 0, 0.111, 0.25)
    ring('nylon', -0.125, 0.089, 0.01)
    ring('casing', -0.13, 0.035, 0.006)
    for (let i = 0; i < 12; i++) {
      const g = new T.BoxGeometry(0.007, 0.037, 0.007).translate(-0.132, 0.062, 0).rotateX((i * Math.PI) / 6)
      pieces.push({ shade: 'steel-304', g })
    }
    block('casing', 0, -0.116, 0, 0.236, 0.038, 0.19)
    block('red', -0.018, 0.096, 0, 0.213, 0.072, 0.198)
    block('nylon', -0.055, 0.137, 0, 0.05, 0.012, 0.055)
    block('casing', 0.015, 0.014, 0.101, 0.16, 0.115, 0.055)
    for (let i = -3; i <= 3; i++) block('chrome', 0.015, i * 0.016, 0.126, 0.151, 0.005, 0.017)
    ring('chrome', 0.137, hub, 0.026)
  } else if (
    p.type === 'inverter-alternator' ||
    p.type === 'induction-motor' ||
    p.type === 'welding-dynamo'
  ) {
    const alternator = p.type !== 'induction-motor'
    const tone = p.type === 'welding-dynamo' ? 'red' : alternator ? 'ochre' : 'insert'
    ring('casing', 0, 0.91 * r, w)
    for (const sign of [-1, 1]) ring(tone, sign * w * 0.395, r, w * 0.16)
    for (let i = -4; i <= 4; i++) ring('steel-304', w * 0.067 * i, 0.976 * r, 0.006)
    block('casing', 0, 0, 0.85 * r, w * 0.52, r * 0.86, r * 0.34)
    block('nylon', 0, 0, r, 0.054, 0.054, 0.016)
    block('chrome', 0, -0.93 * r, 0, w * 0.88, 0.14 * r, r * 1.27)
    ring('chrome', (alternator ? -1 : 1) * (w / 2 + 0.01), hub, 0.02)
  } else if (p.type === 'tool-spindle') {
    ring('chrome', 0, r * 0.8, w)
    ring('casing', 0.022, r, 0.063)
    ring('steel-304', 0.066, r * 0.91, 0.037)
    ring('chrome', -w / 2 - 0.01, hub, 0.02)
    for (let i = 0; i < 3; i++)
      pieces.push({
        shade: 'nylon',
        g: new T.BoxGeometry(0.021, 0.44 * r, 0.014)
          .translate(0.087, 0.43 * r, 0)
          .rotateX((i * 2 * Math.PI) / 3),
      })
    if (p.params.operation !== 'lathe')
      ring('chrome', 0.11, p.params.operation === 'mill' ? 0.013 : 0.005, 0.05)
  } else return
  return pieces
}

// Open belt tangent to the two pitch circles. The directions follow the
// pulleys' spin axes, including when the whole drive is turned on its side.
export function beltGeometry(a: T.Vector3, b: T.Vector3, axis: T.Vector3, ra: number, rb: number) {
  const u = b.clone().sub(a),
    gap = u.length()
  const v = new T.Vector3().crossVectors(axis, u).normalize()
  if (gap < ra + rb || v.lengthSq() < 0.9) return
  u.normalize()
  const angle = Math.acos((ra - rb) / gap)
  const points: T.Vector3[] = []
  function arc(p: T.Vector3, r: number, start: number, end: number) {
    for (let i = 0; i <= 24; i++) {
      const t = start + ((end - start) * i) / 24
      points.push(
        p
          .clone()
          .addScaledVector(u, r * Math.cos(t))
          .addScaledVector(v, r * Math.sin(t)),
      )
    }
  }
  arc(a, ra, angle, Math.PI * 2 - angle)
  arc(b, rb, -angle, angle)
  const curve = new T.CurvePath<T.Vector3>()
  points.forEach((p, i) => curve.add(new T.LineCurve3(p, points[(i + 1) % points.length])))
  return new T.TubeGeometry(curve, 128, 0.005, 6, true)
}
