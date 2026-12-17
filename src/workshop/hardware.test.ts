import R from '@dimforge/rapier3d-compat'
import { Trial } from './trial'
import * as T from 'three'
import { afterAll, expect, it, vi } from 'vitest'
import * as E from '../engineering'
import { presets, stock } from './design'
import { clearMeshes, WorkshopMaterials } from './materials'
import { part } from './parts'
import { hardware } from './hardware'
import { drill } from './tools'

function pixelsOf(texture: T.Texture) {
  return (texture as T.DataTexture).image.data as Uint8Array
}

const cache = new WorkshopMaterials()
afterAll(() => cache.dispose())

function rig(assembly: E.Assembly) {
  const c = E.compileAssembly(assembly)
  const model = new T.Group()
  const parts = new Map<string, T.Group>()
  for (const p of c.parts) {
    const g = new T.Group()
    g.position.fromArray(p.pose.position)
    g.quaternion.fromArray(p.pose.quaternion)
    parts.set(p.path, g)
    model.add(g)
  }
  const update = hardware(model, c, parts, cache.palette())
  return { c, model, parts, update }
}

it('shares deterministic PBR maps across parts without sharing selection or double disposing', () => {
  const materials = new WorkshopMaterials()
  const first = materials.palette(),
    second = materials.palette()
  const a = first('al-6061-t6'),
    b = second('al-6061-t6')
  expect(first('al-6061-t6')).toBe(a)
  expect(a.map).toBe(second('al-7075-t6').map)
  a.emissive.set(0xff0000)
  expect(b.emissive.getHex()).toBe(0)
  expect(a.map!.colorSpace).toBe(T.SRGBColorSpace)
  expect(a.normalMap!.colorSpace).toBe(T.NoColorSpace)
  expect(a.roughnessMap).toBe(a.metalnessMap)
  const maps = [a.map!, a.normalMap!, a.roughnessMap!]
  const disposed = maps.map((t) => vi.spyOn(t, 'dispose'))
  const model = new T.Group()
  const geom = new T.BoxGeometry()
  const release = vi.spyOn(geom, 'dispose')
  const releaseMaterial = vi.spyOn(a, 'dispose')
  model.add(new T.Mesh(geom, [a, b]), new T.Mesh(geom, a))
  clearMeshes(model)
  expect(model.children).toHaveLength(0)
  expect(release).toHaveBeenCalledOnce()
  expect(releaseMaterial).toHaveBeenCalledOnce()
  for (const spy of disposed) expect(spy).not.toHaveBeenCalled()
  materials.dispose()
  materials.dispose()
  for (const spy of disposed) expect(spy).toHaveBeenCalledOnce()
  const next = cache.palette()('al-6061-t6')
  expect(next.map).not.toBe(a.map)
  const original = pixelsOf(a.map!)
  expect(pixelsOf(next.map!).every((byte, i) => byte === original[i])).toBe(true)
  next.dispose()
})

it('builds finite geometry and maps for every stock material and part', () => {
  for (const id of E.MATERIAL_IDS) {
    const m = cache.palette()(id)
    for (const texture of [m.map!, m.roughnessMap!, m.normalMap!, m.metalnessMap!]) {
      expect(texture).toBeInstanceOf(T.DataTexture)
      const pixels = pixelsOf(texture)
      expect(pixels.some((byte, i) => byte !== pixels[i % 4])).toBe(true)
    }
    m.dispose()
  }
  for (const type of E.partTypes()) {
    const g = part(stock(type), cache.palette())
    const bounds = new T.Box3().setFromObject(g)
    expect(bounds.isEmpty(), type).toBe(false)
    expect(bounds.getSize(new T.Vector3()).length(), type).toBeGreaterThan(0)
    g.traverse((o) => {
      if (o instanceof T.Mesh)
        for (const name of ['position', 'normal', 'uv'])
          expect(o.geometry.attributes[name].array.every(Number.isFinite), type + ' ' + name).toBe(true)
    })
    clearMeshes(g)
  }
})

