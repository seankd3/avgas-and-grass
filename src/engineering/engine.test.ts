import { describe, expect, it } from 'vitest'
import * as E from './index'

// 64 × 44 mm, an 80 mm rod: a 1990s 140 cc industrial single, and the same in an inline twin.
const design = (cylinders: 1 | 2): E.EngineDesign => ({
  cylinders,
  boreMm: 64,
  strokeMm: 44,
  rodMm: 80,
  compressionRatio: 8.5,
  shaftMm: 20,
  governorRpm: 3600,
})
const single = () => E.engineKit(design(1))
const twin = () => E.engineKit(design(2))

/** Rebuild one part with changed params; whatever is seated on it goes with its seats. */
function resize(a: E.Assembly, id: string, changes: E.PartParams): E.Assembly {
  const nodes = a.nodes.map((n) =>
    n.id === id && n.kind === 'part' ? { ...n, part: E.buildPart(n.part.type, { ...n.part.params, ...changes }) } : n,
  )
  return E.reseat({ ...a, nodes }, id)
}

/**
 * The bench: ignition on, hold the starter for `crankS`, then let it run to `seconds`, with the
 * brake set from `loadAt` on.
 */
function bench(a: E.Assembly, seconds: number, opts: { crankS?: number; loadNm?: number; loadAt?: number } = {}) {
  const rt = E.createMachineRuntime(a)
  const run = rt.state.engines[0]
  run.on = true
  const trace: E.EngineRun[] = []
  for (let t = 0; t < seconds - 1e-9; t += 0.05) {
    run.crank = t < (opts.crankS ?? 1.5)
    run.loadNm = t >= (opts.loadAt ?? Infinity) ? (opts.loadNm ?? 0) : 0
    rt.step(0.05)
    trace.push({ ...run })
  }
  return { rt, run, trace, engine: rt.engines[0] }
}
const peak = (trace: readonly E.EngineRun[]) => Math.max(...trace.map((r) => r.rpm))

describe('engine assembly', () => {
  it('finds a single and an inline twin with every seat filled and true', () => {
    for (const [a, n, cc] of [
      [single(), 1, 141.5],
      [twin(), 2, 283],
    ] as const) {
      const rt = E.createMachineRuntime(a)
      expect(rt.compiled.issues).toEqual([])
      expect(rt.engineIssues).toEqual([])
      const [engine] = rt.engines
      expect(engine.cylinders).toHaveLength(n)
      expect(engine.cylinders.every((c) => c.moves && c.compresses)).toBe(true)
      expect(engine.displacementCc).toBeCloseTo(cc, 0)
      for (const c of engine.cylinders) {
        expect(c.compressionRatio).toBeCloseTo(8.5, 1)
        expect(c.deckClearanceMm).toBeCloseTo(0.9, 1)
        expect(c.clearanceMm).toBeCloseTo(0.06, 6)
        expect(c.strikeRad).toBe(0)
      }
      expect(engine.governorRpm).toBe(3600)
    }
  })

  it('notes what is missing without refusing anything', () => {
    for (const [id, text] of [
      ['crankshaft', 'No crankshaft in the main bearing.'],
      ['flywheel', 'No flywheel on the crank.'],
      ['camshaft', 'No camshaft: the valves stay shut.'],
      ['magneto', 'No magneto: nothing fires the plugs.'],
      ['barrel-1', 'Cylinder 1 has no barrel.'],
      ['plug-1', 'Cylinder 1 has no spark plug.'],
      ['carb-1', 'Cylinder 1 has no carburettor.'],
      ['rod-1', 'Crank pin 1 has no connecting rod.'],
      ['piston-1', 'Cylinder 1 has no piston.'],
    ] as const) {
      const rt = E.createMachineRuntime(E.removeNode(single(), id))
      expect(rt.engineIssues, id).toContain(text)
      expect(rt.compiled.issues.filter((i) => i.severity === 'error'), id).toEqual([])
    }
    const off = single()
    const magneto = off.nodes.find((n) => n.id === 'magneto')!
    const moved = E.setPose(off, 'magneto', E.pose(E.add(magneto.pose.position, [0.003, 0, 0]), magneto.pose.quaternion))
    expect(E.createMachineRuntime(moved).engineIssues).toContain('The magneto sits 3.0 mm off the magneto pad.')
  })

  it('keeps fitted parts on their seats when a part changes size', () => {
    const longer = resize(single(), 'rod-1', { lengthMm: 90 })
    const rt = E.createMachineRuntime(longer)
    const wrist = E.worldPort(rt.compiled.byPath.get('rod-1')!, 'wrist').position
    expect(E.distance(E.worldPort(rt.compiled.byPath.get('piston-1')!, 'seat').position, wrist)).toBeLessThan(1e-12)
    const kit = single()
    const deckMm = Number((kit.nodes.find((n) => n.id === 'crankcase') as E.PartNode).part.params.deckMm)
    const taller = resize(kit, 'crankcase', { deckMm: 70 })
    const plug = E.createMachineRuntime(taller).compiled.byPath.get('plug-1')!.pose.position[1]
    expect(plug - E.compileAssembly(kit).byPath.get('plug-1')!.pose.position[1]).toBeCloseTo((70 - deckMm) / 1000, 12)
  })
})

