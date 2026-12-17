import { beltGeometry } from '../build/driveMesh'
import * as T from 'three'
import * as E from '../engineering'
import { axis, BOLT_NUT, BOLT_WASHER, bolt, mesh, ring } from './machining'
import type { Palette } from './materials'
import { runTube } from './runs'

type End = ReturnType<typeof E.worldPort> & { part: E.FlatPart; object: T.Group }
const depth = (p: E.Port) => (p.gripMm ?? p.thicknessMm ?? 0) / 1000

function faceThickness({ port, part }: End) {
  const shape = part.spec.shape
  const [x, y, z] = port.normal.map(Math.abs)
  return shape.kind === 'box'
    ? E.dot(shape.size, [x, y, z])
    : shape.length * x + 2 * shape.radius * Math.hypot(y, z)
}

function isInferredFace({ port }: End) {
  return port.kind === 'face' && port.gripMm == null && port.thicknessMm == null
}

// Face ports lie on the mating plane. Only infer a through-grip for stock
// the bolt stack can actually cross with room left for both washers and the
// locknut. A motor housing, pillow-block body, or mast behind a mounting
// face is not part of the bolt stack.
function gripStack(a: End, b: End, maxGrip: number): [number, number] {
  const inferA = isInferredFace(a)
  const inferB = isInferredFace(b)
  const expA = inferA ? 0 : depth(a.port)
  const expB = inferB ? 0 : depth(b.port)
  const budget = Math.max(0, maxGrip - expA - expB)
  if (!inferA && !inferB) return [expA, expB]
  if (inferA && !inferB) {
    const t = faceThickness(a)
    return [t <= budget ? t : 0, expB]
  }
  if (!inferA && inferB) {
    const t = faceThickness(b)
    return [expA, t <= budget ? t : 0]
  }
  const ta = faceThickness(a)
  const tb = faceThickness(b)
  if (ta + tb <= budget) return [ta, tb]
  if (ta < tb && ta <= budget) return [ta, 0]
  if (tb < ta && tb <= budget) return [0, tb]
  return [0, 0]
}

function fastening(root: T.Group, finish: Palette, f: E.Fastening, a: End, b: End) {
  const spec = f.bolt.fastener!
  const d = spec.diameterMm / 1000
  const length = spec.lengthMm / 1000
  const maxGrip = Math.max(0, length - (2 * BOLT_WASHER + BOLT_NUT) * d)
  const [headDepth, tailDepth] = gripStack(a, b, maxGrip)
  const grip = headDepth + tailDepth
  const side = E.dot(E.sub(a.position, b.position), a.normal)
  // Faces and rim holes sit on the mating plane. Ordinary holes sit at mid-depth.
  const sign = Math.abs(side) < 1e-8 ? -1 : Math.sign(side)
  const outward = new T.Vector3(...a.port.normal).multiplyScalar(sign)
  const seat = headDepth - (a.port.seatM ?? (a.port.kind === 'face' ? 0 : headDepth / 2))
  const along = new T.Vector3(...a.port.tangent)
  const across = new T.Vector3().crossVectors(outward, along)
  const spacing = f.spacingM ?? 4 * d
  // Centre a bounded pattern on the port. Engineering still uses
  // the full imported count for mass and strength.
  const count = Math.min(f.count, 24)
  const columns = count <= 2 ? count : Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / columns)
  const template = bolt(root, finish, spec, grip)
  for (let i = 0; i < count; i++) {
    const group = i === 0 ? template : template.clone()
    if (i) root.add(group)
    const row = Math.floor(i / columns)
    const width = Math.min(columns, count - row * columns)
    group.position
      .fromArray(a.port.position)
      .addScaledVector(outward, seat + 0.18 * d)
      .addScaledVector(along, spacing * ((i % columns) - (width - 1) / 2))
      .addScaledVector(across, spacing * (row - (rows - 1) / 2))
    group.quaternion.setFromUnitVectors(axis, outward)
  }
}

function zerk(root: T.Group, finish: Palette, radius: number, x: number) {
  const fitting = new T.Group()
  fitting.name = 'zerk'
  fitting.rotation.z = Math.PI / 2
  fitting.position.set(x, radius, 0)
  root.add(fitting)
  ring(fitting, 0.004, 0, 0.004, finish('steel-304'), 0.001, 6)
  ring(fitting, 0.002, 0, 0.005, finish('bronze'), 0.005, 10)
  mesh(fitting, new T.SphereGeometry(0.0028, 10, 6), finish('steel-304'), 0.008)
}

