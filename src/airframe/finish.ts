import * as T from 'three'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { aileronEnd, flapEnd, hingeZ } from './planform'
import { stabilizerY } from './tail'

// One static, low-frequency reflection for the walkaround. Unlike the cabin's
// window strips, this gives curved surfaces a cool sky and a dark tree line.
// Direct sun and shadows still come from the weather system.
function outdoors() {
  const c = canvas(512, 256)
  const gradient = c.createLinearGradient(0, 0, 0, 256)
  for (const [t, color] of [
    [0, '#567da9'],
    [0.3, '#a2c7e0'],
    [0.445, '#f5f4e8'],
    [0.51, '#e9dfc9'],
    [0.56, '#675c49'],
    [1, '#413f3b'],
  ] as const)
    gradient.addColorStop(t, color)
  c.fillStyle = gradient
  c.fillRect(0, 0, 512, 256)
  const rand = random(632)
  for (let i = 0; i < 512; i++) {
    const a = (i * Math.PI) / 256
    c.fillStyle = '#58666c'
    c.fillRect(i, 110 + 9 * Math.sin(4 * a) + 4 * Math.cos(11 * a) + rand() * 2, 1, 27)
    c.fillStyle = '#292e22'
    c.fillRect(i, 121 + Math.sin(17 * a) * 2 - rand() * 5, 1, 13 + rand() * 7)
  }
  // Uneven banks of reflected sky leave a travelling highlight on turned
  // hardware instead of a uniform white stripe all the way round the hub.
  for (let i = 0; i < 24; i++) {
    const x = rand() * 512, y = 45 + rand() * 55, r = 11 + rand() * 47
    for (const dx of [-512, 0, 512]) {
      c.save()
      c.translate(x + dx, y)
      c.scale(1, 0.29)
      const cloud = c.createRadialGradient(0, 0, 0, 0, 0, r)
      cloud.addColorStop(0, i % 3 ? '#fffdf2c0' : '#4c607e80')
      cloud.addColorStop(1, '#ffffff00')
      c.fillStyle = cloud
      c.fillRect(-r, -r, r * 2, r * 2)
      c.restore()
    }
  }
  const map = texture(c)
  map.mapping = T.EquirectangularReflectionMapping
  return map
}

// A tileable gloss field. With integer frequencies and a power-of-two
// texture, each sine has only one row's worth of distinct phases.
function waves(size: 256 | 512, terms: [number, number, number][]) {
  const turn = (2 * Math.PI) / size
  const curves = terms.map(([a, b, phase]) => ({
    a, b, samples: Float64Array.from({ length: size }, (_, i) => Math.sin(i * turn + phase)),
  }))
  return (x: number, y: number) => {
    let sum = 0
    for (const { a, b, samples } of curves) sum += samples[(a * x + b * y) & (size - 1)]
    return sum / curves.length
  }
}

// Soft cells a few texels across: white noise rounded by box blurs that wrap.
function cells(size: number, seed: number, radius: number, passes: number) {
  const rand = random(seed),
    field = new Float32Array(size * size)
  for (let i = 0; i < field.length; i++) field[i] = rand() - 0.5
  // Blend one row with a sliding window. Store its result in a column,
  // so the second pass also reads contiguous rows and restores the axes.
  const scratch = new Float32Array(field.length)
  const span = 2 * radius + 1
  function blur(from: Float32Array, into: Float32Array) {
    for (let y = 0; y < size; y++) {
      const row = y * size
      let sum = 0
      for (let k = -radius; k <= radius; k++) sum += from[row + ((k + size) % size)]
      let leave = size - radius, enter = radius + 1
      for (let x = 0; x < size; x++) {
        into[x * size + y] = sum / span
        sum += from[row + enter] - from[row + leave]
        if (++enter === size) enter = 0
        if (++leave === size) leave = 0
      }
    }
  }
  for (let pass = 0; pass < passes; pass++) {
    blur(field, scratch)
    blur(scratch, field)
  }
  return field
}

// Linear data maps: R is height for the pre-baked normal, G scales roughness.
function surface(size: number, height: (x: number, y: number) => number, gloss: (x: number, y: number) => number, strength: number) {
  const c = canvas(size),
    data = c.createImageData(size, size)
  const pixels = data.data
  let i = 0
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++, i += 4) {
      pixels[i] = height(x, y)
      pixels[i + 1] = gloss(x, y)
      pixels[i + 3] = 255
    }
  c.putImageData(data, 0, 0)
  const roughness = new T.CanvasTexture(c.canvas)
  roughness.wrapS = roughness.wrapT = T.RepeatWrapping
  return { roughness, normal: normalMapFromCanvas(c, strength, true) }
}