describe('on the stand', () => {
  it('cranks on the starter, catches and governs at the magneto setting', () => {
    const { run, trace, rt } = bench(single(), 5)
    expect(trace[5].phase).toBe('cranking')
    expect(trace[5].rpm).toBeGreaterThan(100)
    expect(run.phase).toBe('running')
    expect(run.symptom).toBe('Running, governed')
    expect(run.rpm).toBeGreaterThan(3550)
    expect(run.rpm).toBeLessThan(3750)
    expect(rt.failures).toEqual([])
    const slow = bench(resize(single(), 'magneto', { governorRpm: 2400 }), 5).run
    expect(slow.rpm).toBeGreaterThan(2300)
    expect(slow.rpm).toBeLessThan(2520)
  })

  it('makes real torque under load, then lugs down and keeps turning through the clutch', () => {
    const { run, rt } = bench(single(), 9, { loadNm: 6, loadAt: 4 })
    expect(run.torqueNm).toBeGreaterThan(5.2)
    expect(run.torqueNm).toBeLessThan(6.8)
    expect(run.rpm).toBeGreaterThan(3300)
    expect(run.opening).toBeLessThan(1)
    run.loadNm = 14
    for (let t = 0; t < 6; t += 0.05) rt.step(0.05)
    expect(run.opening).toBe(1)
    expect(run.phase).toBe('running')
    expect(run.rpm).toBeLessThan(2500)
    // The lever caps the governor.
    run.loadNm = 4
    run.throttle = 0.3
    for (let t = 0; t < 6; t += 0.05) rt.step(0.05)
    expect(run.opening).toBeCloseTo(0.3, 9)
  })

  it('a twin fires on alternate turns and makes about twice the torque', () => {
    const one = bench(single(), 10, { loadNm: 20, loadAt: 4 })
    const two = bench(twin(), 10, { loadNm: 20, loadAt: 4 })
    expect(two.run.torqueNm / one.run.torqueNm).toBeGreaterThan(1.6)
    expect(two.run.flowLph / one.run.flowLph).toBeGreaterThan(1.6)
  })

  it('a piston too tall for its deck strikes the head and stops the crank there', () => {
    const { run, rt, trace, engine } = bench(resize(single(), 'rod-1', { lengthMm: 82 }), 3)
    expect(engine.cylinders[0].deckClearanceMm).toBeCloseTo(-1.1, 1)
    expect(engine.cylinders[0].strikeRad).toBeGreaterThan(0.1)
    expect(trace.some((r) => r.phase === 'struck')).toBe(true)
    expect(peak(trace)).toBeLessThan(700)
    expect(run.rpm).toBe(0)
    expect(run.struck).toBe(true)
    expect(run.symptom).toBe('Piston struck the head at top dead centre')
    // Stopped where the crown meets the head, short of top dead centre.
    expect(run.angle % (2 * Math.PI)).toBeCloseTo(2 * Math.PI - engine.cylinders[0].strikeRad, 6)
    expect(rt.failures.map((f) => f.cause).join()).toMatch(/struck the head: 1\.1 mm too tall/)
  })

  it('a tight piston drags, heats its barrel and seizes', () => {
    const { run, rt } = bench(resize(single(), 'piston-1', { diameterMm: 63.99 }), 120, { loadNm: 6, loadAt: 4 })
    expect(run.seized).toBe(true)
    expect(run.symptom).toBe('Seized in the bore')
    expect(run.rpm).toBe(0)
    expect(rt.failures.map((f) => f.cause).join()).toMatch(/seized in bore/)
    // A piston bigger than its bore will not turn at all.
    const jammed = bench(resize(single(), 'piston-1', { diameterMm: 64.1 }), 1)
    expect(jammed.run.seized).toBe(true)
    expect(peak(jammed.trace)).toBeLessThan(50)
  })

  it('a loose piston blows by: it runs, but weak', () => {
    const good = bench(single(), 10, { loadNm: 6, loadAt: 5 })
    const loose = bench(resize(single(), 'piston-1', { diameterMm: 63.7 }), 10, { loadNm: 6, loadAt: 5 })
    expect(loose.trace.some((r) => r.phase === 'running')).toBe(true)
    expect(loose.trace.some((r) => r.symptom === 'Low compression: blowing by the rings')).toBe(true)
    expect(loose.run.rpm).toBeLessThan(good.run.rpm - 800)
  })

  it('cranks without catching on a bad plug gap or a bad mixture, and says why', () => {
    for (const [id, changes, symptom] of [
      ['plug-1', { gapMm: 1.4 }, 'Cranking: no spark'],
      ['plug-1', { gapMm: 0.2 }, 'Cranking: no spark'],
      ['carb-1', { airFuelRatio: 9 }, 'Flooded: it won’t catch'],
      ['carb-1', { airFuelRatio: 19 }, 'Too lean: it won’t catch'],
    ] as const) {
      const { trace } = bench(resize(single(), id, changes), 7)
      expect(trace.every((r) => r.phase !== 'running'), symptom).toBe(true)
      expect(trace[25].symptom, symptom).toBe(symptom)
      expect(trace.at(-1)!.rpm, symptom).toBeLessThan(5)
    }
  })

  it('sputters near the edge of a good gap or mixture', () => {
    const good = bench(single(), 9, { loadNm: 6, loadAt: 4 })
    for (const [id, changes] of [
      ['plug-1', { gapMm: 1.1 }],
      ['carb-1', { airFuelRatio: 10.2 }],
    ] as const) {
      const { run, trace } = bench(resize(single(), id, changes), 9, { loadNm: 6, loadAt: 4 })
      expect(trace.some((r) => r.symptom === 'Misfiring')).toBe(true)
      expect(run.rpm).toBeLessThan(good.run.rpm - 400)
    }
  })

  it('a light flywheel runs lumpy; with none the crank stalls between compressions', () => {
    const light = bench(resize(single(), 'flywheel', { massKg: 1, radiusMm: 50 }), 6)
    expect(light.trace.some((r) => r.symptom === 'Running lumpy: the flywheel is too light')).toBe(true)
    const none = bench(E.removeNode(single(), 'flywheel'), 6)
    expect(none.run.phase).toBe('stalled')
    expect(none.run.rpm).toBe(0)
  })

  it('turns over free with nothing to compress, and spins nothing without a crank', () => {
    const empty = bench(E.removeNode(single(), 'piston-1'), 1)
    expect(empty.trace[10].symptom).toBe('Spinning free: nothing to compress')
    expect(empty.engine.displacementCc).toBe(0)
    const shut = bench(E.removeNode(single(), 'camshaft'), 1)
    expect(shut.trace[18].symptom).toBe('Cranking: the valves stay shut')
    const crankless = bench(E.removeNode(single(), 'crankshaft'), 1)
    expect(crankless.run.symptom).toBe('The starter spins nothing: there is no crankshaft')
  })

  it('burns its fuel, runs dry and stops', () => {
    const { run, rt } = bench(single(), 4)
    run.fuelL = 0.004
    const used = run.fuelUsedL
    run.loadNm = 6
    for (let t = 0; t < 60 && run.fuelL > 0; t += 0.05) rt.step(0.05)
    expect(run.fuelL).toBe(0)
    expect(run.fuelUsedL - used).toBeCloseTo(0.004, 9)
    for (let t = 0; t < 10; t += 0.05) rt.step(0.05)
    expect(run.phase).toBe('stalled')
    expect(run.rpm).toBe(0)
    expect(run.flowLph).toBe(0)
  })

  it('heats its barrel and head, adding to any other heat that step', () => {
    const { rt, run, engine } = bench(single(), 30, { loadNm: 6, loadAt: 4 })
    const [cyl] = engine.cylinders
    expect(rt.state.temp.get(cyl.head!)!).toBeGreaterThan(rt.state.temp.get(cyl.barrel!)!)
    expect(rt.state.temp.get(cyl.barrel!)!).toBeGreaterThan(20)
    expect(rt.state.temp.get('plug-1')).toBe(15)
    rt.state.heatIn.clear()
    rt.state.heatIn.set(cyl.head!, 1000)
    E.fire(rt.model, rt.state, 0, 0.002, E.defaultEnv())
    expect(run.phase).toBe('running')
    expect(rt.state.heatIn.get(cyl.head!)!).toBeGreaterThan(1000)
  })

  it('ignores a zero, negative or non-finite step', () => {
    const { rt, run } = bench(single(), 3)
    const before = { ...run }
    for (const dt of [0, -0.01, NaN, Infinity]) expect(E.fire(rt.model, rt.state, 0, dt, E.defaultEnv())).toBeUndefined()
    expect(run.fuelUsedL).toBe(before.fuelUsedL)
    E.turnCranks(rt.model, rt.state, NaN, rt.state.omega)
    rt.step(0)
    expect(run.angle).toBe(before.angle)
  })

  it('runs rich in thin air: the same torque takes more throttle', () => {
    const sea = bench(single(), 10, { loadNm: 4, loadAt: 4 })
    const high = E.createMachineRuntime(single(), { env: { pressurePa: 70000 } })
    const run = high.state.engines[0]
    run.on = true
    for (let t = 0; t < 10; t += 0.05) {
      run.crank = t < 1.5
      run.loadNm = t >= 4 ? 4 : 0
      high.step(0.05)
    }
    expect(sea.run.opening).toBeLessThan(0.9)
    expect(run.opening).toBeGreaterThan(sea.run.opening)
  })
})