it('keeps drilled bores open to rays and distinguishes face, plies and dark walls', () => {
  const a = presets['Trail buggy']()
  const plate = a.nodes.find((n) => n.id === 'bed') as E.PartNode
  const drilled = drill(a, plate, 100, 50, 20)
  const g = part(E.compileAssembly(drilled).byPath.get('bed')!.spec, cache.palette())
  g.updateMatrixWorld()
  const cast = (x: number) =>
    new T.Raycaster(new T.Vector3(x, 1, 0.05), new T.Vector3(0, -1, 0)).intersectObject(g)
  expect(cast(0.1)).toHaveLength(0)
  expect(cast(0.12)[0].face?.materialIndex).toBe(0)
  const wall = new T.Raycaster(new T.Vector3(0.1, 0, 0.05), new T.Vector3(1, 0, 0)).intersectObject(g)
  expect(wall[0].distance).toBeCloseTo(0.01, 5)
  expect(wall[0].face?.materialIndex).toBe(2)
  const materials = (g.children[0] as T.Mesh<T.BufferGeometry, T.Material[]>).material
  expect(materials.map((m) => m.name)).toEqual(['birch-ply', 'laminate', 'bore'])
  clearMeshes(g)
})

it('seats the real stud on a rotated lap joint, respects pitch and removes disconnected hardware', () => {
  const assembly = presets['Bolted plates']()
  const { model, c, parts } = rig(assembly)
  const link = c.connections[0]
  const group = model.getObjectByName(link.id)!
  const bolt = group.getObjectByName('bolt')!
  const stud = bolt.getObjectByName('stud') as T.Mesh<T.CylinderGeometry>
  stud.geometry.computeBoundingBox()
  const size = stud.geometry.boundingBox!.getSize(new T.Vector3())
  expect(size.x).toBeCloseTo(0.025, 6)
  expect(size.y).toBeCloseTo(0.008, 6)
  const vertices = stud.geometry.attributes.position
  // Measure the axial distance between successive radial peaks.
  const peaks: number[] = []
  const stride = stud.geometry.parameters.radialSegments + 1
  for (let i = 2 * stride; i < stud.geometry.parameters.heightSegments * stride; i += stride) {
    const z = vertices.getZ(i)
    if (z > vertices.getZ(i - stride) && z > vertices.getZ(i + stride)) peaks.push(vertices.getX(i))
  }
  expect(peaks[0] - peaks[1]).toBeCloseTo(link.source.fastener!.bolt.fastener!.pitchMm / 1000, 4)
  expect(bolt.children.filter((o) => o.name === 'washer')).toHaveLength(2)
  for (const name of ['head', 'locknut', 'nylon']) expect(bolt.getObjectByName(name)).toBeDefined()
  const port = E.worldPort(c.byPath.get(link.a.part)!, link.a.port)
  expect(bolt.getWorldPosition(new T.Vector3()).distanceTo(new T.Vector3(...port.position))).toBeCloseTo(
    0.002 + 0.18 * 0.008,
    6,
  )
  expect(parts.get(link.a.part)!.children).toHaveLength(0)
  const detached = rig(E.disconnect(assembly, link.id))
  expect(detached.model.getObjectByName('bolt')).toBeUndefined()
  clearMeshes(model)
  clearMeshes(detached.model)
})

it('resolves nested kit paths and counts every fastener in a pattern', () => {
  const kit = E.addNode(E.emptyAssembly('kit'), E.subAssemblyNode('tower', presets['Wind tower']()))
  const { c, model } = rig(kit)
  for (const l of c.connections) {
    const f = l.source.fastener
    if (!f) continue
    const bolts = model.getObjectByName(l.id)!.children
    expect(bolts).toHaveLength(f.count)
    if (f.count > 1) expect(bolts[0].position.distanceTo(bolts[1].position)).toBeCloseTo(f.spacingM!, 6)
  }
  expect(model.getObjectByName('flange')).toBeDefined()
  expect(model.getObjectByName('zerk')).toBeDefined()
  clearMeshes(model)
})

it('places hitch and slide hardware on their respective moving members', () => {
  for (const [name, target, feature] of [
    ['Bush trailer', 'tongue', 'pin'],
    ['Lift truck', 'carrier', 'bracket'],
  ] as const) {
    const { model, parts, update } = rig(presets[name]())
    const fitting = model.getObjectByName(feature)!
    const before = fitting.getWorldPosition(new T.Vector3())
    const ram = model.getObjectByName('ram')
    const extension = ram?.scale.x ?? 0
    parts.get(target)!.position.y += 0.25
    update()
    if (name === 'Lift truck') {
      expect(ram!.scale.x - extension).toBeCloseTo(0.25, 6)
      const base = () => ram!.localToWorld(new T.Vector3(-0.5, 0, 0))
      const beforeFlip = base()
      parts.get(target)!.rotateY(Math.PI)
      update()
      expect(base().distanceTo(beforeFlip)).toBeLessThan(1e-6)
    }
    expect(fitting.getWorldPosition(new T.Vector3()).y - before.y).toBeCloseTo(0.25)
    clearMeshes(model)
  }
})