// Start part-specific normal bakes with the same paint tooth between
// fasteners, stitching and edge tapes. The source is surface()'s RG tile.
export function baseRelief(paint: T.MeshStandardMaterial, width: number, height = width) {
  const c = canvas(width, height)
  c.fillStyle = c.createPattern(paint.roughnessMap!.image as HTMLCanvasElement, 'repeat')!
  c.fillRect(0, 0, width, height)
  return c
}

// Enamel on formed metal: a fine orange peel under a hard clearcoat. Gloss
// varies only a little, so the sky stays a narrow strip that the peel and the
// panel's curvature break up.
function orangePeel() {
  const size = 512,
    peel = cells(size, 736, 2, 2)
  const gloss = waves(size, [
    [2, 1, 0.3],
    [-1, 3, 1.9],
    [5, 2, 4.1],
  ])
  return surface(
    size,
    (x, y) => 128 + peel[y * size + x] * 330,
    (x, y) => 158 + 14 * gloss(x, y),
    0.45,
  )
}

// Doped fabric: the dope fills the weave, but its thickness and the shrink
// between tapes vary slowly. Matte roughness spreads the sky into a broad soft
// band. The height is a faint, irregular cloth tooth with no repeating cell.
function dope() {
  const size = 256,
    tooth = cells(size, 915, 1, 1)
  const gloss = waves(size, [
    [1, 2, 0.8],
    [3, -1, 2.6],
    [2, 4, 5.2],
  ])
  return surface(
    size,
    (x, y) => 128 + tooth[y * size + x] * 120,
    (x, y) => 219 + 12 * gloss(x, y),
    0.6,
  )
}

export function exteriorFinishes(cabin: Finishes): Finishes {
  const envMap = outdoors(),
    peel = orangePeel(),
    cloth = dope()
  const fogged = <M extends T.Material>(src: M): M => {
    const copy = src.clone() as M
    if ('fog' in copy) (copy as M & { fog: boolean }).fog = true
    return copy
  }
  // Fabric and metal share the colour. The difference is in the surface:
  // enamel on formed metal reflects through a thin clearcoat, doped
  // fabric is satin with no separate coat.
  const enamel = fogged(cabin.yellow)
  enamel.color.setHex(0xfeb318)
  enamel.envMap = envMap
  enamel.envMapIntensity = 1
  enamel.metalness = 0.02
  enamel.roughness = 0.62
  enamel.roughnessMap = peel.roughness
  // Spread the reflection on the enamel. A narrow highlight on a
  // slender strut can flash white as the wing rolls past the sun.
  enamel.clearcoat = 0.48
  enamel.clearcoatRoughness = 0.34
  enamel.clearcoatRoughnessMap = peel.roughness
  enamel.normalMap = peel.normal
  enamel.normalScale = new T.Vector2(1, 1)
  const linen = fogged(cabin.yellow)
  linen.color.setHex(0xffb51a)
  linen.envMap = envMap
  linen.envMapIntensity = 0.84
  linen.metalness = 0
  // The green channel scales the finish again. Leave enough sheen for
  // the sky to roll over a rib without giving fabric a separate coat.
  linen.roughness = 0.55
  linen.roughnessMap = cloth.roughness
  linen.clearcoat = 0
  linen.clearcoatRoughnessMap = null
  linen.normalMap = cloth.normal
  linen.normalScale = new T.Vector2(1, 1)
  // Exterior fittings see the same sky as the enamel. Preserve the cabin's
  // warm window reflections on the cockpit controls and the inside glass.
  const metal = fogged(cabin.metal), rim = fogged(cabin.rim), glass = fogged(cabin.glass)
  metal.envMap = rim.envMap = glass.envMap = envMap
  metal.color.setHex(0xc8c7c1)
  metal.roughness = 0.51
  metal.envMapIntensity = 0.97
  rim.envMapIntensity = 0.86
  glass.envMapIntensity = 0.74
  return {
    ...cabin,
    // Separate exterior hardware from interior panel/controls so cockpit materials
    // skip wxIntegrate while struts, gear, tires, glazing and engine still fog in exterior views.
    metal,
    rim,
    seal: fogged(cabin.seal),
    rubber: fogged(cabin.rubber),
    red: fogged(cabin.red),
    glass,
    linen,
    yellow: enamel,
  }
}

