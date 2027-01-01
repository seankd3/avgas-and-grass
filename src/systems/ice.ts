import * as T from 'three'
import { liftStruts, leadingSkin, span } from '../airframe/planform'
import { loft, type Point } from '../airframe/skin'
import { tailSection } from '../airframe/tail'
import { random } from '../land'
import { wingIce, type SurfaceIce } from '../sim/icing'
import { pitotHead } from '../sim/parts/n72ak'

// Rime wraps the actual rolled nose of each surface. The estimated thickness
// peaks at the stagnation line and the edges disappear back into the skin.
// Keep the unevenness fixed to the metal as the layer builds and melts.
function crust(parent: T.Group, paint: T.Material, name: string, rows: number, reverse: boolean,
  sample: (fraction: number, across: number) => Point) {
  const columns = 13, rng = random(519 + rows)
  const thickness = new Float32Array(rows * columns)
  const grain = new Float32Array(rows * columns * 3)
  const mesh = loft(parent, paint, rows, columns, (i, j) => {
    const u = i / (rows - 1), v = 2 * j / (columns - 1) - 1
    const taper = Math.min(1, i * .5, (rows - 1 - i) * .5)
    const k = i * columns + j
    const ridge = .5 + .5 * Math.sin(i * .64 + 2.1 * Math.sin(i * .27) + v)
    thickness[k] = taper * (1 - v * v) ** 2 * (.011 + .009 * ridge + .013 * rng())
    const light = .68 + .22 * rng() + .1 * ridge
    grain.set([light, light, light], 3 * k)
    return [...sample(u, v), i / 5, v * .5]
  }, reverse)
  mesh.name = name
  mesh.castShadow = false
  const g = mesh.geometry, pos = g.getAttribute('position') as T.BufferAttribute
  g.setAttribute('color', new T.BufferAttribute(grain, 3))
  const skin = pos.clone(), normals = g.getAttribute('normal').clone()
  pos.setUsage(T.DynamicDrawUsage)
  let previousRoot = -1, previousTip = -1
  function update(root: number, tip = root) {
    mesh.visible = Math.max(root, tip) > .02
    if (!mesh.visible || (Math.abs(previousRoot - root) < .002 && Math.abs(previousTip - tip) < .002)) return
    previousRoot = root
    previousTip = tip
    for (let i = 0; i < rows; i++) {
      const load = root + (tip - root) * i / (rows - 1)
      for (let j = 0; j < columns; j++) {
        const k = i * columns + j
        const d = thickness[k] * load - .002 - .005 * Math.max(0, 1 - load * 8)
        pos.setXYZ(k, skin.getX(k) + normals.getX(k) * d, skin.getY(k) + normals.getY(k) * d,
          skin.getZ(k) + normals.getZ(k) * d)
      }
    }
    pos.needsUpdate = true
    g.computeVertexNormals()
    g.computeBoundingSphere()
  }
  return { update }
}

export function airframeIce(root: T.Object3D) {
  const material = new T.MeshStandardMaterial({ color: 0xe4eef4, roughness: 0.84 })
  // Grain at the scale of a few millimetres. Filter it away in distant views.
  const rng = random(47), data = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 72 + 112 * rng()
    data[i + 1] = 72 + 112 * rng()
    data[i + 2] = data[i + 3] = 255
  }
  const crystals = new T.DataTexture(data, 64, 64)
  crystals.wrapS = crystals.wrapT = T.RepeatWrapping
  crystals.generateMipmaps = true
  crystals.minFilter = T.LinearMipmapLinearFilter
  crystals.magFilter = T.LinearFilter
  crystals.needsUpdate = true
  const rime = material.clone()
  rime.vertexColors = true
  rime.normalMap = crystals
  const group = new T.Group()
  group.name = 'Airframe ice'
  root.add(group)
  const sides = [-1, 1]
  const struts = sides.flatMap(side =>
    liftStruts(side).map(({ anchor, end }) => {
      const a = new T.Vector3(...anchor), b = new T.Vector3(...end)
      const strip = new T.Mesh(new T.CylinderGeometry(1, 1, a.distanceTo(b) * 0.94, 8), material)
      strip.name = side < 0 ? 'Left strut ice' : 'Right strut ice'
      strip.position.copy(a).lerp(b, .5)
      strip.position.z -= .041
      strip.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.sub(a).normalize())
      group.add(strip)
      return { strip, side, fraction: Math.abs(strip.position.x) / span }
    }),
  )
  const inner = .445, outer = span - .055
  const wings = sides.map(side => {
    const edge = crust(group, rime, side < 0 ? 'Left wing ice' : 'Right wing ice', 193, side < 0, (u, v) => {
      const x = inner + (outer - inner) * u
      const { y, z } = leadingSkin(x, v)
      return [side * x, y, z]
    })
    return { edge, side }
  })
  // Hang the two strips on the moving stabilizer so they follow trim.
  const stab = root.getObjectByName('Stabilizer')
  const trim = new T.Group()
  if (stab) {
    trim.position.copy(stab.position).negate()
    stab.add(trim)
  }
  const tail = sides.map(side => crust(trim, rime, 'Stabilizer ice', 53, side < 0, (u, v) => {
    const x = .16 + 1.15 * u, { nose, depth } = tailSection('stabilizer', x)
    return [side * x, .135 - depth * .55 * v, nose + .016 * v * v]
  }))
  const fin = crust(group, rime, 'Fin ice', 34, true, (u, v) => {
    const y = .41 + .51 * u, { nose, depth } = tailSection('fin', y)
    return [-depth * .55 * v, y, nose + .016 * v * v]
  })
  const cap = new T.Mesh(new T.SphereGeometry(1, 10, 8), material)
  cap.name = 'Pitot ice'
  group.add(cap)
  function update(airframe: number, pitot: number, ice?: SurfaceIce) {
    for (const { strip, side, fraction } of struts) {
      const amount = ice ? wingIce(ice, side, fraction) : airframe
      const thick = .002 + .012 * amount
      strip.visible = amount > .02
      strip.scale.set(thick, 1, thick)
    }
    for (const { edge, side } of wings) {
      if (ice) edge.update(wingIce(ice, side, inner / span), wingIce(ice, side, outer / span))
      else edge.update(airframe)
    }
    for (const edge of tail) edge.update(ice?.tail ?? airframe)
    fin.update(ice?.tail ?? airframe)
    const r = .007 + .016 * pitot
    cap.visible = pitot > .02
    cap.scale.set(r, r, r * 1.4)
    cap.position.set(pitotHead[2], pitotHead[1], -pitotHead[0] - r * .3)
  }
  update(0, 0)
  function dispose() {
    for (const parent of [group, trim]) {
      parent.removeFromParent()
      for (const child of parent.children) (child as T.Mesh).geometry.dispose()
    }
    crystals.dispose()
    rime.dispose()
    material.dispose()
  }
  return { update, dispose }
}