function ringCentre(tube: T.Mesh<T.TubeGeometry>, i: number) {
  const { radialSegments } = tube.geometry.parameters
  const { position } = tube.geometry.attributes
  const v = new T.Vector3()
  for (let j = 0; j < radialSegments; j++)
    v.add(new T.Vector3().fromBufferAttribute(position, i * (radialSegments + 1) + j))
  return tube.localToWorld(v.divideScalar(radialSegments))
}

for (const kind of ['hose', 'wire'] as const)
  it('keeps the ' + kind + ' attached through moving, vertical and coincident poses', () => {
    const { model, c, parts, update } = rig(presets['Lift truck']())
    const link = c.connections.find((l) => l.behavior === kind)!
    const group = model.getObjectByName(link.id)!
    const tube = group.getObjectByName(kind) as T.Mesh<T.TubeGeometry>
    const geometry = tube.geometry
    const { position, normal } = geometry.attributes
    const { tubularSegments } = geometry.parameters
    const center = (i: number) => ringCentre(tube, i)
    const first = parts.get(link.a.part)!,
      second = parts.get(link.b.part)!
    const port = (e: E.FlatEnd) => E.worldPort(c.byPath.get(e.part)!, e.port).port
    const a = port(link.a),
      b = port(link.b)
    const moving = new T.Group()
    model.add(moving)
    moving.add(second)
    model.position.set(8000, 145, -4500)
    model.rotation.set(0.14, 0.4, 0.25)
    moving.rotation.set(0.3, -0.4, 0.1)
    moving.position.set(0.4, 0.3, 0.25)
    update()
    const start = center(0),
      end = center(tubularSegments)
    const terminal = (node: T.Group, p: E.Port) => node.localToWorld(new T.Vector3(...p.position))
    expect(start.distanceTo(terminal(first, a))).toBeLessThan(1e-6)
    expect(end.distanceTo(terminal(second, b))).toBeLessThan(1e-6)
    expect(group.getObjectByName(kind === 'hose' ? 'clamp' : 'lug')).toBeDefined()
    expect(group.getObjectByName('tie')).toBeDefined()
    const move = (offset: T.Vector3) => {
      moving.position.add(
        model.worldToLocal(start.clone().add(offset)).sub(model.worldToLocal(terminal(second, b))),
      )
      update()
      expect(tube.geometry).toBe(geometry)
      expect(geometry.attributes.position).toBe(position)
      expect(position.array.every(Number.isFinite)).toBe(true)
      expect(normal.array.every(Number.isFinite)).toBe(true)
      expect(tubeDefects(tube)).toEqual({ collapsed: 0, inverted: 0 })
      expect(geometry.boundingBox!.containsPoint(new T.Vector3().fromBufferAttribute(position, 0))).toBe(true)
      expect(center(tubularSegments).distanceTo(start.clone().add(offset))).toBeLessThan(1e-6)
    }
    move(new T.Vector3(0.2, 0, 0))
    expect(center(tubularSegments / 2).y).toBeLessThan(
      (center(1).y + center(tubularSegments - 1).y) / 2 - 0.005,
    )
    move(new T.Vector3(0, 0.5, 0))
    move(new T.Vector3())
    clearMeshes(model)
  })

