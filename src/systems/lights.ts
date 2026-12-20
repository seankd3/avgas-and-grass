import { Beam } from '../tsl/localLights'
import * as T from 'three'
import { anchors } from '../airframe/lights'

export type Lamps = { nav: number; strobe: number; landing: number }

// Store radiance in linear HDR. A small bright source drives the existing
// bloom pass, with a much fainter skirt for light scattered by the air.
// Averaging radiance in the mips keeps a distant, subpixel flash visible.
function glowTexture() {
  const size = 128
  const pixels = new Uint16Array(size * size * 4)
  const one = T.DataUtils.toHalfFloat(1)
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) * 2 / size - 1
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * 2 / size - 1
      const r2 = u * u + v * v
      const k = (y * size + x) * 4
      pixels[k + 3] = one
      if (r2 >= 1) continue
      // Retain the original integrated flux (0.12 across the quad).
      const core = 49 * Math.exp(-r2 / 0.055 ** 2)
      const air = 0.33 / (1 + 76 * r2) ** 2 + 0.008 / (1 + 7 * r2) ** 2
      const light = T.DataUtils.toHalfFloat((core + air) * (1 - r2) ** 2)
      pixels[k] = pixels[k + 1] = pixels[k + 2] = light
    }
  }
  const t = new T.DataTexture(pixels, size, size, T.RGBAFormat, T.HalfFloatType)
  t.generateMipmaps = true
  t.minFilter = T.LinearMipmapLinearFilter
  t.magFilter = T.LinearFilter
  t.needsUpdate = true
  return t
}

// Slip a thin luminous skin over the cast lenses. The reflector keeps
// its own shading under the glass, brightest across the central filament.
function litLens(radii: [number, number, number], flash: boolean) {
  const geometry = new T.SphereGeometry(1, 16, 12)
  const positions = geometry.getAttribute('position')
  const light = new Float32Array(positions.count * 3)
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i)
    const band = 1 - y * y
    const value = (0.14 + 0.62 * band + 1.2 * band ** 12) * (flash ? 6 : 1)
    light.fill(value, i * 3, i * 3 + 3)
  }
  geometry.setAttribute('color', new T.BufferAttribute(light, 3))
  return geometry.scale(...radii)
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
  const lens = (at: T.Vector3, color: number, size: number, key: keyof Lamps, radii: [number, number, number]) => {
    const material = new T.MeshBasicMaterial({
      color, vertexColors: true, blending: T.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false,
    })
    const shell = new T.Mesh(litLens(radii, key === 'strobe'), material)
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
  const nav: [number, number, number] = [0.025, 0.024, 0.054]
  const strobe: [number, number, number] = [0.021, 0.022, 0.027]
  lens(anchors.navLeft, 0xff2a1c, 0.42, 'nav', nav)
  lens(anchors.navRight, 0x2cff6a, 0.42, 'nav', nav)
  lens(anchors.tail, 0xfff4e2, 0.34, 'nav', [0.02, 0.02, 0.017])
  lens(anchors.strobeLeft, 0xeef4ff, 1.15, 'strobe', strobe)
  lens(anchors.strobeRight, 0xeef4ff, 1.15, 'strobe', strobe)
  for (const at of anchors.landingLamps) lens(at, 0xfff1d6, 0.72, 'landing', [0.054, 0.04, 0.01])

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
