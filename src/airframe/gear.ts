import * as T from 'three'
import { bake, box, group, mesh, rod } from '../shapes'
import { tires, type Plane, type Wheels } from '../flight'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { threePoint } from '../sim/gear'
import { contactPatch } from './contact'
import { loft } from './skin'
import { rudderHorn } from './fuselage'
import { clamp, random, runway } from '../land'

function casing(set: Wheels, m: Finishes) {
  const c = canvas(1024, 256),
    rng = random(296)
  const shade = c.createLinearGradient(0, 0, 0, 256)
  for (const [at, color] of [
    [0, '#292726'],
    [0.25, '#353232'],
    [0.34, '#403b36'],
    [0.5, '#54504a'],
    [0.66, '#403b36'],
    [0.75, '#353232'],
    [1, '#292726'],
  ] as const)
    shade.addColorStop(at, color)
  c.fillStyle = shade
  c.fillRect(0, 0, 1024, 256)
  for (let j = 0; j < 22000; j++) {
    c.fillStyle = j % 2 ? '#1c181740' : '#aea39226'
    c.fillRect(rng() * 1024, 128 + (rng() - 0.5) * rng() * 198, 1 + rng() * 3, rng() * 2)
  }
  // Dried alluvial mud carried from the rolling band onto the shoulders.
  for (let i = 0; i < 145; i++) {
    const x = rng() * 1024,
      y = 128 + (rng() - 0.5) * 164
    for (let k = 0; k < 39; k++) {
      c.fillStyle = k % 3 ? '#92725360' : '#60462f86'
      c.fillRect(x + rng() ** 2 * 37, y + (rng() - 0.5) * 23, 1 + rng() * 4, rng() * 2)
    }
  }
  // The shoulder has a moulded bead and a dry, dusty parting line.
  for (const y of [38, 43, 85, 171, 213, 218]) {
    c.fillStyle = '#14100d66'
    c.fillRect(0, y, 1024, 2)
    c.fillStyle = '#bfa88b54'
    c.fillRect(0, y - 1, 1024, 1)
  }
  for (let i = 0; i < 1100; i++) {
    c.fillStyle = i % 2 ? '#bf9a6d88' : '#7c563c77'
    c.beginPath()
    c.ellipse(
      rng() * 1024,
      128 + (rng() - 0.5) * 196,
      0.5 + 3 * rng() ** 3,
      0.4 + 1.5 * rng() ** 3,
      rng(),
      0,
      2 * Math.PI,
    )
    c.fill()
  }
  c.textAlign = 'center'
  c.font = 'bold 14px sans-serif'
  for (const y of [60, 208]) {
    c.fillStyle = '#181817'
    const text = set === 'Tundra' ? 'LOW PRESSURE   •   TUNDRA' : '8.00   •   TYPE III'
    c.fillText(text, 512, y)
    c.fillStyle = '#504d49'
    c.fillText(text, 511, y - 1)
  }
  const material = m.rubber.clone()
  material.color.setHex(0xf6f3eb)
  material.map = texture(c)
  material.map.wrapS = T.RepeatWrapping
  material.bumpMap = material.map
  material.bumpScale = 0.00084
  return material
}

// Trace a single shoulder from the bead to the tread and mirror it.
// LatheGeometry needs increasing axial coordinates for outward normals.
function tireGeometry(profile: number[][], segments: number) {
  const inner = profile.slice(0, -1).map(([r, x]) => new T.Vector2(r, -x))
  const outer = profile.map(([r, x]) => new T.Vector2(r, x)).reverse()
  return new T.LatheGeometry([...inner, ...outer], segments).rotateZ(Math.PI / 2)
}

