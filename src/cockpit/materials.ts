import * as T from 'three'
import { random } from '../land'

export function canvas(width: number, height = width) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  return el.getContext('2d')!
}

export function texture(c: CanvasRenderingContext2D) {
  const map = new T.CanvasTexture(c.canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// Broad strips of sky, sunlit windows and dark upholstery in the polished hardware.
// Three prefilters this once, without a reflection camera or a scene-wide light change.
function cabinLight() {
  const c = canvas(256, 128)
  const sky = c.createLinearGradient(0, 0, 0, 128)
  for (const [at, color] of [
    [0, '#445469'],
    [0.31, '#bedcee'],
    [0.49, '#ffe6bd'],
    [0.52, '#74624c'],
    [0.65, '#241815'],
    [1, '#0c0b09'],
  ] as const)
    sky.addColorStop(at, color)
  c.fillStyle = sky
  c.fillRect(0, 0, 256, 128)
  c.fillStyle = '#161a1f'
  c.fillRect(0, 0, 256, 26)
  for (const x of [9, 72, 112, 137, 195, 245]) c.fillRect(x, 26, 5, 45)
  c.fillStyle = '#fffefa'
  c.fillRect(38, 30, 12, 28)
  const map = texture(c)
  map.mapping = T.EquirectangularReflectionMapping
  return map
}

function grain(weave: boolean) {
  const rng = random(346)
  const c = canvas(256)
  const data = c.createImageData(256, 256)
  for (let i = 0; i < 256 * 256; i++) {
    const thread = weave ? ((i & 2) === ((i >> 8) & 2) ? 40 : -40) : 0
    const n = 153 + (rng() - 0.5) * 105 + thread
    data.data.set([n, n, n, 255], i * 4)
  }
  c.putImageData(data, 0, 0)
  const map = new T.CanvasTexture(c.canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  if (weave) map.repeat.set(2, 4)
  return map
}

function plexiglass(envMap: T.Texture) {
  const c = canvas(1024, 512)
  const rng = random(928)
  const tint = c.createLinearGradient(0, 0, 0, 512)
  tint.addColorStop(0, '#97c3da21')
  tint.addColorStop(0.24, '#dceffc08')
  tint.addColorStop(0.73, '#f8ead405')
  tint.addColorStop(1, '#b8d4e523')
  c.fillStyle = tint
  c.fillRect(0, 0, 1024, 512)
  // A few incomplete wiping arcs and pits catch the light, mostly by the seal.
  for (let i = 0; i < 220; i++) {
    c.beginPath()
    c.strokeStyle = 'rgba(255,247,218,' + rng() * 0.16 + ')'
    const start = 3.2 + rng() * 2.9
    c.arc(502, 531, 160 + rng() * 530, start, start + rng() ** 3 * 0.32)
    c.lineWidth = 0.25 + rng() * 0.5
    c.stroke()
  }
  for (let i = 0; i < 950; i++) {
    c.fillStyle = rng() > 0.5 ? '#48332129' : '#fff9db44'
    c.fillRect(rng() * 1024, rng() * 512, 1.4 * rng(), rng() * 1.4)
  }
  return new T.MeshStandardMaterial({
    map: texture(c),
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    envMap,
    roughness: 0.13,
    envMapIntensity: 0.48,
    forceSinglePass: true,
  })
}

function wornSteel() {
  const c = canvas(128, 512)
  const rng = random(430)
  const shade = c.createLinearGradient(0, 0, 0, 512)
  shade.addColorStop(0, '#343431')
  shade.addColorStop(0.17, '#737366')
  shade.addColorStop(0.53, '#686d66')
  shade.addColorStop(0.9, '#555951')
  shade.addColorStop(1, '#38382f')
  c.fillStyle = shade
  c.fillRect(0, 0, 128, 512)
  for (let j = 0; j < 280; j++) {
    c.save()
    c.translate(rng() * 128, rng() * 512)
    c.rotate(rng() - 0.5)
    c.fillStyle = j % 4 ? '#3a352e45' : '#e1d8c666'
    c.fillRect(0, 0, rng() * 2, rng() ** 4 * 13)
    c.restore()
  }
  return texture(c)
}

export function materials() {
  const envMap = cabinLight()
  const noise = grain(false)
  const cloth = grain(true)
  const finish = (color: number, roughness: number, metalness = 0) =>
    new T.MeshStandardMaterial({
      color,
      roughness,
      roughnessMap: noise,
      metalness,
      envMap,
      envMapIntensity: 0.65,
    })
  const paint = (color: number) =>
    new T.MeshPhysicalMaterial({
      color,
      roughness: 0.72,
      roughnessMap: noise,
      clearcoat: 0.32,
      clearcoatRoughness: 0.29,
      metalness: 0.24,
      envMap,
      envMapIntensity: 0.68,
    })
  const vinyl = (color: number) =>
    new T.MeshStandardMaterial({
      color,
      roughness: 0.96,
      roughnessMap: noise,
      bumpMap: noise,
      bumpScale: 0.00018,
      envMap,
      envMapIntensity: 0.45,
    })
  const aluminum = finish(0xb6b2a8, 0.59, 0.78)
  aluminum.bumpMap = noise
  aluminum.bumpScale = 0.000045
  const rubber = vinyl(0x252425)
  rubber.roughnessMap = cloth
  const yellow = paint(0xffb218)
  yellow.side = T.DoubleSide
  yellow.bumpMap = noise
  yellow.bumpScale = 0.00012
  const linen = finish(0xffb818, 0.98)
  linen.side = T.DoubleSide
  linen.bumpMap = linen.roughnessMap = cloth
  linen.bumpScale = 0.00034
  const tube = paint(0xffffff)
  tube.map = wornSteel()
  return {
    tube,
    yellow,
    linen,
    rubber,
    red: paint(0xaa2817),
    metal: aluminum,
    rim: finish(0x393b3b, 0.38, 0.6),
    seal: vinyl(0x191b1d),
    stitch: finish(0xb1a180, 0.89),
    pad: vinyl(0x323434),
    seat: vinyl(0x72432c),
    glass: plexiglass(envMap),
    fabric: new T.MeshStandardMaterial({
      color: 0xc1ae8d,
      roughness: 0.99,
      bumpMap: cloth,
      bumpScale: 0.00042,
      map: cloth,
      side: T.DoubleSide,
    }),
  }
}

export type Finishes = ReturnType<typeof materials>