it('tracks a pump and breaker mounted on the moving lift in a field trial', async () => {
  await R.init()
  let assembly = presets['Lift truck']()
  for (const [node, port, y, z] of [
    ['pump', 'base', 0.162, 0.18],
    ['breaker', 'mount', 0.127, -0.18],
  ] as const) {
    for (const c of assembly.connections.filter(
      (c) => c.behavior === 'fixed' && (c.a.node === node || c.b.node === node),
    ))
      assembly = E.disconnect(assembly, c.id)
    assembly = E.setPose(assembly, node, E.pose([-1.38, y, z]))
    assembly = E.connect(assembly, {
      behavior: 'fixed',
      a: { node, port },
      b: { node: 'platform', port: 'top' },
    })
  }
  const { c, model, parts, update } = rig(assembly)
  const run = new Trial(E.createMachineRuntime(assembly), 'runway', {
    x: 8000,
    z: -4500,
    obstacles: [],
    sample: () => ({ bed: 8, top: 8 }),
  })
  try {
    const branch = new T.Group()
    model.add(branch)
    const moving = run.rig.of('carrier')
    for (const [path, g] of parts) if (run.rig.of(path) === moving) branch.add(g)
    for (let frame = 0; frame < 4; frame++) {
      for (let i = 0; i < 90; i++) run.tick({ power: false, steer: 0, pitch: 0, brake: false, valve: 1 })
      model.position.copy(run.body.translation())
      model.quaternion.copy(run.body.rotation())
      const inv = model.quaternion.clone().invert()
      branch.position.copy(moving.translation()).sub(model.position).applyQuaternion(inv)
      branch.quaternion.copy(moving.rotation()).premultiply(inv)
      model.position.x += run.field!.x
      model.position.z += run.field!.z
      update()
      for (const link of c.connections.filter((l) => l.behavior === 'hose' || l.behavior === 'wire')) {
        const tube = model.getObjectByName(link.id)!.getObjectByName(link.behavior) as T.Mesh<T.TubeGeometry>
        for (const [i, e] of [link.a, link.b].entries()) {
          const body = run.rig.of(e.part)
          const port = E.worldPort(c.byPath.get(e.part)!, e.port)
          const expected = new T.Vector3(...port.position)
            .applyQuaternion(new T.Quaternion().copy(body.rotation()))
            .add(body.translation())
          expected.x += run.field!.x
          expected.z += run.field!.z
          expect(
            ringCentre(tube, i * tube.geometry.parameters.tubularSegments).distanceTo(expected),
          ).toBeLessThan(1e-6)
        }
      }
    }
    expect(run.rig.lifts[0].stroke).toBeGreaterThan(0.2)
  } finally {
    run.dispose()
    clearMeshes(model)
  }
})

function tubeDefects(tube: T.Mesh<T.TubeGeometry>) {
  expect(tube.visible).toBe(true)
  const { position, normal } = tube.geometry.attributes
  const index = tube.geometry.getIndex()!
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  const outward = new T.Vector3(),
    n = new T.Vector3()
  let collapsed = 0,
    inverted = 0
  for (let i = 0; i < index.count; i += 3) {
    const x = index.getX(i),
      y = index.getX(i + 1),
      z = index.getX(i + 2)
    a.fromBufferAttribute(position, x)
    b.fromBufferAttribute(position, y).sub(a)
    c.fromBufferAttribute(position, z).sub(a)
    const face = b.cross(c)
    outward
      .fromBufferAttribute(normal, x)
      .add(n.fromBufferAttribute(normal, y))
      .add(n.fromBufferAttribute(normal, z))
    if (!(face.lengthSq() > 1e-24)) collapsed++
    else if (!(face.dot(outward) > 0)) inverted++
  }
  return { collapsed, inverted }
}

it('winds every run outwards with nonzero area across all workshop presets', () => {
  for (const [name, make] of Object.entries(presets)) {
    const { model, c } = rig(make())
    let collapsed = 0,
      inverted = 0
    for (const link of c.connections) {
      if (!['hose', 'wire', 'signal', 'belt', 'cable'].includes(link.behavior)) continue
      const tube = model.getObjectByName(link.id)!.getObjectByName(link.behavior) as T.Mesh<T.TubeGeometry>
      const defects = tubeDefects(tube)
      collapsed += defects.collapsed
      inverted += defects.inverted
    }
    expect.soft({ collapsed, inverted }, name).toEqual({ collapsed: 0, inverted: 0 })
    clearMeshes(model)
  }
})

it('keeps a sound wire when identical switch terminals coincide, separate and meet again', () => {
  const assembly = E.blueprint('Switches')
    .part('a', E.toggleSwitch())
    .part('b', E.toggleSwitch())
    .wire('a.in', 'b.in', 12, 0.1).assembly
  const { model, parts, update } = rig(assembly)
  const tube = model.getObjectByName('wire') as T.Mesh<T.TubeGeometry>
  for (const offset of [0, 0.00005, 0.0001, 0.15, 0]) {
    parts.get('b')!.position.x = offset
    update()
    expect(tubeDefects(tube)).toEqual({ collapsed: 0, inverted: 0 })
    expect(ringCentre(tube, 0).x).toBeCloseTo(-0.015, 6)
    expect(ringCentre(tube, tube.geometry.parameters.tubularSegments).x).toBeCloseTo(offset - 0.015, 6)
  }
  clearMeshes(model)
})