function pivot(root: T.Group, finish: Palette, a: End, b: End) {
  const shaft = b.port.kind === 'shaft'
  const d = (a.port.boreMm ?? a.port.boltDiameterMm ?? b.port.diameterMm ?? 12) / 1000
  const seat = new T.Group()
  root.add(seat)
  seat.position.fromArray(a.port.position)
  seat.quaternion.setFromUnitVectors(axis, new T.Vector3(...a.port.normal))
  const s = a.part.spec.shape
  const half = a.port.kind === 'bearing' ? (s.kind === 'box' ? s.size[0] : s.length) / 2 : depth(a.port) / 2
  const offset = E.dot(E.sub(b.position, a.position), a.normal)
  const left = shaft ? -half : Math.min(-half, offset - depth(b.port) / 2)
  const right = shaft ? half : Math.max(half, offset + depth(b.port) / 2)
  if (!shaft) ring(seat, d * 0.49, 0, right - left + d, finish('chrome'), (right + left) / 2).name = 'pin'
  for (const x of [left - d * 0.14, right + d * 0.14]) {
    ring(seat, d * 0.93, d * 0.49, d * 0.28, finish('bronze'), x).name = 'flange'
    ring(seat, d * 0.68, d * 0.48, d * 0.44, finish('steel-52100'), x)
  }
  zerk(seat, finish, d * 0.93, right + d * 0.14)
}

function carriage(root: T.Group, finish: Palette, a: End, b: End) {
  const rail = b.part.spec.shape
  const follower = a.part.spec.shape
  if (rail.kind !== 'box' || follower.kind !== 'box') return
  const guide = new T.Group()
  guide.position.fromArray(a.port.position)
  const along = new T.Vector3(...a.port.tangent)
  const down = new T.Vector3(...a.port.normal)
  guide.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(along, down, along.clone().cross(down)))
  root.add(guide)
  const w = rail.size[2],
    length = follower.size[0]
  const hydraulic = b.part.spec.type === 'hydraulic-slide' && b.port.id === 'track'
  const reach = hydraulic ? 1.42 : 0.74
  for (const sign of [-1, 1]) {
    mesh(
      guide,
      new T.BoxGeometry(length, w * reach, w * 0.18),
      finish('steel-4130'),
      0,
      w * (reach / 2 - 0.05),
      sign * w * 0.6,
    ).name = 'bracket'
    mesh(
      guide,
      new T.BoxGeometry(length * 0.94, w * 0.23, w * 0.06),
      finish('bronze'),
      0,
      w * 0.3,
      sign * w * 0.51,
    )
  }
  const port = new T.Group()
  port.rotation.x = Math.PI / 2
  guide.add(port)
  zerk(port, finish, w * 0.69, length * 0.31)
  port.position.y = w * 0.3
  if (!hydraulic) return
  // The ram sits behind the guide. Measure extension along the rail in
  // its own frame, so tilting the entire truck cannot change the stroke.
  const radius = Number(b.part.spec.params.boreMm) / 2000
  const y = w * 1.37
  mesh(guide, new T.BoxGeometry(w * 0.44, w * 0.35, w * 1.38), finish('steel-4130'), 0, y)
  const rod = mesh(
    guide,
    new T.CylinderGeometry(radius, radius, 1, 24).rotateZ(Math.PI / 2),
    finish('chrome'),
    0,
    y,
  )
  rod.name = 'ram'
  const collar = ring(guide, w * 0.55, radius, w * 0.8, finish('bronze'))
  collar.position.y = y
  const anchor = new T.Vector3()
  const railAxis = new T.Vector3(),
    slideAxis = new T.Vector3()
  const forward = guide.quaternion.clone()
  const reverse = forward
    .clone()
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI))
  return () => {
    anchor.fromArray(a.port.position)
    b.object.worldToLocal(a.object.localToWorld(anchor))
    // The prismatic joint accepts either carriage orientation. Use
    // current tangents so guide +X follows the rail during edits too.
    railAxis.fromArray(b.port.tangent).transformDirection(b.object.matrixWorld)
    slideAxis.copy(along).transformDirection(a.object.matrixWorld)
    guide.quaternion.copy(railAxis.dot(slideAxis) < 0 ? reverse : forward)
    const stroke = Math.max(0, anchor.x + rail.size[0] / 2)
    rod.visible = stroke > 0
    rod.scale.x = Math.max(1e-6, stroke)
    rod.position.x = -stroke / 2
    collar.position.x = -stroke + w * 0.4
  }
}