describe('the cycle', () => {
  const spinning = () => {
    const rt = E.createMachineRuntime(single())
    const run = rt.state.engines[0]
    run.on = true
    const g = rt.model.groupOf.get('crankshaft')!
    const omega = (3000 * Math.PI) / 30
    rt.state.omega[g] = omega
    run.sensedRpm = 3000
    return { rt, run, omega }
  }
  const gas = (rt: E.MachineRuntime, angle: number, dt: number) => {
    rt.state.engines[0].angle = angle
    return E.fire(rt.model, rt.state, 0, dt, E.defaultEnv())!.torqueNm!
  }

  it('averages the pressure torque over the angle each step sweeps', () => {
    const { rt, omega } = spinning()
    // One step over a whole cycle is the mean of four quarter-cycle steps.
    const quarter = Math.PI / omega
    const whole = gas(rt, 0.3, 4 * quarter)
    const parts = [0, 1, 2, 3].map((k) => gas(rt, 0.3 + k * Math.PI, quarter))
    expect(whole).toBeCloseTo(parts.reduce((s, x) => s + x, 0) / 4, 1)
    expect(whole).toBeGreaterThan(5)
    // Just after firing TDC the charge drives hard; late on compression it pushes back.
    expect(gas(rt, 0.35, 1e-5)).toBeGreaterThan(8 * whole)
    expect(gas(rt, 4 * Math.PI - 0.5, 1e-5)).toBeLessThan(-whole)
  })

  it('draws the cycle from the slider-crank volume: a free cylinder only pumps air', () => {
    const { rt, run, omega } = spinning()
    run.on = false
    const motoring = gas(rt, 0.3, (4 * Math.PI) / omega)
    // Without a spark the cycle loses only its wall heat and the intake work.
    expect(motoring).toBeLessThan(0)
    expect(motoring).toBeGreaterThan(-2)
  })
})