export function gear(body: T.Group, root: T.Group, m: Finishes, rudder: T.Object3D) {
  // The directional shadow is too coarse to show tire contact during a walkaround.
  // Fade this small ambient shadow out as the aircraft starts rolling.
  const c = canvas(64)
  const shade = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  shade.addColorStop(0, '#000000c0')
  shade.addColorStop(0.39, '#0000009d')
  shade.addColorStop(1, '#00000000')
  c.fillStyle = shade
  c.fillRect(0, 0, 64, 64)
  const shadow = new T.MeshStandardMaterial({
    map: texture(c),
    transparent: true,
    depthWrite: false,
    roughness: 1,
  })
  const contact = group(root)
  for (const x of [-0.99, 0.99, 0]) {
    const size = x ? 1.14 : 0.46
    mesh(
      contact,
      new T.PlaneGeometry(size * 0.86, size),
      shadow,
      x,
      0,
      x ? -0.675 : 4.43,
    ).rotation.x = -Math.PI / 2
  }
  // A broad, faint pool below the cabin connects the three wheel shadows.
  mesh(contact, new T.PlaneGeometry(2.25, 3.77), shadow, 0, -0.001, 0).rotation.x = -Math.PI / 2
  bake(contact, true)
  function wheels(set: Wheels) {
    const pair = group(root, 0, 0, -0.56)
    const hubs: T.Group[] = []
    const tire = casing(set, m)
    const patches: ReturnType<typeof contactPatch>[] = []
    const r = tires[set].radius,
      w = set === 'Tundra' ? 0.187 : 0.119
    // Both casings fit the same wheel. The inflated shoulder is much wider
    // than the bead and there is no tread cut into the tundra balloon tire.
    const wall = [
      [0.086, 0.078],
      [0.104, 0.085],
      [r * 0.46, w * 0.87],
      [r * 0.62, w],
      [r * 0.761, w * 0.992],
      [r * 0.89, w * 0.823],
      [r * 0.975, w * 0.461],
      [r, 0],
    ]
    for (const s of [-1, 1]) {
      const hub = group(pair, s * 0.99)
      hubs.push(hub)
      for (const f of [0.56, 0.607, 0.807]) {
        const ring = mesh(
          hub,
          new T.TorusGeometry(f * r, 0.0027, 5, 48),
          m.rubber,
          s * w * (f > 0.79 ? 0.947 : f < 0.59 ? 0.959 : 1),
          0,
          0,
        )
        ring.rotation.y = Math.PI / 2
      }
      if (set === 'Standard')
        for (let i = -2; i <= 2; i++)
          mesh(
            hub,
            new T.TorusGeometry(r - 0.002 - i * i * 0.002, 0.004, 5, 48),
            m.seal,
            i * 0.019,
            0,
            0,
          ).rotation.y = Math.PI / 2
      rod(hub, m.metal, [-0.091, 0, 0], [0.091, 0, 0], 0.102, 0.102, 32)
      rod(hub, m.rim, [s * 0.092, 0, 0], [s * 0.098, 0, 0], 0.082, 0.083, 32)
      rod(hub, m.metal, [s * 0.099, 0, 0], [s * 0.123, 0, 0], 0.052, 0.036, 20)
      for (let i = 0; i < 6; i++) {
        const y = 0.065 * Math.sin((i * Math.PI) / 3),
          z = 0.065 * Math.cos((i * Math.PI) / 3)
        rod(hub, m.metal, [s * 0.098, y, z], [s * 0.11, y, z], 0.008, 0.008, 6)
      }
      bake(hub, true)
      const surface = tireGeometry(wall, 48)
      mesh(hub, surface, tire)
      patches.push(contactPatch(surface, r))
    }
    return { pair, hubs, patches, tire }
  }
  const tundra = wheels('Tundra'),
    standard = wheels('Standard')
  // The simulation gives independent travel at all three contact points.
  // Measure the unloaded drawing in body axes at the three-point attitude.
  const mainY = (-0.92 - 0.56 * Math.sin(threePoint)) / Math.cos(threePoint)
  const legs = [-1, 1].map((s) => {
    const leg = group(root, s * 0.347, -0.36, 0)
    const shock = group(root, 0, -0.562, -0.614)
    const wheel = group(root, s * 0.99, mainY, -0.56)
    wheel.name = s < 0 ? 'Left axle' : 'Right axle'
    const axle = [s * 0.419, mainY + 0.36, -0.56]
    rod(wheel, m.rim, [-s * 0.244, 0, 0], [0, 0, 0], 0.033)
    rod(wheel, m.metal, [-s * 0.135, 0, 0], [-s * 0.104, 0, 0], 0.087, 0.087, 24)
    box(wheel, m.rim, -s * 0.135, 0.046, 0.051, 0.052, 0.083, 0.049)
    for (const z of [-0.827, 0.144]) {
      rod(leg, m.yellow, [0, 0, z], axle, 0.029, 0.024, 12)
      rod(body, m.rim, [s * 0.327, -0.362, z], [s * 0.396, -0.362, z], 0.036, 0.036, 6)
      rod(body, m.metal, [s * 0.396, -0.362, z], [s * 0.409, -0.362, z], 0.013, 0.013, 6)
    }
    // Flexible brake hose with a service loop at the caliper.
    const line = new T.CatmullRomCurve3([
      new T.Vector3(s * 0.024, 0.012, 0.151),
      new T.Vector3(s * 0.126, -0.151, -0.038),
      new T.Vector3(s * 0.38, -0.542, -0.467),
      new T.Vector3(s * 0.408, -0.63, -0.514),
      new T.Vector3(s * 0.482, -0.59, -0.493),
      new T.Vector3(s * 0.505, -0.562, -0.508),
    ])
    mesh(leg, new T.TubeGeometry(line, 16, 0.005, 6), m.seal)
    for (const t of [0.25, 0.57, 0.77])
      rod(
        leg,
        m.metal,
        line.getPoint(t).toArray(),
        line.getPoint(t + 0.019).toArray(),
        0.009,
        0.009,
        7,
      )
    rod(body, m.rim, [s * 0.33, -0.358, -0.768], [0, -0.562, -0.614], 0.021)
    const along = (f: number) => [s * 0.766 * f, (mainY + 0.562) * f, 0.054 * f]
    rod(shock, m.metal, along(0), along(1), 0.019)
    rod(shock, m.seal, along(0.095), along(0.611), 0.046, 0.043, 14)
    for (const t of [0.082, 0.614, 0.89])
      rod(shock, m.metal, along(t), along(t + 0.023), 0.05, 0.05, 12)
    // Paired wraps of shock cord around the telescoping strut.
    for (let j = 0; j < 16; j++) {
      const t = 0.123 + j * 0.029
      rod(
        shock,
        j === 7 || j === 8 ? m.rim : m.stitch,
        along(t),
        along(t + 0.022),
        0.051,
        0.048,
        10,
      )
    }
    for (const part of [leg, shock, wheel]) bake(part, true)
    return { leg, shock, wheel }
  })
  const spring = group(root, 0, -0.023, 4.081)
  spring.name = 'Tail spring'
  for (let j = 0; j < 4; j++) {
    const length = 1 - j * 0.13
    const leaf = new T.CatmullRomCurve3([
      new T.Vector3(0, j * 0.012, 0),
      new T.Vector3(0, -0.163 * length + j * 0.012, 0.193 * length),
      new T.Vector3(0, -0.445 * length + j * 0.012, 0.363 * length),
    ])
    loft(spring, m.rim, 9, 5, (i, k) => {
      const { y, z } = leaf.getPoint(i / 8)
      return [
        [-0.034, 0.034, 0.034, -0.034, -0.034][k],
        y + (k === 2 || k === 3 ? 0.013 : 0),
        z,
        i / 8,
        k / 4,
      ]
    })
  }
  box(spring, m.metal, 0, -0.012, 0.034, 0.093, 0.057, 0.068).rotation.x = 0.65
  // Saddle clamp over the stacked leaves, and the swivel bearing races.
  const saddle = group(spring, 0, -0.144, 0.191)
  saddle.rotation.x = 0.86
  for (const y of [-0.023, 0.023]) box(saddle, m.metal, 0, y, 0, 0.097, 0.007, 0.042)
  for (const x of [-0.041, 0.041]) {
    rod(saddle, m.rim, [x, -0.032, 0], [x, 0.031, 0], 0.006)
    rod(saddle, m.metal, [x, 0.025, 0], [x, 0.036, 0], 0.01, 0.01, 6)
  }
  for (const y of [-0.429, -0.497, -0.514]) {
    const z = 0.35 - (y + 0.418) * 0.4
    rod(spring, m.rim, [0, y, z], [0, y - 0.012, z + 0.0048], 0.044, 0.044, 18)
  }
  rod(spring, m.metal, [0, -0.418, 0.35], [0, -0.543, 0.4], 0.037, 0.037, 16)
  rod(spring, m.rim, [-0.102, -0.473, 0.375], [0.102, -0.473, 0.375], 0.014)
  for (const s of [-1, 1]) {
    rod(spring, m.rim, [s * 0.065, -0.519, 0.39], [s * 0.065, -0.651, 0.478], 0.021)
    rod(spring, m.metal, [0, -0.539, 0.397], [s * 0.067, -0.539, 0.397], 0.023)
  }
  // The narrow tail tire has a distinct bead, a rounded contact band and
  // a split rim. Crop the main casing to the unlettered, dusty tread.
  const casingProfile = [
    [0.061, 0.032],
    [0.07, 0.04],
    [0.093, 0.048],
    [0.121, 0.047],
    [0.134, 0.038],
    [0.14, 0.024],
    [0.143, 0],
  ]
  const band = tireGeometry(casingProfile, 40)
  const uv = band.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.29 + uv.getY(i) * 0.42)
  mesh(spring, band, tundra.tire, 0, -0.651, 0.478)
  rod(spring, m.metal, [-0.042, -0.651, 0.478], [0.042, -0.651, 0.478], 0.067, 0.067, 24)
  for (const s of [-1, 1]) {
    const spindle = (x: number) => [s * x, -0.651, 0.478]
    rod(spring, m.rim, spindle(0.042), spindle(0.045), 0.056, 0.056, 24)
    rod(spring, m.metal, spindle(0.045), spindle(0.064), 0.036, 0.027, 18)
    rod(spring, m.rim, spindle(0.058), spindle(0.082), 0.029, 0.027, 16)
    rod(spring, m.metal, spindle(0.082), spindle(0.091), 0.018, 0.018, 6)
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 0.4
      const y = -0.651 + 0.046 * Math.sin(a),
        z = 0.478 + 0.046 * Math.cos(a)
      rod(spring, m.metal, [s * 0.045, y, z], [s * 0.051, y, z], 0.005, 0.005, 6)
    }
    for (const [y, z] of [
      [-0.474, 0.375],
      [-0.54, 0.395],
    ]) {
      rod(spring, m.metal, [s * 0.066, y - 0.017, z], [s * 0.066, y + 0.017, z], 0.009, 0.009, 6)
    }
  }
  bake(spring, true)
  const chains = [-1, 1].map((s) => {
    const chain = group(root)
    // A tension spring runs between the steering arm and the last link.
    const coil = new T.CatmullRomCurve3(
      Array.from({ length: 73 }, (_, i) => {
        const a = (Math.PI * i) / 4
        return new T.Vector3(0.012 * Math.cos(a), 0.321 + 0.00225 * i, 0.012 * Math.sin(a))
      }),
    )
    mesh(chain, new T.TubeGeometry(coil, 72, 0.0027, 5), m.metal)
    for (const y of [0.32, 0.489])
      mesh(chain, new T.TorusGeometry(0.011, 0.0025, 4, 10), m.metal, 0.001, y, 0)
    for (let i = 0; i < 12; i++) {
      const link = mesh(
        chain,
        new T.TorusGeometry(0.008, 0.002, 4, 8),
        m.metal,
        0,
        0.014 + i * 0.026,
        0,
      )
      link.scale.y = 2.2
      link.rotation.y = ((i % 2) * Math.PI) / 2
    }
    bake(chain, true)
    const horn = new T.Vector3(...rudderHorn(s)).sub(rudder.position)
    const delta = new T.Vector3()
    const up = new T.Vector3(0, 1, 0)
    return () => {
      chain.position.copy(horn).applyQuaternion(rudder.quaternion).add(rudder.position)
      delta
        .set(s * 0.099, -0.473, 0.375)
        .applyQuaternion(spring.quaternion)
        .add(spring.position)
        .sub(chain.position)
      chain.scale.y = delta.length() / 0.5
      chain.quaternion.setFromUnitVectors(up, delta.normalize())
    }
  })
  return (p: Plane, cockpit: boolean) => {
    contact.visible = !cockpit && p.ground && p.speed < 6 && !!runway(p.x, p.z)
    if (contact.visible) {
      contact.rotation.x = -p.pitch
      contact.position.set(0, -p.clearance + 0.026, 0).applyEuler(contact.rotation)
      shadow.opacity = clamp(1 - p.speed / 6)
    }
    tundra.pair.visible = p.wheels === 'Tundra'
    standard.pair.visible = !tundra.pair.visible
    const { hubs, patches } = tundra.pair.visible ? tundra : standard
    const rest = p.gearRest
    // Reset precedes the first contact solve. Its compressions are in the
    // level frame until physics runs, even though the parked plane is pitched.
    const travel = (i: number) =>
      p.ground && !p.time && !p.rumble
        ? 0
        : clamp(p.gearCompression[i] - rest[i], -rest[i], i === 2 ? 0.082 : 0.185)
    for (let i = 0; i < 2; i++) {
      const { leg, shock, wheel } = legs[i]
      const displacement = travel(i)
      const y = mainY + displacement
      patches[i](1 + displacement / rest[i])
      leg.scale.y = (y + 0.36) / (mainY + 0.36)
      shock.scale.y = (y + 0.562) / (mainY + 0.562)
      wheel.position.y = hubs[i].position.y = y
      hubs[i].rotation.z = (i ? 1 : -1) * p.rumble * 0.016 * Math.sin(p.time * 67)
    }
    const drop =
      p.clearance - 0.143 - 0.023 * Math.cos(threePoint) - 4.081 * Math.sin(threePoint) - travel(2)
    spring.rotation.x =
      Math.asin(clamp(drop / Math.hypot(0.651, 0.478), -1, 1)) -
      Math.atan2(0.651, 0.478) -
      threePoint
    for (const pose of chains) pose()
  }
}