it('keeps the ram base on the mast throughout a lift with a reversed carriage', async () => {
  await R.init()
  const truck = presets['Lift truck']()
  const { position, quaternion } = truck.nodes.find((node) => node.id === 'carrier')!.pose
  const reversed = E.quatMul(quaternion, E.quatFromAxisAngle([0, 1, 0], Math.PI))
  const assembly = E.setPose(truck, 'carrier', E.pose(position, reversed))
  const { model, parts, update, c } = rig(assembly)
  const run = new Trial(E.createMachineRuntime(assembly), 'runway')
  try {
    const root = new T.Group(),
      branch = new T.Group()
    model.add(root, branch)
    for (const [path, g] of parts) (run.rig.of(path) === run.body ? root : branch).add(g)
    const mast = c.byPath.get('mast')!.spec.shape
    if (mast.kind !== 'box') throw Error('Expected a lift rail')
    const [length, height, width] = mast.size
    const base = new T.Vector3(-length / 2, height / 2 - width * 1.37, 0)
    const ram = model.getObjectByName('ram')!
    let maxError = 0
    for (let tick = 0; tick < 240; tick++) {
      run.tick({ power: false, steer: 0, pitch: 0, brake: false, valve: 1 })
      for (const [group, body] of [
        [root, run.body],
        [branch, run.rig.of('carrier')],
      ] as const) {
        group.position.copy(body.translation())
        group.quaternion.copy(body.rotation())
      }
      update()
      const end = ram.localToWorld(new T.Vector3(-0.5, 0, 0))
      maxError = Math.max(maxError, parts.get('mast')!.worldToLocal(end).distanceTo(base))
    }
    expect(run.rig.lifts[0].stroke).toBeGreaterThan(0.15)
    expect(maxError).toBeLessThan(0.001)
  } finally {
    run.dispose()
    clearMeshes(model)
  }
})

it('seats the winch motor heads above the plate and both locknuts below it', () => {
  const { c, model } = rig(presets['Cargo winch']())
  const joint = c.connections.find((l) => l.a.part === 'motor' && l.a.port === 'mount')!
  const bolts = model.getObjectByName(joint.id)!.children
  expect(bolts).toHaveLength(2)
  model.updateMatrixWorld()
  for (const bolt of bolts) {
    const bounds = (name: string) => new T.Box3().setFromObject(bolt.getObjectByName(name)!, true)
    expect(bounds('head').min.y).toBeGreaterThan(0.004)
    expect(bounds('locknut').max.y).toBeLessThan(-0.004)
  }
  clearMeshes(model)
})

it('keeps belt geometry stable while pulleys spin in place and rebuilds when a pulley moves', () => {
  const { c, model, parts, update } = rig(presets['Belt drill']())
  const belt = model.getObjectByName('belt') as T.Mesh
  const initial = belt.geometry
  const pulley = parts.get(c.connections.find((l) => l.behavior === 'belt')!.a.part)!
  pulley.rotateX(0.7)
  update()
  expect(belt.geometry).toBe(initial)
  pulley.position.y += 0.05
  update()
  expect(belt.geometry).not.toBe(initial)
  clearMeshes(model)
})

it('uses the whole depth on each side of a flush face joint', () => {
  const sheet = E.sheetPlate({ widthM: 0.12, heightM: 0.1, thicknessMm: 6, material: 'al-6061-t6' })
  const assembly = E.blueprint('Stack')
    .part('upper', sheet, [0, 0.006, 0])
    .part('lower', sheet)
    .bolt('upper.bottom', 'lower.top', E.hexBolt({ diameterMm: 8, lengthMm: 30, torqueNm: 12 })).assembly
  const { model } = rig(assembly)
  model.updateMatrixWorld()
  const washers = model.getObjectByName('bolt')!.children.filter((o) => o.name === 'washer')
  const [top, bottom] = washers.map((o) => new T.Box3().setFromObject(o, true))
  expect(top.min.y).toBeCloseTo(0.009, 6)
  expect(bottom.max.y).toBeCloseTo(-0.003, 6)
  clearMeshes(model)
})