describe('crank kinematics', () => {
  const posed = (engine: E.Engine, angle: number) => new Map(E.crankMotion(engine, angle).map((m) => [m.path, m.pose]))
  const portAt = (spec: E.PartSpec, pose: E.Pose, id: string) => E.transformPoint(pose, E.portOf(spec, id)!.position)

  it('keeps every rod on its pin and every piston on its wrist and in its bore', () => {
    const rt = E.createMachineRuntime(twin())
    const [engine] = rt.engines
    const spec = (path: string) => rt.compiled.byPath.get(path)!.spec
    for (let k = 0; k < 24; k++) {
      const angle = (k * Math.PI) / 6 + 0.1
      const at = posed(engine, angle)
      for (const cyl of engine.cylinders) {
        const pin = portAt(spec('crankshaft'), at.get('crankshaft')!, `pin-${cyl.index}`)
        expect(E.distance(portAt(spec(cyl.rod!), at.get(cyl.rod!)!, 'seat'), pin)).toBeLessThan(1e-9)
        const wrist = portAt(spec(cyl.rod!), at.get(cyl.rod!)!, 'wrist')
        expect(E.distance(portAt(spec(cyl.piston!), at.get(cyl.piston!)!, 'seat'), wrist)).toBeLessThan(1e-9)
        expect(E.length(E.reject(E.sub(wrist, cyl.pin), engine.up))).toBeLessThan(1e-9)
      }
    }
  })

  it('moves the piston one stroke between dead centres by the slider-crank law, cam at half speed', () => {
    const [engine] = E.createMachineRuntime(single()).engines
    const y = (angle: number) => E.dot(posed(engine, angle).get('piston-1')!.position, engine.up)
    const r = 0.022
    const L = 0.08
    expect(y(0) - y(Math.PI)).toBeCloseTo(2 * r, 12)
    expect(y(0) - y(Math.PI / 2)).toBeCloseTo(r + L - Math.sqrt(L * L - r * r), 12)
    expect(y(4 * Math.PI)).toBeCloseTo(y(0), 12)
    const cam = posed(engine, 2 * Math.PI).get('camshaft')!
    expect(Math.abs(E.twistAngle(cam.quaternion, engine.axis))).toBeCloseTo(Math.PI, 9)
  })

  it('turns the crank angle with the shaft while it runs', () => {
    const { rt, run } = bench(single(), 4)
    const before = run.angle
    rt.step(0.002)
    const turned = (run.angle - before + 4 * Math.PI) % (4 * Math.PI)
    expect(turned).toBeCloseTo((run.rpm * Math.PI) / 30 / 500, 2)
  })
})

