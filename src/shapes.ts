import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
type Parent = T.Object3D
const palette = new Map<number, T.MeshStandardMaterial>()
export function mat(code: number) {
  if (!palette.has(code)) palette.set(code, new T.MeshStandardMaterial({ color: code, roughness: 0.72 }))
  return palette.get(code)!
}
export type Paint = number | T.Material
export function group(parent: Parent, x = 0, y = 0, z = 0) {
  const o = new T.Group()
  parent.add(o)
  o.position.set(x, y, z)
  return o
}
export function mesh(parent: Parent, g: T.BufferGeometry, c: Paint, x = 0, y = 0, z = 0) {
  const o = new T.Mesh(g, typeof c === 'number' ? mat(c) : c)
  parent.add(o)
  o.position.set(x, y, z)
  o.castShadow = o.receiveShadow = true
  return o
}
export function box(
  p: Parent,
  c: Paint,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  return mesh(p, new T.BoxGeometry(w, h, d), c, x, y, z)
}
export function sphere(
  p: Parent,
  c: Paint,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  const n = Math.max(12, 4 * Math.ceil(around(Math.max(w, h, d)) / 4))
  const m = mesh(p, new T.SphereGeometry(1, n, 2 * Math.ceil(n * 0.3)), c, x, y, z)
  m.scale.set(w, h, d)
  return m
}
/** Sides that keep a round part within `off` of its true circle, m: under a pixel from the seat. The
 * finest are for what sits at the pilot's elbow. */
export const around = (r: number, off = 0.0004) => Math.min(off < 0.0002 ? 40 : 28, Math.max(7, Math.ceil(Math.PI / Math.acos(1 - off / Math.max(r, 0.001)))))
function between(p: Parent, g: T.BufferGeometry, c: Paint, a: number[], b: number[]) {
  const start = new T.Vector3(...a),
    end = new T.Vector3(...b)
  const mid = start.clone().lerp(end, 0.5)
  const m = mesh(p, g, c, mid.x, mid.y, mid.z)
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), end.sub(start).normalize())
  return m
}
const apart = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
export function rod(p: Parent, c: Paint, a: number[], b: number[], r: number, r2 = r, sides = around(Math.max(r, r2))) {
  return between(p, new T.CylinderGeometry(r2, r, apart(a, b), sides), c, a, b)
}
/** A turned or moulded piece: a rod whose ends are broken to a small round edge that catches the light. */
export function knob(p: Parent, c: Paint, a: number[], b: number[], r: number, r2 = r, edge = 0.0014, off = 0.00025) {
  const length = apart(a, b), e = Math.min(edge, length * 0.45, r * 0.6, r2 * 0.6), h = length / 2
  const small = Math.max(r, r2) < 0.007
  // The ring just inside each edge keeps the flat ends and the barrel flat up to the round.
  const half = (r: number) => (small ? [[0, 0], [r - e, 0], [r, e]] : [[0, 0], [r - 1.3 * e, 0], [r - 0.3 * e, 0.3 * e], [r, 1.3 * e]])
  const section = [...half(r).map(([x, y]) => [x, y - h]), ...half(r2).map(([x, y]) => [x, h - y]).reverse()]
  const sides = Math.max(small ? 14 : 16, around(Math.max(r, r2), off))
  const g = new T.LatheGeometry(section.map(([x, y]) => new T.Vector2(Math.max(0, x), y)), sides)
  // Unwrap it at true size, so the grain of the metal is not drawn out along the barrel.
  const { uv } = g.attributes, round = Math.max(1, Math.round((2 * Math.PI * Math.max(r, r2)) / 0.05)) * 0.5
  const run = section.map((_, i) => section.slice(1, i + 1).reduce((sum, q, k) => sum + Math.hypot(q[0] - section[k][0], q[1] - section[k][1]), 0) / 0.1)
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * round, run[i % section.length])
  return between(p, g, c, a, b)
}
/** A small block with rounded edges, for a hand's own distance. */
export function block(p: Parent, c: Paint, x: number, y: number, z: number, w: number, h: number, d: number, edge = 0.0015) {
  return mesh(p, new RoundedBoxGeometry(w, h, d, 1, Math.min(edge, w * 0.49, h * 0.49, d * 0.49)), c, x, y, z)
}
// Batch static details by paint to keep the draw count down.
export function bake(root: T.Group, keepUV = false) {
  root.updateWorldMatrix(true, true)
  const inverse = root.matrixWorld.clone().invert()
  const sets = new Map<T.Material, T.BufferGeometry[]>()
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const m = o.material
    if (!sets.has(m)) sets.set(m, [])
    const g: T.BufferGeometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()
    if (!keepUV) g.deleteAttribute('uv')
    g.applyMatrix4(inverse.clone().multiply(o.matrixWorld))
    sets.get(m)!.push(g)
    o.geometry.dispose()
  })
  root.clear()
  sets.forEach((gs, m) => {
    const geom = mergeGeometries(gs)
    if (geom) mesh(root, geom, m)
    gs.forEach((g) => g.dispose())
  })
}
export function label(
  p: Parent,
  text: string,
  color: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  angle: number,
) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = color
  ctx.font = 'italic 900 111px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(text, 256, 105, 505)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const m = mesh(
    p,
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
    x,
    y,
    z,
  )
  m.rotation.y = angle
  m.castShadow = false
  return m
}
