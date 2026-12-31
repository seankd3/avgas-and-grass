import * as T from 'three'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { loaded } from '../env/snowCover'
import { random } from '../land'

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
    [0.51, '#d9d8d2'],
    [0.56, '#6b6b66'],
    [1, '#55564f'],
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

// A tileable smooth field: a few sine waves per axis, so the 512 px tile
// wraps without a seam at any UV scale the airframe uses.
function waves(x: number, y: number, k: [number, number, number][]) {
  let sum = 0
  for (const [a, b, phase] of k) sum += Math.sin(a * x + b * y + phase)
  return sum / k.length
}

// Soft cells a few texels across: white noise rounded by box blurs that wrap.
function cells(size: number, seed: number, radius: number, passes: number) {
  const rand = random(seed),
    field = new Float32Array(size * size)
  for (let i = 0; i < field.length; i++) field[i] = rand() - 0.5
  for (let pass = 0; pass < passes; pass++)
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ]) {
      const from = field.slice()
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          let sum = 0
          for (let k = -radius; k <= radius; k++)
            sum += from[((y + k * dy + size) % size) * size + ((x + k * dx + size) % size)]
          field[y * size + x] = sum / (2 * radius + 1)
        }
    }
  return field
}

// Linear data maps: R is height for the pre-baked normal, G scales roughness.
function surface(size: number, height: (x: number, y: number) => number, gloss: (x: number, y: number) => number, strength: number) {
  const c = canvas(size),
    data = c.createImageData(size, size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) data.data.set([height(x, y), gloss(x, y), 0, 255], 4 * (size * y + x))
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
    peel = cells(size, 736, 2, 2),
    turn = (2 * Math.PI) / size
  return surface(
    size,
    (x, y) => 128 + peel[y * size + x] * 70,
    (x, y) =>
      158 +
      14 *
        waves(x * turn, y * turn, [
          [2, 1, 0.3],
          [-1, 3, 1.9],
          [5, 2, 4.1],
        ]),
    0.45,
  )
}

// Doped fabric: the dope fills the weave, but its thickness and the shrink
// between tapes vary slowly. Matte roughness spreads the sky into a broad soft
// band. The height is a faint, irregular cloth tooth with no repeating cell.
function dope() {
  const size = 256,
    tooth = cells(size, 915, 1, 1),
    turn = (2 * Math.PI) / size
  return surface(
    size,
    (x, y) => 128 + tooth[y * size + x] * 34,
    (x, y) =>
      219 +
      12 *
        waves(x * turn, y * turn, [
          [1, 2, 0.8],
          [3, -1, 2.6],
          [2, 4, 5.2],
        ]),
    0.6,
  )
}

// Acrylic from outside. The sheet itself is almost clear, so its opacity is
// whatever it reflects: faint face-on, a bright sky where it curves away.
// One-sided, because the cabin draws its own view out through the panes.
function glazing(envMap: T.Texture) {
  const glass = new T.MeshStandardMaterial({
    color: 0x0c1412, roughness: 0.06, metalness: 0, transparent: true, depthWrite: false, envMap, envMapIntensity: 1,
  })
  glass.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
      float facing = clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
      // Both faces of the sheet give back their Fresnel share, the far one's dimmed by the near, and the
      // tint takes a little more from what stands behind. Light given back was not let through.
      float face = .04 + .96 * pow(1. - facing, 5.), back = 2. * face / (1. + face);
      vec3 shine = reflectedLight.directSpecular + 2. / (1. + face) * reflectedLight.indirectSpecular;
      float cover = clamp(.05 + back, 0., .9);
      outgoingLight = shine / cover;
      diffuseColor.a = cover;
      #include <opaque_fragment>`)
  }
  glass.customProgramCacheKey = () => 'outer-glazing'
  return glass
}

// The sun's map is coarse beside a curved skin a few centimetres off its own outline: seen on foot
// one of its squares covers a hand. Read it from as far off the surface as a tilted square is deep,
// or the skin draws bands of shade across itself.
const seat = 'directionalLightShadows[ i ].shadowNormalBias'
const row = [0, 1, 2].map((k) => `directionalShadowMatrix[ i ][ ${k} ].z`).join(', ')
const shadeSeat = T.ShaderChunk.shadowmap_vertex.replace(seat, `${seat} * (1. + 3.4 * length(cross(shadowWorldNormal, normalize(vec3(${row})))))`)

/** How the airframe's own skin takes light. `lined`: its back shows, bare cloth with the paint only a shadow through it. */
export function skinned<M extends T.MeshStandardMaterial>(paint: M, lined = false): M {
  paint.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', shadeSeat)
    if (!lined) return
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (!gl_FrontFacing) diffuseColor.rgb = vec3(.4, .27, .1) * mix(.72, 1., smoothstep(.02, .3, diffuseColor.g));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (!gl_FrontFacing) roughnessFactor = .96;`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          if (!gl_FrontFacing) material.clearcoat = 0.;
        #endif`)
  }
  paint.customProgramCacheKey = () => (lined ? 'airframe-lined' : 'airframe-skin')
  return paint
}

/** The doped fabric's name, which the paints made from it for each part keep: what can tear, and take tape. */
export const cloth = 'Doped fabric'

export function exteriorFinishes(cabin: Finishes): Finishes {
  const envMap = outdoors(),
    peel = orangePeel(),
    weave = dope()
  const fogged = <M extends T.Material>(src: M): M => {
    const copy = src.clone() as M
    if ('fog' in copy) (copy as M & { fog: boolean }).fog = true
    return copy
  }
  // Fabric and metal share the colour. The difference is in the surface:
  // enamel on formed metal is hard and glossy under a sharp clearcoat, doped
  // fabric is satin with no separate coat.
  const enamel = loaded(fogged(cabin.yellow))
  enamel.color.setHex(0xffb012)
  enamel.envMap = envMap
  enamel.envMapIntensity = 1
  enamel.metalness = 0
  enamel.roughness = 0.5
  enamel.roughnessMap = peel.roughness
  enamel.clearcoat = 0.85
  enamel.clearcoatRoughness = 0.13
  enamel.clearcoatRoughnessMap = null
  enamel.normalMap = peel.normal
  enamel.normalScale = new T.Vector2(1, 1)
  // The finish coats on the fabric are flatted and buffed: the same colour
  // under a thinner, softer gloss.
  const linen = enamel.clone()
  linen.name = cloth
  linen.roughness = 0.62
  linen.roughnessMap = weave.roughness
  linen.clearcoat = 0.5
  linen.clearcoatRoughness = 0.24
  linen.normalMap = weave.normal
  // Exterior fittings see the same sky as the enamel. Preserve the cabin's
  // warm window reflections on the cockpit controls and the inside glass.
  const metal = loaded(fogged(cabin.metal)), rim = fogged(cabin.rim), glass = glazing(envMap),
    polish = fogged(cabin.polish)
  metal.envMap = rim.envMap = polish.envMap = envMap
  polish.roughnessMap = null
  polish.envMapIntensity = 1.1
  metal.color.setHex(0xc8c7c1)
  metal.roughness = 0.51
  metal.envMapIntensity = 0.97
  rim.envMapIntensity = 0.86
  return {
    ...cabin,
    // Separate exterior hardware from interior panel/controls so cockpit materials
    // skip wxIntegrate while struts, gear, tires, glazing and engine still fog in exterior views.
    metal,
    rim,
    seal: fogged(cabin.seal),
    rubber: loaded(fogged(cabin.rubber)),
    red: loaded(fogged(cabin.red)),
    glass,
    polish,
    linen: skinned(linen),
    yellow: skinned(enamel),
  }
}
