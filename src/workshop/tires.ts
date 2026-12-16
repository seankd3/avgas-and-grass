import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Palette } from './materials'
import { ring } from './machining'

// Raised size stamp. A small seven-segment mould reads the actual tyre dimensions.
const digits = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg', 'xy']
const bars: Record<string, number[]> = {
  a: [0, 1, 0],
  b: [0.5, 0.5, 90],
  c: [0.5, -0.5, 90],
  d: [0, -1, 0],
  e: [-0.5, -0.5, 90],
  f: [-0.5, 0.5, 90],
  g: [0, 0, 0],
  x: [0, 0, 45],
  y: [0, 0, -45],
}

export function tire(root: T.Group, finish: Palette, r: number, h: number, w: number, splitRim: boolean) {
  const rubber = finish('natural-rubber')
  const depth = Math.min(r * 0.075, (r - h) * 0.22)
  const size = Math.round(2000 * r) + 'x' + Math.round(1000 * w)
  const unit = Math.min(r * 0.04, (r - h) * 0.09)
  const stamp = [...size].map((c) => digits[c === 'x' ? 10 : Number(c)])
  const raised = new T.InstancedMesh(
    new T.BoxGeometry(unit * 0.14, unit * 0.19, unit),
    rubber,
    stamp.join('').length * 2,
  )
  const tread = new T.InstancedMesh(
    new RoundedBoxGeometry(w * 0.48, depth * 1.22, r * 0.108, 1, depth * 0.13),
    rubber,
    72,
  )
  const pose = new T.Object3D()
  root.add(tread, raised)
  tread.castShadow = tread.receiveShadow = raised.receiveShadow = true
  ring(root, r - depth, h, w * 0.94, finish('groove'), 0, 64)
  let mark = 0,
    lug = 0
  for (const d of [-1, 1]) {
    ring(root, r - depth * 1.6, h, w * 0.04, rubber, d * w * 0.48, 64)
    for (const f of [0.17, 0.23, 0.72, 0.77]) {
      const radius = h + f * (r - h)
      ring(root, radius, radius - unit * 0.18, w * 0.013, rubber, d * w * 0.5, 64)
    }
    if (!splitRim) {
      ring(root, h, h * 0.83, w * 0.08, finish('al-6061-t6'), d * w * 0.445)
      ring(root, h * 0.83, 0, w * 0.08, finish('steel-4130'), d * w * 0.38)
      ring(root, h * 0.44, 0, w * 0.12, finish('ochre'), d * w * 0.45, 12)
    }
    for (const [i, glyph] of stamp.entries())
      for (const bar of glyph) {
        const [sx, sy, tilt] = bars[bar]
        const a = (-d * ((i - (stamp.length - 1) / 2) * 1.7 + sx) * unit) / ((r + h) / 2)
        const radius = (r + h) / 2 + sy * unit
        pose.position.set(w * d * 0.5, radius * Math.cos(a), radius * Math.sin(a))
        pose.rotation.set(a + (d * tilt * Math.PI) / 180, 0, 0)
        pose.updateMatrix()
        raised.setMatrixAt(mark++, pose.matrix)
      }
    for (let i = 0; i < 36; i++) {
      const a = ((i + d * 0.14) * Math.PI) / 18
      const radius = r - depth * 0.61
      pose.position.set(w * 0.248 * d, radius * Math.cos(a), radius * Math.sin(a))
      pose.rotation.set(a, d * 0.34, 0)
      pose.updateMatrix()
      tread.setMatrixAt(lug++, pose.matrix)
    }
  }
}
