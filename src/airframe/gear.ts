import * as T from 'three'
import { bake, box, group, mesh, rod } from '../shapes'
import { tires, type Plane, type Wheels } from '../flight'
import { canvas, texture, type Finishes } from '../cockpit/materials'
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
  c.textAlign = 'center'
  c.font = 'bold 14px sans-serif'
  for (const y of [60, 208]) {
    c.fillStyle = '#181817'
    const text = set === 'Tundra' ? '29 IN   •   TUNDRA' : '8.00   •   TYPE III'
    c.fillText(text, 512, y)
    c.fillStyle = '#504d49'
    c.fillText(text, 511, y - 1)
  }
  const material = m.rubber.clone()
  material.color.setHex(0xbfbfbf)
  material.map = texture(c)
  material.map.wrapS = T.RepeatWrapping
  material.bumpMap = material.map
  material.bumpScale = 0.00057
  return material
}

export function gear(body: T.Group, root: T.Group, m: Finishes) {
  // The directional shadow is too coarse to show tire contact during a walkaround.
  // Fade this small ambient shadow out as the aircraft starts rolling.
  const c = canvas(64)
  const shade = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  shade.addColorStop(0, '#000000c0')
  shade.addColorStop(0.39, '#00000060')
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
    const size = x ? 0.84 : 0.34
    mesh(contact, new T.PlaneGeometry(size * 0.86, size), shadow, x, 0, x ? -0.675 : 4.43).rotation.x =
      -Math.PI / 2
  }
  bake(contact, true)
  function wheels(set: Wheels) {
    const pair = group(root, 0, -0.92, -0.56)
    const tire = casing(set, m)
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
    const path = wall.concat(
      wall
        .slice(0, -1)
        .reverse()
        .map(([x, y]) => [x, -y]),
    )
    for (const s of [-1, 1]) {
      const hub = group(pair, s * 0.99)
      mesh(
        hub,
        new T.LatheGeometry(
          path
            .slice()
            .reverse()
            .map(([x, y]) => new T.Vector2(x, y)),
          48,
        ),
        tire,
      ).rotation.z = Math.PI / 2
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
    }
    bake(pair, true)
    return pair
  }
  const tundra = wheels('Tundra'),
    standard = wheels('Standard')
  for (const s of [-1, 1]) {
    const axle = [s * 0.766, -0.92, -0.56]
    rod(body, m.rim, axle, [s * 0.97, -0.92, -0.56], 0.042)
    for (const z of [-0.827, 0.144]) {
      rod(body, m.yellow, [s * 0.347, -0.336, z], axle, 0.029, 0.024)
      rod(body, m.rim, [s * 0.327, -0.362, z], [s * 0.396, -0.362, z], 0.036, 0.036, 6)
    }
    rod(body, m.rim, [s * 0.33, -0.358, -0.768], [0, -0.562, -0.614], 0.021)
    rod(body, m.metal, [0, -0.562, -0.614], axle, 0.019)
    rod(body, m.seal, [s * 0.063, -0.593, -0.61], [s * 0.471, -0.781, -0.581], 0.05, 0.047, 16)
    for (let i = 0; i < 6; i++) {
      const x = 0.125 + i * 0.056
      rod(
        body,
        m.rim,
        [s * x, -0.563 - 0.46 * x, -0.61 + 0.062 * x],
        [s * (x + 0.012), -0.568 - 0.46 * x, -0.61 + 0.062 * x],
        0.051,
      )
    }
    rod(body, m.rim, [s * 0.373, -0.352, 0.139], [s * 0.787, -0.918, -0.548], 0.006)
  }
  const spring = group(root, 0, -0.023, 4.081)
  for (let j = 0; j < 4; j++) {
    const z = 0.51 - 0.072 * j
    box(spring, m.rim, 0, -z * 0.454 + j * 0.013, z * 0.377, 0.068, 0.014, z * 1.18).rotation.x = 0.864
  }
  rod(spring, m.metal, [0, -0.391, 0.343], [0, -0.501, 0.392], 0.037)
  for (const s of [-1, 1]) {
    rod(spring, m.rim, [s * 0.065, -0.47, 0.386], [s * 0.065, -0.575, 0.46], 0.018)
    rod(spring, m.metal, [s * 0.097, 0, 0.168], [s * 0.063, -0.45, 0.383], 0.006)
  }
  rod(spring, m.metal, [-0.077, -0.575, 0.46], [0.077, -0.575, 0.46], 0.053)
  mesh(spring, new T.TorusGeometry(0.096, 0.047, 12, 32), m.rubber, 0, -0.575, 0.46).rotation.y =
    Math.PI / 2
  bake(spring, true)
  return (p: Plane, cockpit: boolean) => {
    contact.visible = !cockpit && p.ground && p.speed < 6 && !!runway(p.x, p.z)
    if (contact.visible) {
      contact.rotation.x = -p.pitch
      contact.position
        .set(0, -p.clearance + 0.56 * Math.sin(p.pitch) + 0.009, 0)
        .applyEuler(contact.rotation)
      shadow.opacity = clamp(1 - p.speed / 6)
    }
    tundra.visible = p.wheels === 'Tundra'
    standard.visible = !tundra.visible
    spring.rotation.x = tundra.visible ? 0 : -0.319
  }
}
