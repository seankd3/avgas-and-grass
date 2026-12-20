import { Beam } from '../tsl/localLights'
import * as T from 'three'
import { anchors } from '../airframe/lights'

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
  const lenses: {
    shell: T.MeshBasicMaterial
    shellMesh: T.Mesh
    glow: T.Sprite
    size: number
    key: keyof Lamps
  }[] = []
  const lens = (at: T.Vector3, color: number, size: number, key: keyof Lamps) => {
    const material = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false })
    const shell = new T.Mesh(new T.SphereGeometry(0.024, 12, 8), material)
    const glow = new T.Sprite(
      new T.SpriteMaterial({
        map,
        color,
        blending: T.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        fog: false,
        opacity: 0,
      }),
    )
    shell.position.copy(at)
    shell.visible = false
    glow.position.copy(at)
    glow.visible = false
    glow.userData.precompile = 'exterior'
    shell.userData.precompile = 'exterior'
    fixtures.add(shell, glow)
    lenses.push({ shell: material, shellMesh: shell, glow, size, key })
  }
  lens(anchors.navLeft, 0xff2a1c, 0.42, 'nav')
  lens(anchors.navRight, 0x2cff6a, 0.42, 'nav')
  lens(anchors.tail, 0xfff4e2, 0.34, 'nav')
  lens(anchors.strobeLeft, 0xeef4ff, 1.15, 'strobe')
  lens(anchors.strobeRight, 0xeef4ff, 1.15, 'strobe')
  for (const at of anchors.landingLamps) lens(at, 0xfff1d6, 0.72, 'landing')

  // One shadowless landing beam in the scene (constant light count so switching never recompiles).
  // Wingtip strobes use their bright additive glow sprites + shells without adding two scene-wide
  // PointLight shader loops to every terrain, tree and cockpit fragment.
  const beam = new Beam(0xfff0d4, 0, 420, 0.26, 0.45, 1.6)
  beam.layers.enable(1)
  const aim = new T.Object3D()
  beam.target = aim
  scene.add(beam, aim)
  const world = new T.Vector3()
  const forward = new T.Vector3(-0.05, -0.07, -1)

  function update(lamps: Lamps) {
    for (const l of lenses) {
      const level = Math.min(1, lamps[l.key])
      const lit = level > 0.01
      l.shellMesh.visible = lit
      l.glow.visible = lit
      if (lit) {
        l.shell.opacity = level
        l.glow.material.opacity = level
        l.glow.scale.setScalar(l.size * (0.6 + 0.4 * level))
      }
    }
    beam.intensity = 3000 * lamps.landing
    if (lamps.landing > 0.01) {
      root.updateWorldMatrix(true, false)
      beam.position.copy(root.localToWorld(world.copy(anchors.landing)))
      aim.position.copy(root.localToWorld(world.copy(anchors.landing).add(forward)))
    }
  }

  function dispose() {
    fixtures.removeFromParent()
    scene.remove(beam, aim)
    beam.dispose()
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