// Paint-specific occlusion while all hinges are neutral. Keep the moving
// sun shadow and specular reflection out of this diffuse tint.
export function shadeJunctions(root: T.Group, enamel: T.MeshPhysicalMaterial) {
  if (!enamel.envMap) return
  const byPaint = new Map<T.MeshPhysicalMaterial, T.Mesh[]>()
  const seen = new Set<T.BufferGeometry>(), shared = new Set<T.BufferGeometry>()
  root.traverse((part) => {
    if (!(part instanceof T.Mesh)) return
    if (seen.has(part.geometry)) shared.add(part.geometry)
    seen.add(part.geometry)
    for (const paint of Array.isArray(part.material) ? part.material : [part.material]) {
      if (!(paint instanceof T.MeshPhysicalMaterial) || paint.envMap !== enamel.envMap ||
          paint.transparent || paint.vertexColors) continue
      const users = byPaint.get(paint) ?? []
      users.push(part)
      byPaint.set(paint, users)
    }
  })

  root.updateWorldMatrix(true, false)
  const inverse = root.matrixWorld.clone().invert()
  for (const [paint, users] of byPaint) {
    // A per-vertex tint belongs to one placement. Keep instances, multi-
    // material parts and any authored colours on their original resources.
    const skins = users.filter((part) => {
      const { position, normal, color } = part.geometry.attributes
      return part.material === paint && !(part instanceof T.InstancedMesh) &&
        !(part instanceof T.BatchedMesh) && !(part instanceof T.SkinnedMesh) &&
        !(part.geometry instanceof T.InstancedBufferGeometry) && !color &&
        position?.itemSize === 3 && normal?.itemSize === 3 && position.count === normal.count
    })
    if (!skins.length) continue
    const finish = skins.length === users.length ? paint : paint.clone()
    finish.vertexColors = true
    for (const skin of skins) {
      if (shared.has(skin.geometry)) skin.geometry = skin.geometry.clone()
      skin.material = finish
      skin.updateWorldMatrix(true, false)
      tintSkin(skin.geometry, new T.Matrix4().multiplyMatrices(inverse, skin.matrixWorld))
    }
  }
}

// Broad, soft footprints in aircraft metres. The warm component is light
// returning from the adjacent yellow surface.
const tailCenterZ = 3.92, tailReach = 0.98
const wingCenterZ = 0.18, wingReach = 1.33, gapZ = hingeZ - 0.047

function tintSkin(geometry: T.BufferGeometry, toAircraft: T.Matrix4) {
  const { position, normal } = geometry.attributes
  const point = new T.Vector3(), facing = new T.Vector3()
  const basis = new T.Matrix3().getNormalMatrix(toAircraft)
  const aligned = basis.equals(new T.Matrix3())
  // Normalized RGBA fits one four-byte vertex slot. Alpha stays opaque.
  const data = new Uint8Array(position.count * 4).fill(255)
  for (let i = 0, j = 0; i < position.count; i++, j += 4) {
    point.fromBufferAttribute(position, i).applyMatrix4(toAircraft)
    const x = Math.abs(point.x), { y, z } = point
    let shade = 0
    if (z > tailCenterZ - tailReach) {
      // The fin shades the stabilizers, which in turn shade its foot.
      facing.fromBufferAttribute(normal, i)
      if (!aligned) facing.applyNormalMatrix(basis)
      const span = (z - tailCenterZ) / tailReach, rise = y - stabilizerY
      const fin = Math.max(0, facing.y) / (1 + 15 * x * x)
      const deck = Math.abs(facing.x) / (1 + 30 * rise * rise)
      shade = (1 - span * span) * (0.33 * fin + 0.29 * deck)
    } else if (Math.abs(z - wingCenterZ) < wingReach) {
      if (y > 0.94 && x > flapEnd && x < aileronEnd) {
        const seam = z - gapZ
        shade = 0.23 / (1 + 1000 * seam * seam)
      }
      if (x < 1.38) {
        facing.fromBufferAttribute(normal, i)
        if (!aligned) facing.applyNormalMatrix(basis)
        const span = (z - wingCenterZ) / wingReach, drop = 1 - y
        const wing = drop > 0
          ? Math.min(drop * 9, 1) * (0.22 + 0.11 * facing.y) / (1 + 3.5 * drop * drop)
          : 0
        const root = x - 0.4
        const cabin = y > 0.68 ? 0.34 * Math.max(0, -facing.y) / (1 + 9 * root * root) : 0
        shade += (1 - span * span) * (wing + cabin)
      }
    }
    if (shade < 0.002) continue
    data[j] = 255.5 - 212 * shade
    data[j + 1] = 255.5 - 245 * shade
    data[j + 2] = 255.5 - 255 * shade
  }
  geometry.setAttribute('color', new T.BufferAttribute(data, 4, true))
}
