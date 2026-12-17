import * as E from '../engineering'

// Editable examples. Positions are in metres. In the belt layouts the
// drive and driven sheaves lie in the same plane on opposite sides of the bed.
const plate = (widthM: number, heightM: number, thicknessMm: number) =>
  E.sheetPlate({ widthM, heightM, thicknessMm, material: 'birch-ply' })
const leg = (lengthM: number) => E.squareTube({ sideMm: 32, wallMm: 2, lengthM, material: 'al-6061-t6' })
const up = E.quatFromAxisAngle([0, 0, 1], Math.PI / 2)

export function skidGenerator() {
  const b = E.blueprint('Skid generator')
  b.part('skid', plate(0.66, 0.38, 24), [0, 0.012, 0])
    .part('engine', E.petrolEngine(), [-0.15, 0.159, 0])
    .part('riser', plate(0.21, 0.19, 30), [0.12, 0.039, 0])
    .part('alternator', E.inverterAlternator(), [0.12, 0.159, 0])
    .join('engine.shaft', 'alternator.hub', 'fixed')
    .join('engine.foot', 'skid.top', 'fixed')
    .join('alternator.foot', 'riser.top', 'fixed')
    .join('riser.bottom', 'skid.top', 'fixed')
  for (const x of [-1, 1]) {
    const id = x === 1 ? 'right' : 'left'

    b.part(id + '-grip', leg(0.36), [x * 0.307, 0.4, 0], E.quatFromAxisAngle([0, 1, 0], Math.PI / 2))
    for (const z of [-1, 1])
      b.part(id + z, leg(0.36), [x * 0.307, 0.204, z * 0.163], up)
        .join(`${id}${z}.end-a`, 'skid.top', 'fixed')
        .join(`${id}${z}.end-b`, `${id}-grip.bottom`, 'fixed')
  }
  return b.assembly
}

// A parts-built engine standing on a steel bed plate, crank at top dead centre of cylinder 1.
export function benchEngine(cylinders: 1 | 2) {
  const design = E.engineDesign(cylinders === 1 ? 140 : 280, { cylinders })
  const kit = E.engineKit(design)
  const bed = E.sheetPlate({ widthM: 0.42, heightM: 0.3, thicknessMm: 12, material: 'steel-4130' })
  const base = E.blueprint(kit.name).part('bed', bed, [0, 0.006, 0]).assembly
  const block = kit.nodes.find((n) => n.id === 'crankcase')
  const footM = block?.kind === 'part' ? Number(block.part.params.footMm) / 1000 : 0
  const at = E.pose([0, 0.012 + footM, 0])
  const { assembly } = E.mergeAssembly(base, kit, at, 'engine')
  return E.connect(assembly, {
    a: { node: 'crankcase', port: 'foot' },
    b: { node: 'bed', port: 'top' },
    behavior: 'fixed',
  })
}

// The skid generator with its catalogue engine opened up into parts.
export function kitGenerator() {
  const { assembly } = E.openEngine(skidGenerator(), 'engine')
  return { ...assembly, name: 'Kit-engine generator' }
}

