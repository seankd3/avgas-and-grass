import * as T from 'three'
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
  const m = mesh(p, new T.SphereGeometry(1, 20, 12), c, x, y, z)
  m.scale.set(w, h, d)
  return m
}
export function rod(p: Parent, c: Paint, a: number[], b: number[], r: number, r2 = r, sides = 10) {
  const start = new T.Vector3(...a),
    end = new T.Vector3(...b)
  const mid = start.clone().lerp(end, 0.5)
  const m = mesh(p, new T.CylinderGeometry(r2, r, start.distanceTo(end), sides), c, mid.x, mid.y, mid.z)
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), end.sub(start).normalize())
  return m
}
// Batch static details by paint to keep the draw count down while preserving
// index buffers so the GPU post-transform vertex cache stays hot.
export function bake(root: T.Group, keepUV = false) {
  root.updateWorldMatrix(true, true)
  const inverse = root.matrixWorld.clone().invert()
  const sets = new Map<T.Material, T.BufferGeometry[]>()
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const m = o.material
    if (!sets.has(m)) sets.set(m, [])
    const g: T.BufferGeometry = o.geometry.clone()
    if (!keepUV) g.deleteAttribute('uv')
    g.applyMatrix4(inverse.clone().multiply(o.matrixWorld))
    sets.get(m)!.push(g)
    o.geometry.dispose()
  })
  root.clear()
  sets.forEach((gs, m) => {
    const anyIndexed = gs.some((g) => g.index !== null)
    if (anyIndexed) {
      for (const g of gs) {
        if (!g.index) {
          const n = g.attributes.position.count
          const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n)
          for (let i = 0; i < n; i++) idx[i] = i
          g.setIndex(new T.BufferAttribute(idx, 1))
        }
      }
    }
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
