import { expect, it } from 'vitest'
import * as E from '../engineering'
import { alternatives, boltFor, cluster, dock, findDock, link, linkBehavior, openPort, pullApart, rejoin } from './dock'
import { stock } from './design'

/** Carry a node to within a few millimetres and a few degrees of a pose, as a hand would. */
const near = (p: E.Pose): E.Pose => ({
  position: E.add(p.position, [0.008, 0.006, -0.005]),
  quaternion: E.quatNormalize(E.quatMul(E.quatFromAxisAngle([0.2, 1, 0.3], 0.15), p.quaternion)),
})

it('builds a running engine by carrying each part to its seat', () => {
  let a: E.Assembly = { name: 'Bench', nodes: [E.partNode('crankcase', E.crankcase({}))], connections: [], ports: [] }
  const order: [string, E.PartType, string, string][] = [
    ['crankshaft', 'crankshaft', 'crankcase', 'main'],
    ['flywheel', 'engine-flywheel', 'crankshaft', 'rear'],
    ['camshaft', 'camshaft', 'crankcase', 'cam'],
    ['magneto', 'magneto', 'crankcase', 'ignition'],
    ['rod', 'connecting-rod', 'crankshaft', 'pin-1'],
    ['piston', 'piston', 'rod', 'wrist'],
    ['barrel', 'cylinder-barrel', 'crankcase', 'deck-1'],
    ['head', 'cylinder-head', 'barrel', 'head'],
    ['plug', 'spark-plug', 'head', 'spark'],
    ['carb', 'carburettor', 'head', 'intake'],
  ]
  for (const [id, type, host, port] of order) {
    a = E.addNode(a, E.partNode(id, stock(type), E.pose([1, 1, 1])))
    const seat = E.resolvePort(a, { node: host, port })!
    const exact = E.fitOffset({ port: seat.port, ...E.portFrame(seat.partPose, seat.port) }, E.portOf(stock(type), 'seat')!)
    // Far away nothing pulls; close by, the seat does.
    expect(findDock(a, id, E.pose([1, 1, 1]), 0.05)).toBeUndefined()
    const d = findDock(a, id, near(exact), 0.05)!
    expect(d.target, id).toEqual({ node: host, port })
    expect(d.behavior).toBe('fixed')
    a = dock(a, d)
  }
  const rt = E.createMachineRuntime(a)
  expect(rt.compiled.issues).toEqual([])
  expect(rt.engineIssues).toEqual([])
  expect(rt.engines[0].cylinders[0].compresses).toBe(true)
})

it('brings a host onto a part already on the bench', () => {
  let a = E.addNode(E.emptyAssembly('Bench'), E.partNode('crank', E.crankshaft({}), E.pose([0.2, 0.1, 0])))
  a = E.addNode(a, E.partNode('case', E.crankcase({}), E.pose([0.5, 0.5, 0.5])))
  const journal = E.resolvePort(a, { node: 'crank', port: 'seat' })!
  const exact = E.hostOffset({ port: journal.port, ...E.portFrame(journal.partPose, journal.port) }, E.portOf(E.crankcase({}), 'main')!)
  const d = findDock(a, 'case', near(exact), 0.05)!
  expect(d).toMatchObject({ port: 'main', target: { node: 'crank', port: 'seat' } })
  expect(E.createMachineRuntime(dock(a, d)).engines[0].crank).toBe('crank')
})

it('bolts plates, seats shafts, meshes gears and lands faces flush', () => {
  const plate = E.sheetPlate({ widthM: 0.16, heightM: 0.06, thicknessMm: 4, material: 'al-6061-t6', holeMm: 8.5 })
  // Plate b carried so its first hole is a few millimetres from plate a's second.
  const turn = E.quatFromAxisAngle([0, 1, 0], 0.1)
  const target = E.add(E.portOf(plate, 'hole-2')!.position, [0.003, 0.0045, 0.002])
  const carried = E.pose(E.sub(target, E.rotate(turn, E.portOf(plate, 'hole-1')!.position)), turn)
  let a = E.blueprint('Lap').part('a', plate).part('b', plate, carried.position, carried.quaternion).assembly
  const bolted = findDock(a, 'b', carried, 0.03)!
  expect(bolted.behavior).toBe('fastened')
  expect(bolted.bolt!.fastener!.diameterMm).toBe(8)
  a = dock(a, bolted)
  expect(E.compileAssembly(a).issues.filter((i) => i.severity === 'error')).toEqual([])

  let set = E.blueprint('Set').part('motor', E.inductionMotor()).part('coil', E.inverterAlternator(), [0.255, 0.006, 0.004]).assembly
  const hub = findDock(set, 'coil', set.nodes[1].pose, 0.05)!
  expect(hub).toMatchObject({ port: 'hub', behavior: 'fixed', target: { node: 'motor', port: 'shaft' } })
  set = dock(set, hub)
  expect(E.compileAssembly(set).issues).toEqual([])

  const gear = E.spurGear({ teeth: 20, moduleMm: 2, faceWidthMm: 10, boreMm: 10 })
  const gears = E.blueprint('Gears').part('g1', gear).part('g2', gear, [0.002, 0.041, 0.003]).assembly
  const mesh = findDock(gears, 'g2', gears.nodes[1].pose, 0.01)!
  expect(mesh.behavior).toBe('gear')
  expect(E.gearMeshIssues(...(['g1', 'g2'].map((id) => {
    const r = E.resolvePort(dock(gears, mesh), { node: id, port: 'teeth' })!
    return { port: r.port, ...E.portFrame(r.partPose, r.port) }
  }) as [E.WorldPort, E.WorldPort])).filter((i) => i.severity === 'error')).toEqual([])
})

