import * as T from 'three'
import { anchors } from '../airframe/lights'
import { sealedBeam } from '../airframe/wing'

export type Lamps = { nav: number; strobe: number; landing: number }

function painted(size: number, stops: [number, string][]) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  for (const [at, colour] of stops) r.addColorStop(at, colour)
  g.fillStyle = r
  g.fillRect(0, 0, size, size)
  const t = new T.CanvasTexture(c)
  t.colorSpace = T.SRGBColorSpace
  return t
}

// The veil a bright point throws across the eye: a small hot core that falls away quickly, then a
// wide faint skirt that runs out to nothing without an edge. The skirt is far fainter than one step of
// an ordinary picture, so it is held in half floats. Added to the scene, it all but vanishes by day.
function veil() {
  const size = 128, data = new Uint16Array(4 * size * size).fill(T.DataUtils.toHalfFloat(1))
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const r = Math.min(1, Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2))
      data[4 * (y * size + x) + 3] = T.DataUtils.toHalfFloat((1 - r * r) ** 3 / (1 + (r / 0.085) ** 2))
    }
  const t = new T.DataTexture(data, size, size, T.RGBAFormat, T.HalfFloatType)
  t.minFilter = t.magFilter = T.LinearFilter
  t.needsUpdate = true
  return t
}
// The front of a lit sealed beam: the filament's bright patch in the bowl, thinning to a warm rim.
const bowl = () => painted(128, [
  [0, '#ffffff'], [0.3, '#fffaf0'], [0.62, '#f2dfbd'], [0.86, '#c79f6a'], [1, '#6e5030'],
])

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
  const map = veil(), front = bowl()
  // Each lamp is its own modelled lens, lit all over, and the veil round it.
  const lenses: { mount: T.Group; shell: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>; glow: T.Sprite; key: keyof Lamps; level: number }[] = []
  const eye = new T.Vector3(), at = new T.Vector3(), ahead = new T.Vector3()
  // `bright`: the lens against a sunlit white wall. `reach`: how wide its veil is close by, m.
  const lens = (key: keyof Lamps, place: T.Vector3, shape: T.BufferGeometry, color: number, bright: number, reach: number, forward = false) => {
    const material = new T.MeshBasicMaterial({ map: forward ? front : null, transparent: true, opacity: 0, depthWrite: false, fog: false, side: T.DoubleSide })
    material.color.setHex(color).multiplyScalar(bright)
    const shell = new T.Mesh(shape, material)
    const glow = new T.Sprite(
      new T.SpriteMaterial({ map, color, blending: T.AdditiveBlending, depthWrite: false, opacity: 0, fog: false }),
    )
    // The damage view (src/airframe/damage.ts) moves a lamp with the skin it is let into, and hides one that has broken.
    const mount = new T.Group()
    mount.name = 'Lamp'
    mount.position.copy(place)
    if (forward) glow.position.z -= 0.03
    shell.visible = glow.visible = false
    const lamp = { mount, shell, glow, key, level: 0 }
    // The veil belongs to the eye, so it keeps a least size in the view as the lamp draws away. A
    // sealed beam only dazzles whoever stands in front of it.
    glow.onBeforeRender = (_r, _s, camera) => {
      const e = glow.matrixWorld.elements
      eye.setFromMatrixPosition(camera.matrixWorld).sub(at.setFromMatrixPosition(glow.matrixWorld))
      const away = eye.length()
      const facing = forward ? Math.max(0, eye.dot(ahead.set(0, 0, -1).transformDirection(root.matrixWorld)) / away) : 1
      const size = Math.max(reach, away * 0.026 * reach ** 0.5) * (forward ? 0.35 + 0.65 * facing ** 6 : 1)
      e[0] = e[5] = e[10] = size
      e[1] = e[2] = e[4] = e[6] = e[8] = e[9] = 0
      glow.material.opacity = lamp.level * (forward ? Math.min(1, 0.12 * facing + facing ** 8) : 1) * (1 - T.MathUtils.smoothstep(away, 250, 700))
    }
    mount.add(shell, glow)
    fixtures.add(mount)
    lenses.push(lamp)
    return mount
  }
  const nav = new T.SphereGeometry(1, 20, 12).scale(0.0246, 0.0236, 0.0536)
  const bulb = new T.SphereGeometry(1, 16, 10)
  lens('nav', anchors.navLeft, nav, 0xff1a0a, 1.9, 0.42)
  lens('nav', anchors.navRight, nav, 0x1eff62, 2.6, 0.42)
  lens('nav', anchors.tail, bulb.clone().scale(0.0196, 0.0196, 0.0166), 0xffe6c2, 4, 0.36)
  const flash = bulb.scale(0.0206, 0.0216, 0.0266)
  lens('strobe', anchors.strobeLeft, flash, 0xeaf1ff, 30, 2.2)
  lens('strobe', anchors.strobeRight, flash, 0xeaf1ff, 30, 2.2)
  const face = sealedBeam()
  const beams = anchors.landingLamps.map(({ x, y, z }) => lens('landing', new T.Vector3(x, y, z + 0.0122), face, 0xfff0d8, 9, 0.75, true))

  // One shadowless landing beam in the scene (constant light count so switching never recompiles).
  // Wingtip strobes use their bright additive glow sprites + shells without adding two scene-wide
  // PointLight shader loops to every terrain, tree and cockpit fragment.
  // The hot spot of a sealed beam thins all the way out to a wide, dim spill. It falls off more
  // gently than the inverse square: the eye stops down as the pool nears and grows bright.
  const beam = new T.SpotLight(0xfff3e0, 0, 520, 0.4, 1, 1.05)
  beam.layers.enable(1)
  const aim = new T.Object3D()
  beam.target = aim
  scene.add(beam, aim)
  const world = new T.Vector3()
  const forward = new T.Vector3(-0.05, -0.07, -1)

  function update(lamps: Lamps) {
    for (const l of lenses) {
      l.level = Math.min(1, lamps[l.key])
      l.shell.visible = l.glow.visible = l.level > 0.01
      l.shell.material.opacity = l.level
    }
    const lit = beams.filter((b) => b.visible)
    beam.intensity = (240 * lamps.landing * lit.length) / beams.length
    if (beam.intensity > 2) {
      root.updateWorldMatrix(true, false)
      // Between the lamps that still burn.
      const from = lit.reduce((sum, b) => sum.addScaledVector(b.position, 1 / lit.length), at.set(0, 0, 0))
      beam.position.copy(root.localToWorld(world.copy(from)))
      aim.position.copy(root.localToWorld(world.copy(from).add(forward)))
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
    front.dispose()
  }
  return { update, dispose }
}
