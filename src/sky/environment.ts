import * as T from 'three'
import type { skyRadiance } from './scattering'

// The scene is already drawing two views for water and the cabin. Build a
// small radiance cube from the sky integral instead of six more scene draws
// or the renderer's 256px minimum GGX conversion on every lighting change.
export function environment(scene: T.Scene, sky: ReturnType<typeof skyRadiance>) {
  const previous = scene.environment, intensity = scene.environmentIntensity
  const levels = [16, 8, 4, 2].map(size => {
    const faces = Array.from({ length: 6 }, () => new T.DataTexture(
      new Uint16Array(4 * size * size), size, size, T.RGBAFormat, T.HalfFloatType))
    const cube = new T.CubeTexture(faces)
    cube.type = T.HalfFloatType
    return cube
  })
  const map = levels[0]
  map.isPMREMTexture = true
  map.generateMipmaps = false
  map.mipmaps = levels.slice(1)
  scene.environment = map
  const color = new T.Color(), fill = new T.Color(), d = new T.Vector3()
  // Read the sky table between its entries. Its rows follow sqrt(elevation)
  // and its columns sqrt of the angle from the sun, so a texel snapping to
  // the next entry as the sun moves would step the gloss at each rebake.
  const table = sky.map.image.data as Uint16Array, size = sky.map.image.width, row = 4 * size
  const half = T.DataUtils.fromHalfFloat
  const between = (k: number, a: number, b: number) =>
    (1 - a) * ((1 - b) * half(table[k]) + b * half(table[k + 4])) +
    a * ((1 - b) * half(table[k + row]) + b * half(table[k + row + 4]))
  function lookup(y: number, cosAz: number, out: T.Color) {
    const u = (size - 1) * Math.sqrt(Math.min(1, Math.max(0, y)))
    const v = (size - 1) * Math.sqrt(Math.min(1, Math.max(0, 0.5 - 0.5 * cosAz)))
    const j = Math.min(size - 2, Math.floor(u)), i = Math.min(size - 2, Math.floor(v))
    const a = u - j, b = v - i, k = 4 * (j * size + i)
    return out.setRGB(between(k, a, b), between(k + 1, a, b), between(k + 2, a, b))
  }
  let last = Infinity, cover = Infinity
  const under = new T.Color()
  // The cube holds the sky's shape and tint divided by its mean radiance at
  // the last bake. The intensity carries the current mean every frame, so
  // the two-minute rebake refreshes only shape and tint and never steps
  // the brightness of reflections or diffuse fill.
  function update(hours: number, sun: T.Vector3, shade: number, ground: T.Color, exposure: number) {
    const level = Math.max(1e-6, sky.diffuse.g)
    scene.environmentIntensity = 0.36 * exposure * level
    const scale = 1 / level
    // The ground below changes as the viewer moves on. A step this small does not show.
    const turned = Math.abs(ground.r * scale - under.r) + Math.abs(ground.b * scale - under.b) > 0.06 * (under.r + under.b)
    if (Math.abs(hours - last) < 1 / 30 && Math.abs(cover - shade) < 0.05 && !turned) return
    last = hours
    cover = shade
    under.copy(ground).multiplyScalar(scale)
    for (const [lod, cube] of levels.entries()) {
      for (const [face, image] of cube.images.entries()) {
        const n = image.image.width, data = image.image.data!
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n; i++) {
            const u = (2 * i + 1) / n - 1, v = (2 * j + 1) / n - 1
            // Three flips the X axis for uploaded (non-render-target) cubes.
            switch (face) {
              case 0: d.set(-1, -v, -u); break
              case 1: d.set(1, -v, u); break
              case 2: d.set(-u, 1, v); break
              case 3: d.set(-u, -1, -v); break
              case 4: d.set(-u, -v, 1); break
              default: d.set(u, -v, -1)
            }
            d.normalize()
            const azimuth = (d.x * sun.x + d.z * sun.z) /
              Math.sqrt((1 - d.y ** 2) * (1 - sun.y ** 2))
            // Approximate the wide lobes by the cosine-weighted hemisphere
            // with a ground return. Keep the narrow lobes directional.
            fill.copy(ground).lerp(sky.diffuse, 0.5 + 0.5 * d.y)
            if (d.y < 0) color.copy(ground)
            else lookup(d.y, azimuth, color).lerp(sky.diffuse, shade)
            color.lerp(fill, Math.min(1, (lod / 2) ** 2)).multiplyScalar(scale)
            const k = 4 * (j * n + i)
            data[k] = T.DataUtils.toHalfFloat(color.r)
            data[k+1] = T.DataUtils.toHalfFloat(color.g)
            data[k+2] = T.DataUtils.toHalfFloat(color.b)
            data[k+3] = 0x3c00
          }
        }
      }
    }
    map.needsUpdate = true
  }
  function dispose() {
    if (scene.environment === map) {
      scene.environment = previous
      scene.environmentIntensity = intensity
    }
    map.dispose()
  }
  return { update, dispose }
}
