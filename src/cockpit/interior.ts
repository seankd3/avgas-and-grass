import * as T from 'three'
import type { Plane } from '../flight'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { materials, type Finishes } from './materials'
import { instrumentPanel } from './panel'

type Point = [number, number, number]
function sheet(parent: T.Group, material: T.Material, a: Point, b: Point, c: Point, d: Point) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...c, ...d], 3))
  g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.computeVertexNormals()
  mesh(parent, g, material)
}

// Sweep the inboard leading edge back to the windshield header. The outer end
// meets the shared wing at x = ±0.9, just aft of the rounded leading edge.
function wingRoot(parent: T.Group, m: Finishes, s: number) {
  const profile = new T.Shape()
  profile.moveTo(s * 0.5, -0.55)
  profile.bezierCurveTo(s * 0.64, -0.55, s * 0.68, -0.808, s * 0.9, -0.808)
  profile.lineTo(s * 0.9, 0.76)
  profile.lineTo(s * 0.5, 0.76)
  profile.closePath()
  const g = new T.ExtrudeGeometry(profile, {
    depth: 0.076,
    bevelSize: 0.012,
    bevelThickness: 0.038,
    bevelSegments: 5,
    curveSegments: 14,
  })
  g.rotateX(Math.PI / 2)
  mesh(parent, g, m.yellow, 0, 1.079, 0)
  box(parent, m.rim, s * 0.511, 0.965, 0.065, 0.035, 0.013, 1.213)
  for (let i = 0; i < 14; i++) {
    const z = -0.47 + i * 0.081
    rod(parent, m.metal, [s * 0.511, 0.956, z], [s * 0.511, 0.961, z], 0.006, 0.006, 8)
  }
}

function footwell(fixed: T.Group, m: Finishes) {
  for (const s of [-1, 1]) {
    const x = s * 0.155
    rod(fixed, m.rim, [x, -0.348, -0.496], [x, -0.105, -0.624], 0.017)
    box(fixed, m.metal, x, -0.114, -0.608, 0.149, 0.095, 0.014).rotation.x = -0.32
    for (let i = -2; i <= 2; i++)
      box(fixed, m.seal, x, -0.113 + i * 0.017, -0.598 - i * 0.006, 0.138, 0.006, 0.005)
    box(fixed, m.rim, x, -0.329, -0.489, 0.159, 0.013, 0.371)
  }
  rod(fixed, m.pad, [0, -0.335, -0.285], [0, -0.2, -0.285], 0.099, 0.03, 16)
  rod(fixed, m.tube, [0, -0.226, -0.285], [0, 0.179, -0.323], 0.014)
  rod(fixed, m.seal, [0, 0.14, -0.319], [0, 0.29, -0.306], 0.021, 0.024, 16)
  sphere(fixed, m.rim, 0, 0.29, -0.306, 0.026, 0.022, 0.026)
  rod(fixed, m.red, [0, 0.298, -0.306], [0, 0.315, -0.306], 0.011)
}