export function beltMachine(operation: 'drill' | 'lathe' | 'mill') {
  const lathe = operation === 'lathe'
  const name = { drill: 'Belt drill', lathe: 'Bench turning lathe', mill: 'Vertical mill' }[operation]
  const watts = { drill: 650, lathe: 1000, mill: 1500 }[operation]
  const r = { drill: 0.055, lathe: 0.095, mill: 0.075 }[operation]
  const bed = E.blueprint(name)
  bed.part('bed', plate(0.76, 0.52, 32), [0, 0.016, 0])
  const q = lathe ? E.identityPose().quaternion : E.quatFromAxisAngle([0, 0, 1], -Math.PI / 2)
  const pos = (x: number, z: number): E.Vec3 => (lathe ? [x, 0.19, z] : [0, 0.535 - x, z])
  bed
    .part('motor', E.inductionMotor({ ratingW: watts }), pos(-0.13, -0.148), q)
    .part('driver', E.pulley({ boreMm: 20, radiusM: 0.05, widthMm: 18 }), pos(0, -0.148), q)
    .part('driven', E.pulley({ boreMm: 20, radiusM: r, widthMm: 18 }), pos(0, 0.148), q)
    .part('arbor', E.shaft({ diameterMm: 20, lengthM: 0.1 }), pos(0.05, 0.148), q)
    .part('spindle', E.toolSpindle({ operation, chuckMm: lathe ? 130 : 90 }), pos(0.205, 0.148), q)
    .join('motor.shaft', 'driver.bore', 'fixed')
    .join('driver.groove', 'driven.groove', 'belt', {
      belt: { pretensionN: 160, frictionCoeff: 0.45, wrapRad: Math.PI },
    })
    .join('driven.bore', 'arbor.end-a', 'fixed')
    .join('arbor.end-b', 'spindle.hub', 'fixed')
  if (lathe) {
    bed.part('cradle', plate(0.22, 0.19, 68), [-0.13, 0.066, -0.148])
    bed.part('headstock', plate(0.17, 0.16, 93), [0.205, 0.0785, 0.148])
    bed
      .part('ways', leg(0.49), [-0.125, 0.048, 0.148])
      .join('ways.bottom', 'bed.top', 'fixed')
      .join('cradle.bottom', 'bed.top', 'fixed')
      .join('headstock.bottom', 'bed.top', 'fixed')
      .join('motor.foot', 'cradle.top', 'fixed')
      .join('spindle.foot', 'headstock.top', 'fixed')
  } else {
    bed
      .part('post', leg(0.69), [-0.126, 0.377, -0.148], up)
      .part('arm', leg(0.328), [-0.126, 0.33, 0], E.quatFromAxisAngle([0, 1, 0], Math.PI / 2))
      .part('motor-pad', plate(0.19, 0.145, 20), [-0.1, 0.665, -0.148], q)
      .part('collar', plate(0.12, 0.105, 65), [-0.0775, 0.33, 0.148], q)
      .part('table', plate(0.34, 0.22, 18), [0, 0.142, 0.123])
      .part('support', leg(0.101), [0, 0.0825, 0.14], up)
      .join('post.end-a', 'bed.top', 'fixed')
      .join('arm.end-b', 'post.top', 'fixed')
      .join('motor-pad.bottom', 'post.bottom', 'fixed')
      .join('motor.foot', 'motor-pad.top', 'fixed')
      .join('collar.bottom', 'arm.bottom', 'fixed')
      .join('spindle.foot', 'collar.top', 'fixed')
      .join('support.end-a', 'bed.top', 'fixed')
      .join('support.end-b', 'table.bottom', 'fixed')
  }
  return bed.assembly
}
export function hydraulicRig() {
  return E.blueprint('Shop press')
    .part('bed', plate(0.66, 0.35, 32), [0, 0.016, 0])
    .part('pump', E.handPump(), [-0.16, 0.082, 0])
    .part('ram', E.shopRam(), [0.12, 0.212, 0])
    .part('column', leg(0.54), [0.12, 0.302, -0.132], up)
    .part('crosshead', leg(0.27), [0.12, 0.556, 0], E.quatFromAxisAngle([0, 1, 0], Math.PI / 2))
    .join('column.end-a', 'bed.top', 'fixed')
    .join('crosshead.end-b', 'column.end-b', 'fixed')
    .join('pump.out', 'ram.in', 'hose')
    .join('ram.mount', 'bed.top', 'fixed')
    .join('pump.base', 'bed.top', 'fixed').assembly
}

export function motorWelder() {
  return E.blueprint('Motor welder')
    .part('bed', plate(0.61, 0.31, 22), [0, 0.011, 0])
    .part('pad', plate(0.23, 0.2, 15), [-0.13, 0.0295, 0])
    .part('motor', E.inductionMotor({ ratingW: 1850, polePairs: 1 }), [-0.13, 0.127, 0])
    .part('dynamo', E.weldingDynamo({ arcAmps: 62 }), [0.14, 0.127, 0])
    .join('motor.shaft', 'dynamo.hub', 'fixed')
    .join('motor.foot', 'pad.top', 'fixed')
    .join('dynamo.foot', 'bed.top', 'fixed')
    .join('pad.bottom', 'bed.top', 'fixed').assembly
}
