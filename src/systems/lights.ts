import * as T from 'three'

// Light anchors in aircraft coordinates (x right, y up, -z forward), matching the
// lenses modelled in src/airframe: the wingtip nav lenses, the twin landing lamps in
// the left wing's leading edge, and the rudder's trailing edge.
export const anchors = {
  navLeft: new T.Vector3(-5.392, 1.136, -0.126),
  navRight: new T.Vector3(5.392, 1.136, -0.126),
  strobeLeft: new T.Vector3(-5.39, 1.136, -0.03),
  strobeRight: new T.Vector3(5.39, 1.136, -0.03),
  tail: new T.Vector3(0, 0.47, 4.69),
  landing: new T.Vector3(-3.98, 1.114, -0.81),
  landingLamps: [new T.Vector3(-3.9, 1.114, -0.808), new T.Vector3(-4.06, 1.114, -0.808)],
}

export type Lamps = { nav: number; strobe: number; landing: number }

// A soft round glow drawn additively, so a lit lens blooms at dusk and all but
// vanishes against a bright sky, as a real one does.
function glowTexture() {
  const size = 64
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  r.addColorStop(0, 'rgba(255,255,255,1)')
  r.addColorStop(0.18, 'rgba(255,255,255,0.75)')
  r.addColorStop(0.45, 'rgba(255,255,255,0.16)')
  r.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = r
  g.fillRect(0, 0, size, size)
  const t = new T.CanvasTexture(c)
  t.colorSpace = T.SRGBColorSpace
  return t
}

/**
 * The airframe's exterior lights. Lenses and glows ride on the aircraft root, so they
 * draw with the airplane in either view. The lights that illuminate the world sit in the
 * scene and follow their anchors each frame: the render pipeline moves everything under
 * the root to the cockpit layer in the pilot's view, where it would no longer reach the
 * ground. Lights stay in the scene at zero intensity when off, so switching never
 * recompiles shaders.
 */
export function exteriorLights(root: T.Object3D, scene: T.Object3D) {
  const fixtures = new T.Group()
  fixtures.name = 'Exterior lights'
  root.add(fixtures)
  const map = glowTexture()
  // Each lit lens is a tinted shell over the modelled lens plus an additive glow.
  const lenses: { shell: T.MeshBasicMaterial; glow: T.Sprite; size: number; key: keyof Lamps }[] = []
  const lens = (at: T.Vector3, color: number, size: number, key: keyof Lamps) => {
    const material = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false })
    const shell = new T.Mesh(new T.SphereGeometry(0.024, 12, 8), material)
    const glow = new T.Sprite(
      new T.SpriteMaterial({ map, color, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 }),
    )
    shell.position.copy(at)
    glow.position.copy(at)
    fixtures.add(shell, glow)
    lenses.push({ shell: material, glow, size, key })
  }
  lens(anchors.navLeft, 0xff2a1c, 0.5, 'nav')
  lens(anchors.navRight, 0x2cff6a, 0.5, 'nav')
  lens(anchors.tail, 0xfff4e2, 0.4, 'nav')
  lens(anchors.strobeLeft, 0xeef4ff, 2.4, 'strobe')
  lens(anchors.strobeRight, 0xeef4ff, 2.4, 'strobe')
  for (const at of anchors.landingLamps) lens(at, 0xfff1d6, 0.9, 'landing')

  // The landing lamps' beam, aimed a few degrees down and out along the left wing.
  const beam = new T.SpotLight(0xfff0d4, 0, 420, 0.26, 0.45, 1.6)
  const aim = new T.Object3D()
  const strobes = [new T.PointLight(0xeef4ff, 0, 14, 2), new T.PointLight(0xeef4ff, 0, 14, 2)]
  beam.target = aim
  scene.add(beam, aim, ...strobes)
  const world = new T.Vector3()
  const forward = new T.Vector3(-0.05, -0.07, -1)

  function update(lamps: Lamps) {
    for (const l of lenses) {
      const level = Math.min(1, lamps[l.key])
      l.shell.opacity = level
      l.glow.material.opacity = level
      l.glow.scale.setScalar(l.size * (0.6 + 0.4 * level))
      l.glow.visible = level > 0.01
    }
    root.updateWorldMatrix(true, false)
    beam.position.copy(root.localToWorld(world.copy(anchors.landing)))
    aim.position.copy(root.localToWorld(world.copy(anchors.landing).add(forward)))
    beam.intensity = 9000 * lamps.landing
    strobes[0].position.copy(root.localToWorld(world.copy(anchors.strobeLeft)))
    strobes[1].position.copy(root.localToWorld(world.copy(anchors.strobeRight)))
    for (const s of strobes) s.intensity = 60 * lamps.strobe
  }

  function dispose() {
    fixtures.removeFromParent()
    scene.remove(beam, aim, ...strobes)
    beam.dispose()
    for (const s of strobes) s.dispose()
    fixtures.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Sprite) {
        o.geometry.dispose()
        ;(o.material as T.Material).dispose()
      }
    })
    map.dispose()
  }
  return { update, dispose }
}