export function cockpitInterior(root: T.Group) {
  const cabin = group(root)
  const fixed = group(cabin)
  const m = materials()
  const instruments = instrumentPanel(cabin, fixed, m)
  footwell(fixed, m)
  const header = (s: number): Point => [s * 0.486, 1.005, -0.541]
  const post = (s: number): Point => [s * 0.486, 0.297, -0.848]
  sheet(fixed, m.glass, post(-1), post(1), header(1), header(-1))
  rod(fixed, m.tube, header(-1), header(1), 0.013, 0.013, 16)
  rod(fixed, m.seal, [-0.49, 0.994, -0.55], [0.49, 0.994, -0.55], 0.006)
  // Retaining strip and slotted heads around the edge of the windshield.
  box(fixed, m.rim, 0, 1.001, -0.531, 0.965, 0.014, 0.004)
  for (let i = -6; i <= 6; i++) {
    rod(fixed, m.metal, [i * 0.074, 1, -0.53], [i * 0.074, 1, -0.527], 0.0038, 0.0032)
    box(fixed, m.seal, i * 0.074, 1, -0.526, 0.005, 0.001, 0.001).rotation.z = i * 1.7
  }
  // A shallow aluminium bonnet seen over the coaming. Keep the centre sightline open.
  const bonnet = new T.CylinderGeometry(0.48, 0.37, 1.03, 48)
  const hood = mesh(fixed, bonnet, m.yellow, 0, 0.079, -1.333)
  hood.rotation.x = Math.PI / 2
  hood.scale.z = 0.61
  for (const s of [-1, 1]) {
    wingRoot(fixed, m, s)
    const x = s * 0.486
    const a = new T.Vector3(...post(s)),
      b = new T.Vector3(...header(s))
    rod(fixed, m.tube, a.toArray(), b.toArray(), 0.012, 0.012, 16)
    const seal = rod(fixed, m.seal, a.toArray(), b.toArray(), 0.006)
    seal.position.x -= s * 0.011
    seal.position.z -= 0.006
    for (const f of [0.12, 0.91]) {
      const start = a.clone().lerp(b, f)
      const end = a.clone().lerp(b, f + 0.048)
      rod(fixed, m.rim, start.toArray(), end.toArray(), 0.014, 0.014, 16)
      for (const v of [start, end]) {
        const tip = v.clone().lerp(b, 0.002 / (1 - f))
        rod(fixed, m.metal, v.toArray(), tip.toArray(), 0.0145, 0.0145, 16)
      }
      start.lerp(end, 0.5)
      rod(fixed, m.metal, start.toArray(), [x - s * 0.014, start.y, start.z + 0.011], 0.005, 0.005, 6)
    }
    // Return the windshield gasket into the lower channel behind the coaming.
    rod(fixed, m.seal, [x, 0.339, -0.83], [s * 0.311, 0.395, -0.844], 0.011)
    rod(fixed, m.tube, [x, 0.326, -0.83], [s * 0.308, 0.382, -0.844], 0.014)
    // A narrow gusset transitions from the raked windscreen into the door sill.
    sheet(fixed, m.fabric, [x, 0.306, -0.84], [x, 0.306, -0.527], [x, 0.416, -0.558], [x, 0.354, -0.815])
    rod(fixed, m.tube, [x, 0.354, -0.815], [x, 0.416, -0.558], 0.009)
    // Sliding window channel, latch and upholstered door.
    sheet(fixed, m.glass, post(s), [x, 0.297, 0.68], [x, 1.005, 0.68], header(s))
    box(fixed, m.tube, x, 0.303, -0.079, 0.035, 0.038, 1.53)
    box(fixed, m.metal, x, 0.325, -0.079, 0.022, 0.006, 1.53)
    box(fixed, m.pad, x, -0.045, -0.079, 0.048, 0.68, 1.53)
    box(fixed, m.seat, x * 0.95, 0.245, -0.009, 0.036, 0.092, 1.36)
    rod(fixed, m.stitch, [x * 0.913, 0.27, -0.68], [x * 0.913, 0.27, 0.67], 0.0016)
    rod(fixed, m.tube, [x, 0.309, 0.677], [x, 1.01, 0.677], 0.014)
    rod(fixed, m.tube, [x, 0.309, 0.187], [x, 1.01, 0.187], 0.012)
    rod(fixed, m.rim, [x, 0.315, -0.53], [x * 0.89, 0.353, -0.53], 0.009)
    rod(fixed, m.metal, [x * 0.89, 0.353, -0.53], [x * 0.89, 0.353, -0.413], 0.009)
    for (let i = 0; i < 13; i++) {
      const z = -0.72 + i * 0.11
      sphere(fixed, m.metal, x * 0.964, 0.306, z, 0.002, 0.004, 0.004)
    }
    // Wing root, rib tapes and stitched canvas along the skylight.
    for (let i = 1; i < 12; i++) {
      const rib = s * (0.56 + i * 0.394)
      box(fixed, m.yellow, rib, 0.964, -0.01, 0.019, 0.005, 1.34)
    }
    for (const z of [-0.56, 0.53]) {
      rod(fixed, m.rim, [s * 0.49, 0.987, z], [s * 0.649, 0.967, z], 0.028)
      rod(fixed, m.metal, [s * 0.52, 0.953, z], [s * 0.52, 0.975, z], 0.012, 0.012, 6)
    }
    box(fixed, m.fabric, x * 0.847, 1.031, 0.056, 0.18, 0.044, 1.2)
    rod(fixed, m.tube, header(s), [x, 1.005, 0.68], 0.014)
    rod(fixed, m.tube, [s * 0.32, 1.005, -0.54], [s * 0.32, 1.005, 0.64], 0.011)
    for (let i = 0; i < 64; i++) {
      box(fixed, m.stitch, s * 0.36, 1.007, -0.52 + i * 0.018, 0.002, 0.002, 0.011)
    }
    // The thin frame of the opening door sits just inside the load-bearing post.
    rod(fixed, m.rim, [x, 0.336, -0.785], [x, 0.993, -0.503], 0.0055)
    rod(fixed, m.rim, [x, 0.993, -0.503], [x, 0.993, 0.18], 0.0055)
    // Bonnet hinge lines and fasteners.
    rod(fixed, m.rim, [s * 0.203, 0.344, -0.827], [s * 0.156, 0.284, -1.835], 0.003)
    for (let i = 0; i < 9; i++) {
      sphere(
        fixed,
        m.metal,
        s * (0.216 - i * 0.006),
        0.338 - i * 0.0074,
        -0.866 - i * 0.12,
        0.005,
        0.003,
        0.005,
      )
    }
    sphere(fixed, m.seat, s * 0.203, 0.067, 0.054, 0.066, 0.094, 0.294)
    sphere(fixed, m.seat, s * 0.211, 0.394, 0.237, 0.059, 0.34, 0.082)
  }
  sheet(
    fixed,
    m.glass,
    [-0.321, 1.01, -0.54],
    [0.321, 1.01, -0.54],
    [0.321, 1.01, 0.34],
    [-0.321, 1.01, 0.34],
  )
  box(fixed, m.fabric, 0, 1.032, 0.5, 0.98, 0.046, 0.36)
  rod(fixed, m.tube, [-0.49, 1.003, 0.334], [0.49, 1.003, 0.334], 0.014)
  rod(fixed, m.tube, [-0.48, 1, 0.33], [0.48, 0.34, 0.67], 0.012)
  rod(fixed, m.tube, [0.48, 1, 0.33], [-0.48, 0.34, 0.67], 0.012)
  box(fixed, m.pad, 0, -0.356, -0.079, 0.96, 0.042, 1.53)
  box(fixed, m.pad, 0, 0.012, -0.749, 0.959, 0.68, 0.065)
  sheet(
    fixed,
    m.glass,
    [-0.486, 0.303, 0.68],
    [0.486, 0.303, 0.68],
    [0.486, 1.005, 0.68],
    [-0.486, 1.005, 0.68],
  )
  box(fixed, m.pad, 0, 0.015, 0.644, 0.97, 0.675, 0.076)
  sphere(fixed, m.seat, 0, 0.018, 0.06, 0.24, 0.093, 0.306)
  sphere(fixed, m.seat, 0, 0.38, 0.307, 0.26, 0.386, 0.099)
  bake(fixed, true)
  cabin.traverse((o) => {
    o.castShadow = false
    o.receiveShadow = false
  })
  cabin.visible = false
  return (p: Plane, show: boolean) => {
    cabin.visible = show
    if (show) instruments(p)
  }
}
