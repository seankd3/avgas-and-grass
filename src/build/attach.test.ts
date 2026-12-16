import { describe, expect, test } from 'vitest'
import { compileAssembly, createMachineRuntime, type Probe } from '../engineering'
import { attach, partKit, raycastBuild, raycastField, snapOn, standalone } from './attach'
import { assemblyOf, blueprint, emptyField, place, toWorld } from './state'

const down: [number, number, number] = [0, -1, 0]

describe('seeing and snapping onto placed builds', () => {
  test('a view ray finds the real part under it, in any turn of the build', () => {
    const { field, build } = place(emptyField(), 'shelter', 'Wood-stove shelter', blueprint('shelter')!.make(), { x: 500, y: 20, z: -300, yaw: 0.9 })
    // Straight down onto the north-east post's top from above the roof line misses (the roof is over it),
    // so look horizontally at the stove through the open middle at stove height.
    const stoveCentre = toWorld(build.pose, compileAssembly(assemblyOf(build)).byPath.get('stove')!.pose.position)
    const eye: [number, number, number] = [stoveCentre[0], stoveCentre[1] + 0.05, stoveCentre[2]]
    const hit = raycastBuild(build, [eye[0], eye[1] + 1.5, eye[2]], down, 5)
    expect(hit?.path).toBe('stove')
    expect(hit!.normal[1]).toBeCloseTo(1, 6)
    expect(hit!.point[1]).toBeCloseTo(stoveCentre[1] + 0.3, 3)
    expect(raycastField(field, [eye[0] + 40, eye[1], eye[2]], [0, 0, 1], 5)).toBeUndefined()
  })

  test('a work lamp snaps flush onto the winch plate, is wired through its own switch, and lights', () => {
    const { field, build } = place(emptyField(), 'winch', 'Electric cargo winch', blueprint('winch')!.make(), { x: 0, y: 0, z: 0, yaw: 0.3 })
    // Aim from above at a bare patch of the base plate.
    let hit = undefined as ReturnType<typeof raycastBuild>
    for (let x = -0.22; x <= 0.22 && hit?.path !== 'plate'; x += 0.04)
      for (let z = -0.18; z <= 0.18 && hit?.path !== 'plate'; z += 0.04) hit = raycastBuild(build, toWorld(build.pose, [x, 0.6, z]), down, 2)
    hit = hit!
    expect(hit.path).toBe('plate')
    const a = attach(field, hit, partKit('lamp')!)
    expect(a.attachment.ok).toBe(true)
    // Seated on the plate's top face: its mount face sits on the 8 mm plate's top at y = 0.004.
    const rebuilt = a.field.builds[0]
    const asm = assemblyOf(rebuilt)
    const c = compileAssembly(asm)
    expect(c.issues.filter((i) => i.severity === 'error')).toEqual([])
    const lamp = c.byPath.get('lamp-1')!
    expect(lamp.pose.position[1] - 0.06).toBeCloseTo(0.004, 4)
    expect(asm.connections.some((x) => x.behavior === 'wire' && (x.a.node === 'battery' || x.b.node === 'battery') && (x.a.node.startsWith('lamp-1-switch') || x.b.node.startsWith('lamp-1-switch')))).toBe(true)
    // It runs: 12 V across a 55 W lamp, about 4.6 A and 1,100 lm.
    const rt = createMachineRuntime(asm, { maxSubstepS: 0.05, env: { ambientTempC: -10 } })
    rt.step(1)
    const p = rt.probe('lamp-1') as Probe
    expect(p.voltageV!).toBeGreaterThan(11)
    expect(p.currentA!).toBeGreaterThan(3.5)
    expect(p.lumens!).toBeGreaterThan(700)
    rt.setSwitch('lamp-1-switch-1', false)
    rt.step(0.5)
    expect((rt.probe('lamp-1') as Probe).lumens!).toBeLessThan(1)
  })

  test('parts reach inside sub-assemblies: a heater on the cabin floor wires to the cabin bank', () => {
    const { field, build } = place(emptyField(), 'cabin', 'Cabin', blueprint('cabin')!.make(), { x: 0, y: 0, z: 0, yaw: 0 })
    const hit = raycastBuild(build, toWorld(build.pose, [-0.6, 1.2, -0.2]), down, 3)!
    expect(hit.path).toBe('cabin/floor')
    const a = attach(field, hit, partKit('heater')!)
    expect(a.attachment.ok).toBe(true)
    expect(a.attachment.path).toBe('cabin/heater-1')
    const rt = createMachineRuntime(assemblyOf(a.field.builds[0]), { maxSubstepS: 0.5, env: { ambientTempC: -20, windSpeedMs: 0 } })
    rt.step(5)
    // 24 V across 1.44 Ω: about 400 W.
    expect((rt.probe('cabin/heater-1') as Probe).powerW!).toBeGreaterThan(300)
  })

  test('a structural tube bolts to a shelter post; with no battery a lamp stays dark', () => {
    const { field, build } = place(emptyField(), 'shelter', 'Shelter', blueprint('shelter')!.make(), { x: 0, y: 0, z: 0, yaw: 0 })
    // From outside the south-west corner, looking north-east at the post's outer face.
    const origin = toWorld(build.pose, [-2.5, 1.0, -1.5])
    const hit = raycastBuild(build, origin, [1, 0, 0], 3)!
    expect(hit.path).toBe('post-sw')
    const tube = attach(field, hit, partKit('tube')!)
    expect(tube.attachment.ok).toBe(true)
    expect(assemblyOf(tube.field.builds[0]).connections.some((c) => c.behavior === 'fastened' && c.a.node === 'tube-1')).toBe(true)
    const lamp = snapOn(hit, partKit('lamp')!)
    expect(lamp.ok).toBe(true)
    const rt = createMachineRuntime(lamp.assembly!, { maxSubstepS: 0.5 })
    rt.step(2)
    expect((rt.probe(lamp.path!) as Probe).lumens ?? 0).toBe(0)
  })

  test('a kit part can stand alone as its own build', () => {
    const asm = standalone(partKit('battery')!)
    const c = compileAssembly(asm)
    expect(c.parts).toHaveLength(1)
    expect(c.parts[0].pose.position[1]).toBeGreaterThan(0.05)
  })
})
