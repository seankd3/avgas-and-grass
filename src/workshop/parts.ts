import { casting } from '../build/driveMesh'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type * as E from '../engineering'
import { axis, bolt, mesh, ring } from './machining'
import type { Palette } from './materials'
import { leanEnds, sawnTimber } from './sawn'
import { tire } from './tires'

export function part(p: E.PartSpec, finish: Palette, splitRim = false) {
  const root = new T.Group(),
    { type, shape: s } = p
  const details = casting(p)
  if (details) {
    for (const { g, shade } of details) mesh(root, g, finish(shade))
    return root
  }
  const mat = finish(type === 'battery' || type === 'toggle-switch' ? 'casing' : p.material)
  const box = (x: number, y: number, z: number, m: T.Material | T.Material[], a = 0, b = 0, c = 0) =>
    mesh(root, new RoundedBoxGeometry(x, y, z, 2, Math.min(x, y, z) * 0.08), m, a, b, c)
  if (s.kind === 'box') {
    const [x, y, z] = s.size
    if (type === 'sheet-plate') {
      const shape = new T.Shape()
      shape.moveTo(-x / 2, -z / 2)
      shape.lineTo(x / 2, -z / 2)
      shape.lineTo(x / 2, z / 2)
      shape.lineTo(-x / 2, z / 2)
      shape.closePath()
      for (const port of p.ports)
        if (port.kind === 'bolt-hole') {
          const h = new T.Path()
          h.absarc(
            port.position[0],
            -port.position[2],
            (port.boltDiameterMm ?? 0) * 0.0005,
            0,
            Math.PI * 2,
            true,
          )
          shape.holes.push(h)
        }
      const g = new T.ExtrudeGeometry(shape, { depth: y, bevelEnabled: false })
        .translate(0, 0, -y / 2)
        .rotateX(-Math.PI / 2)
      // Extrude emits the two caps, four perimeter quads, then the bore walls.
      const sides = g.groups[1]
      sides.count = 4 * 6
      const holes = sides.start + sides.count
      const { position, uv } = g.attributes
      g.addGroup(holes, position.count - holes, 2)
      for (let i = sides.start; i < position.count; i++)
        uv.setXY(i, uv.getX(i) * 4, position.getY(i) / y + 0.5)
      const edge =
        p.material === 'birch-ply' ? 'laminate' : p.material === 'sitka-spruce' ? 'endgrain' : 'cut'
      mesh(root, g, [mat, finish(edge), finish('bore')])
    } else if (type === 'square-tube') {
      const wall = Number(p.params.wallMm) / 1000
      const profile = new T.Shape()
      profile
        .moveTo(-z / 2, -y / 2)
        .lineTo(z / 2, -y / 2)
        .lineTo(z / 2, y / 2)
        .lineTo(-z / 2, y / 2)
        .closePath()
      const a = z / 2 - wall,
        b = y / 2 - wall
      const hole = new T.Path()
      hole.moveTo(-a, -b).lineTo(-a, b).lineTo(a, b).lineTo(a, -b).closePath()
      profile.holes.push(hole)
      const g = new T.ExtrudeGeometry(profile, { depth: x, bevelEnabled: false })
        .translate(0, 0, -x / 2)
        .rotateY(Math.PI / 2)
      const { position, uv } = g.attributes
      for (let i = g.groups[1].start; i < position.count; i++)
        uv.setXY(i, position.getX(i) * 3, uv.getX(i) / y)
      mesh(root, leanEnds(p, g), [finish('cut'), mat])
    } else if (type === 'lumber' && p.cuts!.some((c) => c.kind !== 'hole')) {
      mesh(root, sawnTimber(p)!, [mat, finish(p.material === 'birch-ply' ? 'laminate' : 'endgrain')])
    } else if (type === 'lumber') {
      const end = finish(p.material === 'birch-ply' ? 'laminate' : 'endgrain')
      const side = p.material === 'birch-ply' ? end : mat
      const stock = box(x, y, z, [end, end, mat, mat, side, side])
      const { uv, position } = stock.geometry.attributes
      for (const group of stock.geometry.groups.slice(2))
        for (let i = group.start; i < group.start + group.count; i++)
          uv.setXY(i, position.getX(i) / 1.5, uv.getY(i) * (group.materialIndex! < 4 ? z : y) * 3)
    } else if (type === 'pillow-block') {
      const h = Number(p.params.boreMm) * 0.0005
      box(x, y * 0.27, z, mat, 0, -y * 0.49)
      ring(root, y * 0.47, h, x, mat)
    } else if (type === 'hinge-leaf') {
      box(x, y, z, mat, 0, 0, z / 2)
      const bore = Number(p.params.pinDiameterMm) * 0.0005
      ring(root, bore + y, bore, x, mat)
    } else if (type === 'hand-pump') {
      box(x, y * 0.33, z, finish('casing'), 0, -y / 3)
      ring(root, z * 0.37, 0, x * 0.72, finish('ochre'), -x * 0.1)
      box(x * 0.24, y * 0.8, z * 0.92, finish('steel-304'), x * 0.36)
      box(x * 0.78, 0.014, 0.014, finish('casing'), 0, y * 0.44)
    } else if (type === 'hydraulic-slide') {
      box(x, y, z, mat)
      box(x, y * 0.18, z * 0.6, finish('chrome'), 0, y * 0.42)
      for (const sign of [-1, 1]) box(y, y * 1.12, z * 1.12, finish('ochre'), (sign * (x - y)) / 2)
    } else box(x, y, z, mat)
    if (type === 'battery') {
      box(x * 1.04, y * 0.12, z * 1.04, finish('ochre'), 0, y * 0.43)
      for (let i = -3; i <= 3; i++) box(x * 0.04, y * 0.76, z * 1.03, finish('casing'), i * x * 0.13)
    }
    if (type === 'toggle-switch') ring(root, 0.004, 0, 0.03, finish('ochre')).rotation.z = 1.2
    if (type === 'solar-panel') box(x * 0.98, y * 0.1, z * 0.98, finish('solar'), 0, y / 2)
    if (type === 'air-space') {
      mat.transparent = true
      mat.opacity = 0.09
      mat.depthWrite = false
    }
  } else {
    const { radius: r, innerRadius: h, length: w } = s
    if (type === 'tire') {
      tire(root, finish, r, h, w, splitRim)
    } else if (type === 'rim-half') {
      const t = Number(p.params.thicknessMm) / 1000
      ring(root, r, Math.max(h, r - t), w, mat, w / 2)
      if (r - t > h) ring(root, r - t, h, t, mat, t / 2)
      ring(root, h + t, h, w, mat, w / 2)
    } else if (type === 'wind-rotor') {
      const bore = Number(p.params.boreMm) * 0.0005
      ring(root, Math.max(r * 0.13, bore * 1.3), bore, w, finish('steel-4130'))
      for (let i = 0; i < Number(p.params.blades); i++) {
        const a = (i * 2 * Math.PI) / Number(p.params.blades)
        const blade = box(w * 0.2, r * 0.92, w * 1.38, mat, 0, r * 0.54 * Math.cos(a), r * 0.54 * Math.sin(a))
        blade.rotation.x = a
        blade.rotation.y = 0.4
      }
    } else if (type === 'coil-spring') {
      const points = Array.from(
        { length: 201 },
        (_, i) => new T.Vector3(w * (i / 200 - 0.5), r * Math.cos(i * 0.25), r * Math.sin(i * 0.25)),
      )
      mesh(
        root,
        new T.TubeGeometry(new T.CatmullRomCurve3(points), 200, Number(p.params.wireDiameterMm) * 0.0005, 8),
        mat,
      )
    } else if (p.fastener) {
      const hardware = bolt(root, finish, p.fastener, w * 0.55)
      hardware.rotation.y = Math.PI
      hardware.position.x = -w / 2
    } else {
      if (type === 'round-tube' || type === 'shaft') leanEnds(p, ring(root, r, h, w, [finish('cut'), mat]).geometry)
      else if (type === 'copper-wire') ring(root, r, h, w, [mat, finish('red')])
      else ring(root, r, h, w, mat)
      if (type === 'spur-gear') {
        const n = Number(p.params.teeth),
          tooth = new T.BoxGeometry(w, (r * 3.6) / n, (r * 3) / n)
        for (let i = 0; i < n; i++) {
          const a = (i * 2 * Math.PI) / n
          mesh(root, tooth, mat, 0, r * Math.cos(a), r * Math.sin(a)).rotation.x = a
        }
      }
      if (type === 'dc-motor' || type === 'dc-generator') {
        for (let i = -3; i <= 3; i++)
          ring(root, r * 1.05, r * 0.98, w * 0.04, finish('steel-304'), i * w * 0.11)
        ring(root, Number(p.params.shaftMm) * 0.0005, 0, 0.03, finish('steel-304'), w * 0.5 + 0.015)
      }
    }
  }
  for (const port of p.ports)
    if (port.kind.startsWith('wire-')) {
      const terminal = ring(root, 0.004, 0, 0.009, finish(type === 'battery' ? 'lead' : 'copper'), 0, 12)
      const normal = new T.Vector3(...port.normal)
      terminal.position.fromArray(port.position).addScaledVector(normal, 0.0045)
      terminal.quaternion.setFromUnitVectors(axis, normal)
    }
  return root
}