it('keeps every locknut and nylon insert seated on its stud across all workshop presets', () => {
  let checked = 0
  for (const [name, make] of Object.entries(presets)) {
    const { c, model } = rig(make())
    for (const link of c.connections) {
      if (!link.source.fastener) continue
      const bolts = model.getObjectByName(link.id)!.children
      for (const bolt of bolts) {
        const stud = bolt.getObjectByName('stud') as T.Mesh
        const locknut = bolt.getObjectByName('locknut') as T.Mesh
        const nylon = bolt.getObjectByName('nylon') as T.Mesh
        const span = (m: T.Mesh) => {
          m.geometry.computeBoundingBox()
          return {
            min: m.geometry.boundingBox!.min.x + m.position.x,
            max: m.geometry.boundingBox!.max.x + m.position.x,
          }
        }
        const s = span(stud)
        const n = span(locknut)
        const y = span(nylon)
        expect(n.min, `${name} ${link.id} locknut min`).toBeGreaterThanOrEqual(s.min - 1e-6)
        expect(n.max, `${name} ${link.id} locknut max`).toBeLessThanOrEqual(s.max + 1e-6)
        expect(y.min, `${name} ${link.id} nylon min`).toBeGreaterThanOrEqual(s.min - 1e-6)
        checked++
      }
    }
    clearMeshes(model)
  }
  expect(checked).toBeGreaterThan(40)
})

it('bounds visual objects without changing the imported count of 100 bolts', () => {
  const doc = E.toDocument(presets['Bolted plates']())
  doc.assembly.connections[0].fastener!.count = 100
  const { c, model } = rig(E.deserializeAssembly(doc))
  expect(c.connections[0].source.fastener!.count).toBe(100)
  const joint = model.getObjectByName(c.connections[0].id)!
  let objects = 0
  joint.traverse(() => objects++)
  expect(objects).toBeLessThanOrEqual(1 + 24 * 8)
  expect(joint.children.length).toBeGreaterThan(0)
  clearMeshes(model)
})

it('physically threads starter shelter and cabin roof fasteners through both connected parts with exposed heads and locknuts', () => {
  const cases: readonly [string, E.Assembly, readonly string[], number][] = [
    ['Heated shelter', presets['Heated shelter'](), ['roof.hole-a~beam-south.top', 'roof.hole-b~beam-north.top'], 8],
    ['Cabin power', presets['Cabin power'](), ['cabin/roof.bottom~ceiling.outside'], 4],
  ]
  for (const [label, assembly, expectedIds, expectedBolts] of cases) {
    const c = E.compileAssembly(assembly)
    const model = new T.Group()
    const parts = new Map<string, T.Group>()
    const boxes = new Map<string, T.Box3>()
    for (const p of c.parts) {
      const g = part(p.spec, cache.palette())
      g.position.fromArray(p.pose.position)
      g.quaternion.fromArray(p.pose.quaternion)
      parts.set(p.path, g)
      model.add(g)
    }
    model.updateMatrixWorld(true)
    for (const [path, g] of parts) boxes.set(path, new T.Box3().setFromObject(g))
    hardware(model, c, parts, cache.palette())
    model.updateMatrixWorld(true)
    const found: string[] = []
    let bolts = 0
    for (const link of c.connections) {
      if (link.behavior !== 'fastened' || !expectedIds.includes(link.id)) continue
      found.push(link.id)
      const boxA = boxes.get(link.a.part)!
      const boxB = boxes.get(link.b.part)!
      const group = model.getObjectByName(link.id)!
      for (const bolt of group.children) {
        if (bolt.name !== 'bolt') continue
        bolts++
        const studBox = new T.Box3().setFromObject(bolt.getObjectByName('stud')!, true)
        expect(studBox.intersectsBox(boxA), `${label} ${link.id} stud hits ${link.a.part}`).toBe(true)
        expect(studBox.intersectsBox(boxB), `${label} ${link.id} stud hits ${link.b.part}`).toBe(true)
        for (const end of ['head', 'locknut'] as const) {
          const endBox = new T.Box3().setFromObject(bolt.getObjectByName(end)!, true)
          for (const [pName, pb] of boxes) {
            if (pName === 'air' || pName.endsWith('/air')) continue
            expect(endBox.intersectsBox(pb.clone().expandByScalar(-0.0005)), `${label} ${link.id} ${end} clear of ${pName}`).toBe(false)
          }
        }
      }
    }
    expect(found, label).toEqual(expectedIds)
    expect(bolts, label).toBe(expectedBolts)
    clearMeshes(model)
  }
})
