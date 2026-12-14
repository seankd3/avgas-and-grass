import * as T from 'three'
import { bake, group } from './shapes'
import type { Plane } from './flight'
import { cockpitInterior } from './cockpit/interior'
import { materials } from './cockpit/materials'
import { wings, ribFinish } from './airframe/wing'
import { empennage, fuselage } from './airframe/fuselage'
import { engine } from './airframe/engine'
import { gear } from './airframe/gear'

export function aircraft(scene: T.Scene) {
  const root = group(scene),
    body = group(root),
    m = materials()
  const tape = ribFinish(m)
  wings(body, m, tape)
  fuselage(body, m)
  empennage(body, m, tape)
  const prop = engine(body, root, m)
  const tires = gear(body, root, m)
  const instruments = cockpitInterior(root, body, m)
  bake(body, true)
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    // The 56 mm shadow texels cannot resolve needles and cockpit hardware.
    if (o.material.transparent || o.geometry.attributes.position.count < 750) o.castShadow = false
  })
  function pose(p: Plane, dt: number, flying: boolean, cockpit: boolean) {
    root.position.set(p.x, p.y - 0.56 * Math.sin(p.pitch) * (p.ground ? 1 : 0), p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
    tires(p, cockpit)
    prop(dt, flying, cockpit, p.throttle)
    instruments(p, flying)
  }
  return { root, pose }
}
