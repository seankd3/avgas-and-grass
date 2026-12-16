import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import * as E from '../engineering'

function finish(color: number, metalness = 0.25, roughness = 0.58) {
  return new T.MeshStandardMaterial({ color, metalness, roughness })
}
export function mesh(parent: T.Object3D, g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) {
  const a = new T.Mesh(g, m)
  a.position.set(x, y, z)
  a.castShadow = true
  a.receiveShadow = true
  parent.add(a)
  return a
}
function ring(parent: T.Object3D, r: number, h: number, w: number, m: T.Material, x = 0, n = 48) {
  const a = new T.Shape()
  a.moveTo(r, 0)
  for (let i = 1; i <= n; i++)
    a.lineTo(r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n))
  if (h > 0) {
    const inner = new T.Path()
    inner.absarc(0, 0, h, 0, 2 * Math.PI, true)
    a.holes.push(inner)
  }
  const bevel = Math.min(w * 0.08, (r - h) * 0.18)
  const g = new T.ExtrudeGeometry(a, {
    depth: w - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  })
  g.translate(0, 0, bevel - w / 2).rotateY(Math.PI / 2)
  return mesh(parent, g, m, x)
}
export function bolt(
  parent: T.Object3D,
  point: E.Vec3,
  normal: E.Vec3,
  bolt: E.FastenerSpec,
  seat: number,
  grip: number,
) {
  const group = new T.Group()
  group.position.fromArray(point).addScaledVector(new T.Vector3(...normal), seat)
  group.quaternion.setFromUnitVectors(new T.Vector3(1, 0, 0), new T.Vector3(...normal))
  parent.add(group)
  const d = bolt.diameterMm * 0.001,
    l = bolt.lengthMm * 0.001
  const m = finish(bolt.overTorqued ? 0xb63a20 : 0xd8c397, 0.74, 0.3)
  ring(group, d * 0.89, 0, d * 0.65, m, d * 0.33, 6)
  ring(group, d * 0.49, 0, l, m, -l * 0.5)
  ring(group, d * 1.08, d * 0.5, d * 0.18, m, -grip - d * 0.09)
  ring(group, d * 0.88, d * 0.5, d * 0.8, m, -grip - d * 0.58, 6)
  for (let i = grip + d; i < l; i += Math.max(bolt.pitchMm * 0.001, l / 42))
    ring(group, d * 0.505, d * 0.46, d * 0.05, m, -i, 18)
}

export function part(p: E.PartSpec) {
  const root = new T.Group(),
    { type, shape: s } = p
  const dark = finish(0x1a2123, 0.4),
    silver = finish(0xc6d1cc, 0.79, 0.35),
    amber = finish(0xb27636, 0.3, 0.36)
  const wood = E.material(p.material).family === 'wood'
  const mat = wood
    ? finish(0xb37642, 0)
    : p.electrical
      ? dark
      : p.material === 'copper'
        ? finish(0xb45a2e, 0.72)
        : silver
  const box = (x: number, y: number, z: number, m: T.Material, a = 0, b = 0, c = 0) =>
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
      mesh(
        root,
        new T.ExtrudeGeometry(shape, { depth: y, bevelEnabled: false })
          .translate(0, 0, -y / 2)
          .rotateX(-Math.PI / 2),
        wood ? amber : silver,
      )
    } else if (type === 'hinge-leaf') {
      box(x, y, z, mat, 0, 0, z / 2)
      const bore = Number(p.params.pinDiameterMm) * 0.0005
      ring(root, bore + y, bore, x, mat)
    } else if (type === 'hand-pump') {
      box(x, y * 0.33, z, dark, 0, -y / 3)
      ring(root, z * 0.37, 0, x * 0.72, amber, -x * 0.1)
      box(x * 0.24, y * 0.8, z * 0.92, silver, x * 0.36)
      box(x * 0.78, 0.014, 0.014, dark, 0, y * 0.44)
    } else if (type === 'hydraulic-slide') {
      box(x, y, z, dark)
      box(x, y * 0.18, z * 0.6, silver, 0, y * 0.42)
      for (const sign of [-1, 1]) box(y, y * 1.12, z * 1.12, amber, (sign * (x - y)) / 2)
    } else box(x, y, z, mat)
    if (type === 'battery') {
      box(x * 1.04, y * 0.12, z * 1.04, amber, 0, y * 0.43)
      for (let i = -3; i <= 3; i++) box(x * 0.04, y * 0.76, z * 1.03, dark, i * x * 0.13)
    }
    if (type === 'toggle-switch') ring(root, 0.004, 0, 0.03, amber).rotation.z = 1.2
    if (type === 'solar-panel') box(x * 0.98, y * 0.1, z * 0.98, finish(0x214260), 0, y / 2)
    if (type === 'air-space') {
      mat.transparent = true
      mat.opacity = 0.09
      mat.depthWrite = false
    }
  } else {
    const { radius: r, innerRadius: h, length: w } = s
    if (type === 'tire') {
      const rubber = finish(0x1e2223, 0.03, 0.86)
      ring(root, r * 0.94, h, w * 0.94, rubber)
      for (const d of [-1, 1]) {
        ring(root, r * 0.86, h, w * 0.04, rubber, d * w * 0.475)
        ring(root, r * 0.75, r * 0.73, w * 0.015, dark, d * w * 0.5)
        ring(root, h, h * 0.83, w * 0.08, silver, d * w * 0.445)
        ring(root, h * 0.83, 0, w * 0.08, dark, d * w * 0.38)
        ring(root, h * 0.44, 0, w * 0.12, amber, d * w * 0.45, 12)
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3
          ring(root, h * 0.07, 0, w * 0.07, silver, d * w * 0.515, 6)
            .position.setY(h * 0.31 * Math.sin(a))
            .setZ(h * 0.31 * Math.cos(a))
        }
        const tread = new T.BoxGeometry(w * 0.52, r * 0.09, r * 0.122)
        for (let i = 0; i < 36; i++) {
          const a = ((i + d * 0.14) * Math.PI) / 18
          const t = mesh(root, tread, rubber, w * 0.241 * d, r * 0.955 * Math.cos(a), r * 0.955 * Math.sin(a))
          t.rotation.order = 'XYZ'
          t.rotation.x = a
          t.rotation.y = d * 0.3
        }
      }
    } else if (type === 'wind-rotor') {
      ring(root, r * 0.13, 0.01, w, amber)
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
        silver,
      )
    } else if (p.fastener) {
      bolt(root, [w / 2, 0, 0], [1, 0, 0], p.fastener, 0, w * 0.55)
    } else {
      ring(root, r, h, w, mat)
      if (type === 'spur-gear') {
        const n = Number(p.params.teeth),
          tooth = new T.BoxGeometry(w, (r * 3.6) / n, (r * 3) / n)
        for (let i = 0; i < n; i++) {
          const a = (i * 2 * Math.PI) / n
          mesh(root, tooth, mat, 0, r * Math.cos(a), r * Math.sin(a)).rotation.x = a
        }
      }
      if (type === 'dc-motor' || type === 'dc-generator') {
        for (let i = -3; i <= 3; i++) ring(root, r * 1.05, r * 0.98, w * 0.04, silver, i * w * 0.11)
        ring(root, r * 0.18, 0, 0.03, silver, w * 0.5 + 0.015)
      }
    }
  }
  for (const port of p.ports)
    if (port.kind.startsWith('wire-'))
      mesh(
        root,
        new T.SphereGeometry(0.007, 12, 8),
        port.kind === 'wire-pos' ? finish(0xe45836) : silver,
        ...port.position,
      )
  return root
}