// Keep hardware out of selectable part subtrees. Each rigid detail is
// expressed in one part's local axes, while flexible runs use both current
// part matrices. This also follows gizmo edits and nested kit transforms.
export function hardware(
  model: T.Group,
  compiled: E.CompiledAssembly,
  parts: Map<string, T.Group>,
  finish: Palette,
) {
  const updates: (() => void)[] = []
  const inverse = new T.Matrix4()
  const up = new T.Vector3()
  function end(e: E.FlatEnd): End {
    const part = compiled.byPath.get(e.part)!
    return { ...E.worldPort(part, e.port), part, object: parts.get(e.part)! }
  }
  function local(matrix: T.Matrix4, e: End) {
    e.object.updateWorldMatrix(true, false)
    return matrix.multiplyMatrices(inverse, e.object.matrixWorld)
  }
  for (const link of compiled.connections) {
    const a = end(link.a),
      b = end(link.b)
    const group = new T.Group()
    group.name = link.id
    group.userData.connection = link.id
    let owner = a
    if (link.behavior === 'belt') {
      const path = beltGeometry(
        new T.Vector3(...a.position),
        new T.Vector3(...b.position),
        new T.Vector3(...a.normal),
        a.port.pitchRadiusM!,
        b.port.pitchRadiusM!,
      )
      if (path) {
        const belt = mesh(group, path, finish('natural-rubber'))
        belt.name = 'belt'
        const matA = new T.Matrix4(),
          matB = new T.Matrix4(),
          prevPosA = new T.Vector3(...a.position),
          prevPosB = new T.Vector3(...b.position),
          prevNormA = new T.Vector3(...a.normal),
          posA = new T.Vector3(),
          posB = new T.Vector3(),
          normA = new T.Vector3()
        updates.push(() => {
          local(matA, a)
          local(matB, b)
          posA.fromArray(a.port.position).applyMatrix4(matA)
          posB.fromArray(b.port.position).applyMatrix4(matB)
          normA.fromArray(a.port.normal).transformDirection(matA)
          if (
            posA.distanceToSquared(prevPosA) <= 1e-12 &&
            posB.distanceToSquared(prevPosB) <= 1e-12 &&
            normA.distanceToSquared(prevNormA) <= 1e-12
          )
            return
          prevPosA.copy(posA)
          prevPosB.copy(posB)
          prevNormA.copy(normA)
          const next = beltGeometry(posA, posB, normA, a.port.pitchRadiusM!, b.port.pitchRadiusM!)
          if (next) {
            belt.geometry.dispose()
            belt.geometry = next
            belt.visible = true
          } else belt.visible = false
        })
        model.add(group)
        continue
      }
    }
    if (['wire', 'signal', 'hose', 'belt', 'cable'].includes(link.behavior)) {
      const update = runTube(group, link, finish, a.port, b.port)
      const first = new T.Matrix4(),
        second = new T.Matrix4()
      updates.push(() => update(local(first, a), local(second, b), up))
      model.add(group)
      continue
    }
    if (link.source.fastener) fastening(group, finish, link.source.fastener, a, b)
    else if (link.behavior === 'slider' && a.port.kind === 'face') {
      const rail = (e: End) =>
        (e.part.spec.type === 'linear-rail' || e.part.spec.type === 'hydraulic-slide') && e.port.id === 'track'
      const swap = rail(a) && !rail(b)
      owner = swap ? b : a
      const extend = carriage(group, finish, swap ? b : a, swap ? a : b)
      if (extend) updates.push(extend)
    } else if (
      link.behavior === 'hinge' ||
      link.behavior === 'slider' ||
      (link.behavior === 'fixed' && (a.port.kind === 'bearing' || b.port.kind === 'bearing'))
    ) {
      owner = a.port.kind === 'shaft' || b.port.kind === 'bearing' ? b : a
      pivot(group, finish, owner, owner === a ? b : a)
    } else if (
      link.behavior === 'fixed' &&
      a.port.kind === 'face' &&
      b.port.kind === 'face' &&
      a.part.spec.material.startsWith('steel-') &&
      b.part.spec.material.startsWith('steel-')
    ) {
      // Only put a seam on an actual mating surface. Follow the smaller
      // face's outline instead of placing a stock weld at every port.
      if (
        Math.abs(E.dot(E.sub(a.position, b.position), a.normal)) > 0.00025 ||
        E.dot(a.normal, b.normal) > -0.999
      )
        continue
      owner = (a.port.areaM2 ?? Infinity) <= (b.port.areaM2 ?? Infinity) ? a : b
      const shape = owner.part.spec.shape
      const port = owner.port
      if (shape.kind === 'cylinder' && Math.abs(port.normal[0]) === 1) {
        const weld = mesh(
          group,
          new T.TorusGeometry(shape.radius, 0.002, 6, 40),
          finish('heat'),
          ...port.position,
        )
        weld.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), new T.Vector3(...port.normal))
      } else if (shape.kind === 'box') {
        const edges = shape.size.map((_, i) => i).filter((i) => !port.normal[i])
        if (edges.length !== 2) continue
        for (const i of edges) {
          const j = edges[0] === i ? edges[1] : edges[0]
          const dir = new T.Vector3().setComponent(i, 1)
          for (const sign of [-1, 1]) {
            const weld = mesh(
              group,
              new T.CylinderGeometry(0.002, 0.002, shape.size[i], 8),
              finish('heat'),
              ...port.position,
            )
            weld.position.setComponent(j, port.position[j] + (sign * shape.size[j]) / 2)
            weld.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir)
          }
        }
      } else continue
    } else continue
    model.add(group)
    group.matrixAutoUpdate = false
    updates.push(() => {
      local(group.matrix, owner)
      group.matrixWorldNeedsUpdate = true
    })
  }
  function update() {
    model.updateWorldMatrix(true, false)
    inverse.copy(model.matrixWorld).invert()
    up.set(0, 1, 0).transformDirection(inverse)
    for (const pose of updates) pose()
  }
  update()
  return update
}