it('pulls a carried part off its joints, but lets faces slide and units move whole', () => {
  const kit = E.engineKit(E.engineDesign(140))
  const barrel = kit.nodes.find((n) => n.id === 'barrel-1')!
  const lifted = E.setPose(kit, 'barrel-1', E.pose(E.add(barrel.pose.position, [0, 0.01, 0]), barrel.pose.quaternion))
  const { assembly, detached } = pullApart(lifted, ['barrel-1'])
  expect(detached.map((c) => [c.a.node, c.b.node].sort().join('|')).sort()).toEqual(['barrel-1|crankcase', 'barrel-1|head-1'])
  expect(assembly.connections).toHaveLength(kit.connections.length - 2)
  // The whole engine is one rigid unit.
  expect(cluster(kit, 'barrel-1').sort()).toEqual(kit.nodes.map((n) => n.id).sort())

  const plate = E.sheetPlate({ widthM: 0.4, heightM: 0.4, thicknessMm: 10, material: 'al-6061-t6' })
  const box = E.blueprint('Slide').part('bed', plate).part('top', plate, [0, 0.01, 0]).join('top.bottom', 'bed.top', 'fixed').assembly
  const slid = E.setPose(box, 'top', E.pose([0.05, 0.01, 0.02]))
  expect(pullApart(slid, ['top']).detached).toEqual([])
  expect(pullApart(E.setPose(box, 'top', E.pose([0, 0.02, 0])), ['top']).detached).toHaveLength(1)
  // Sliding a face-joined part far past the host plate detaches it.
  expect(pullApart(E.setPose(box, 'top', E.pose([1.5, 0.01, 0])), ['top']).detached).toHaveLength(1)

  // Multiple parts can dock onto the same open mounting face.
  const deck = E.sheetPlate({ widthM: 1, heightM: 0.6, thicknessMm: 10, material: 'al-6061-t6' })
  let bench = E.blueprint('Deck')
    .part('bed', deck)
    .part('a', E.toggleSwitch(), [-0.15, 0.02, 0])
    .part('b', E.toggleSwitch(), [0.15, 0.02, 0]).assembly
  const d1 = findDock(bench, 'a', bench.nodes[1].pose, 0.05)!
  expect(d1.target).toEqual({ node: 'bed', port: 'top' })
  bench = dock(bench, d1)
  const d2 = findDock(bench, 'b', bench.nodes[2].pose, 0.05)!
  expect(d2.target).toEqual({ node: 'bed', port: 'top' })
  bench = dock(bench, d2)
  expect(E.compileAssembly(bench).issues).toEqual([])
  // Sliding a mounted part laterally across a thin plate must not flip it onto bed.bottom.
  const aPose = bench.nodes.find((n) => n.id === 'a')!.pose
  expect(findDock(bench, 'a', E.pose(E.add(aPose.position, [0.04, 0, 0]), aPose.quaternion), 0.05)).toBeUndefined()
  // Engine seat faces remain single-use, never open mounting faces.
  expect(openPort(E.portOf(E.cylinderBarrel({}), 'seat')!)).toBe(false)

  // Dragging a fixed flywheel axially off its crank journal detaches the joint.
  const fw = kit.nodes.find((n) => n.id === 'flywheel')!
  const pulledFw = E.setPose(kit, 'flywheel', E.pose(E.add(fw.pose.position, [-0.1, 0, 0]), fw.pose.quaternion))
  expect(pullApart(pulledFw, ['flywheel']).detached).toHaveLength(1)
})

it('strings wires, hoses and joints in place, and switches a joint between what fits', () => {
  let a = E.blueprint('Circuit')
    .part('cell', E.battery({ nominalV: 12, capacityAh: 20 }))
    .part('motor', E.dcMotor({ kvRpmPerV: 100, armatureOhm: 0.2, maxCurrentA: 40 }), [0.3, 0, 0]).assembly
  expect(linkBehavior(a, { node: 'cell', port: 'pos' }, { node: 'motor', port: 'pos' })).toBe('wire')
  a = link(a, { node: 'cell', port: 'pos' }, { node: 'motor', port: 'pos' })
  expect(a.connections[0].wire!.lengthM).toBeGreaterThan(0.15)
  // Electrical terminals allow parallel branches, but never duplicate the exact same wire.
  expect(linkBehavior(a, { node: 'cell', port: 'pos' }, { node: 'motor', port: 'pos' })).toBeUndefined()
  expect(linkBehavior(a, { node: 'cell', port: 'pos' }, { node: 'motor', port: 'neg' })).toBe('wire')

  const shafted = E.blueprint('Pivot')
    .part('block', E.pillowBlock({ boreMm: 20 }))
    .part('axle', E.shaft({ diameterMm: 20, lengthM: 0.2 }))
    .join('axle.mid', 'block.bore', 'fixed').assembly
  const joint = shafted.connections[0]
  expect(alternatives(shafted, joint)).toEqual(['fixed', 'hinge', 'slider'])
  expect(rejoin(shafted, joint.id, 'hinge').connections[0].behavior).toBe('hinge')
  expect(boltFor(E.portOf(E.sheetPlate({ widthM: 0.1, heightM: 0.1, thicknessMm: 6, material: 'al-6061-t6', holeMm: 6.8 }), 'hole-1')!, E.portOf(E.sheetPlate({ widthM: 0.1, heightM: 0.1, thicknessMm: 6, material: 'al-6061-t6', holeMm: 6.8 }), 'hole-1')!).params).toMatchObject({ diameterMm: 6.35, lengthMm: 25 })
})
