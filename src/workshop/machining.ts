import * as T from 'three'
import type { FastenerSpec } from '../engineering'
import type { Palette } from './materials'

export function mesh(
  parent: T.Object3D,
  g: T.BufferGeometry,
  m: T.Material | T.Material[],
  x = 0,
  y = 0,
  z = 0,
) {
  const a = new T.Mesh(g, m)
  a.position.set(x, y, z)
  a.castShadow = true
  a.receiveShadow = true
  parent.add(a)
  return a
}

// The stock and all turned hardware use local +X as their axis.
export const axis = new T.Vector3(1, 0, 0)

export function ring(
  parent: T.Object3D,
  r: number,
  h: number,
  w: number,
  m: T.Material | T.Material[],
  x = 0,
  n = 32,
) {
  const bevel = Math.min(w * 0.08, (r - h) * 0.16, 0.0015)
  const a = new T.Shape()
  // Extrude offsets each polygon edge, so the vertices move farther.
  const inset = r - bevel / Math.cos(Math.PI / n)
  a.moveTo(inset, 0)
  for (let i = 1; i < n; i++)
    a.lineTo(inset * Math.cos((i * 2 * Math.PI) / n), inset * Math.sin((i * 2 * Math.PI) / n))
  a.closePath()
  if (h > 0) {
    const inner = new T.Path()
    inner.absarc(0, 0, h + bevel, 0, 2 * Math.PI, true)
    a.holes.push(inner)
  }
  const g = new T.ExtrudeGeometry(a, {
    depth: w - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: Math.max(8, n / 2),
  })
  g.translate(0, 0, bevel - w / 2).rotateY(Math.PI / 2)
  // ExtrudeGeometry's default UVs are in metres. Keep the brush direction
  // axial on the wall and fill the texture across even a small end face.
  const { position, uv } = g.attributes
  const caps = g.groups[0].count
  for (let i = 0; i < position.count; i++) {
    if (i < caps) uv.setXY(i, position.getZ(i) / (2 * r) + 0.5, position.getY(i) / (2 * r) + 0.5)
    else uv.setXY(i, position.getX(i) / Math.min(w, 0.35), uv.getX(i) / Math.min(2 * r, 0.2))
  }
  return mesh(parent, g, m, x)
}

export const BOLT_WASHER = 0.18
export const BOLT_NUT = 0.85

export function bolt(parent: T.Object3D, finish: Palette, spec: FastenerSpec, grip: number) {
  const group = new T.Group()
  group.name = 'bolt'
  parent.add(group)
  const d = spec.diameterMm * 0.001,
    l = spec.lengthMm * 0.001,
    pitch = spec.pitchMm * 0.001
  const metal = finish(spec.overTorqued ? 'red' : spec.material)
  const washer = BOLT_WASHER * d,
    nut = BOLT_NUT * d
  const hex = (d * 0.75) / Math.cos(Math.PI / 6)
  ring(group, hex, 0, d * 0.65, metal, d * 0.325, 6).name = 'head'
  for (const x of [washer / 2, grip + washer * 1.5])
    ring(group, 1.1 * d, 0.55 * d, washer, finish('steel-304'), -x, 20).name = 'washer'
  const end = grip + 2 * washer + nut
  ring(group, hex, 0.5 * d, nut * 0.8, metal, -end + nut * 0.6, 6).name = 'locknut'
  ring(group, 0.72 * d, 0.58 * d, nut * 0.2, metal, -end + nut * 0.1, 20)
  ring(group, 0.59 * d, 0.5 * d, nut * 0.22, finish('insert'), -end + nut * 0.09, 20).name = 'nylon'
  // Cut a helical groove into the exposed tail. Leave the grip smooth
  // and keep the crests inside the nominal shaft diameter.
  const turns = Math.max(0, (l - end) / pitch)
  const rows = Math.ceil(turns * 6) + 1
  const stud = new T.CylinderGeometry(d / 2, d / 2, l, 24, rows).rotateZ(-Math.PI / 2)
  const { position } = stud.attributes
  for (let row = 1; row < rows; row++) {
    const t = (row - 1) / (rows - 1)
    for (let j = 0; j <= 24; j++) {
      const i = row * 25 + j
      const phase = 2 * Math.PI * (turns * t + j / 24)
      const scale = 1 - ((1 - Math.cos(phase)) * 0.38 * pitch) / d
      position.setXYZ(i, l / 2 - end - t * (l - end), position.getY(i) * scale, position.getZ(i) * scale)
    }
  }
  stud.computeVertexNormals()
  mesh(group, stud, metal, -l / 2).name = 'stud'
  return group
}