describe('building engines', () => {
  it('puts a seat exactly on its host: faces opposed, journals coaxial, tangents agreed', () => {
    const host = E.crankcase({})
    const deck = E.portOf(host, 'deck-1')!
    const turn = E.pose([0.3, -0.2, 0.1], E.quatFromAxisAngle([0.3, 1, -0.4], 1.1))
    const seat = { port: deck, ...E.portFrame(turn, deck) }
    const barrel = E.cylinderBarrel({})
    const mine = E.portFrame(E.fitOffset(seat, E.portOf(barrel, 'seat')!), E.portOf(barrel, 'seat')!)
    expect(E.distance(mine.position, seat.position)).toBeLessThan(1e-12)
    expect(E.dot(mine.normal, seat.normal)).toBeCloseTo(-1, 12)
    expect(E.dot(mine.tangent, seat.tangent)).toBeCloseTo(1, 12)
    // And the other way round: a crankcase brought onto a crankshaft standing on the bench.
    const crank = E.crankshaft({})
    const journal = { port: E.portOf(crank, 'seat')!, ...E.portFrame(turn, E.portOf(crank, 'seat')!) }
    const main = E.portFrame(E.hostOffset(journal, E.portOf(host, 'main')!), E.portOf(host, 'main')!)
    expect(E.distance(main.position, journal.position)).toBeLessThan(1e-12)
    expect(E.dot(main.normal, journal.normal)).toBeCloseTo(1, 12)
  })

  it('sizes a part for the seat it goes on, and leaves its fit to the mechanic', () => {
    const a = E.engineKit(E.engineDesign(200, { shaftMm: 25 }))
    const host = (id: string) => (a.nodes.find((n) => n.id === id) as E.PartNode).part
    expect(E.suitedPart(a, 'connecting-rod', host('crankshaft')).params.bigEndMm).toBe(25)
    expect(E.suitedPart(a, 'crankshaft', host('crankcase')).params.shaftMm).toBe(25)
    expect(E.suitedPart(a, 'piston', host('rod-1'))).toBe(host('piston-1'))
  })

  it('opens a catalogue engine into parts in place, keeping its shaft and foot', () => {
    const before = E.blueprint('Set')
      .part('skid', E.sheetPlate({ widthM: 0.66, heightM: 0.38, thicknessMm: 24, material: 'birch-ply' }), [0, 0.012, 0])
      .part('engine', E.petrolEngine({ displacementCc: 196, shaftMm: 25, governorRpm: 3000 }), [-0.15, 0.159, 0])
      .part('alternator', E.inverterAlternator({ boreMm: 25 }), [0.12, 0.159, 0])
      .join('engine.shaft', 'alternator.hub', 'fixed')
      .join('engine.foot', 'skid.top', 'fixed').assembly
    const { assembly, ids } = E.openEngine(before, 'engine')
    expect(ids).toContain('crankshaft')
    expect(assembly.nodes.some((n) => n.id === 'engine')).toBe(false)
    const rt = E.createMachineRuntime(assembly)
    expect(rt.compiled.issues).toEqual([])
    expect(rt.engineIssues).toEqual([])
    expect(rt.engines[0].displacementCc).toBeCloseTo(196, -0.5)
    expect(rt.engines[0].governorRpm).toBe(3000)
    const shaft = E.worldPort(rt.compiled.byPath.get('crankshaft')!, 'shaft').position
    const old = E.worldPort(E.compileAssembly(before).byPath.get('engine')!, 'shaft').position
    expect(E.distance(shaft, old)).toBeLessThan(1e-12)
    const joints = rt.compiled.connections.map((c) => `${c.a.part}.${c.a.port}~${c.b.part}.${c.b.port}`)
    expect(joints).toContain('crankshaft.shaft~alternator.hub')
    expect(joints).toContain('crankcase.foot~skid.top')
    expect(() => E.openEngine(before, 'alternator')).toThrow(/not a petrol engine/)
  })

  it('opens an 8 mm catalogue engine into parts without failing crankcase/crank bounds', () => {
    const small = E.blueprint('Small set')
      .part('engine', E.petrolEngine({ displacementCc: 80, shaftMm: 8, governorRpm: 3600 }))
      .assembly
    const { assembly } = E.openEngine(small, 'engine')
    const rt = E.createMachineRuntime(assembly)
    expect(rt.compiled.issues).toEqual([])
    expect(rt.engineIssues).toEqual([])
  })

  it('physically locks a rod shorter than the crank throw without numerical blowup', () => {
    let a = resize(single(), 'crankshaft', { strokeMm: 120 })
    a = resize(a, 'rod-1', { lengthMm: 50 })
    a = resize(a, 'crankcase', { deckMm: 80 })
    const { rt, run, trace, engine } = bench(a, 1)
    expect(engine.cylinders[0].bindRad).toBeGreaterThan(0.5)
    expect(peak(trace)).toBeLessThan(1000)
    expect(run.rpm).toBe(0)
    expect(run.struck).toBe(true)
    expect(run.symptom).toBe('Connecting rod is too short for the crank throw')
    expect((rt.probe('crankcase') as E.Probe).temperatureC).toBeLessThan(50)
    const poses = new Map(E.crankMotion(engine, run.angle).map((p) => [p.path, p.pose]))
    expect(poses.has('rod-1')).toBe(true)
    expect(poses.has('piston-1')).toBe(true)

    // A geometrically valid rod just 1 mm longer than the crank throw still clears 90° and runs.
    let valid = resize(single(), 'crankshaft', { strokeMm: 100 })
    valid = resize(valid, 'rod-1', { lengthMm: 51 })
    const ok = bench(valid, 4)
    expect(ok.engine.cylinders[0].bindRad).toBe(0)
    expect(ok.run.struck).toBe(false)
    expect(ok.run.phase).toBe('running')
  })

  it('does not lend inertia from a flywheel shifted a metre off its journal', () => {
    const a = single()
    const fw = a.nodes.find((n) => n.id === 'flywheel')!
    const shifted = E.setPose(a, 'flywheel', E.pose(E.add(fw.pose.position, [-1, 0, 0]), fw.pose.quaternion))
    const { run, rt } = bench(shifted, 4)
    expect(rt.engines[0].flywheel).toBeUndefined()
    expect(rt.model.groupOf.get('flywheel')).not.toBe(rt.model.groupOf.get('crankshaft'))
    expect(run.phase).not.toBe('running')
  })
})
