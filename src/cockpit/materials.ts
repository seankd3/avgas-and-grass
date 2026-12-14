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

// Pre-bake a tangent-space normal map from a height canvas so fragments do one
// normalMap fetch instead of bumpMap's three fetches plus screen-space derivatives.
export function normalMapFromCanvas(
  c: CanvasRenderingContext2D,
  strength: number,
  wrap = true,
  repeat?: [number, number],
  channel = 0,
) {
  const { width: w, height: h } = c.canvas
  const src = c.getImageData(0, 0, w, h).data
  const out = new Uint8Array(w * h * 4)
  const sample = (x: number, y: number) => {
    const u = wrap ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x))
    const v = wrap ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y))
    const idx = (v * w + u) * 4
    if (channel < 0) return (src[idx] * 0.299 + src[idx + 1] * 0.587 + src[idx + 2] * 0.114) / 255
    return src[idx + channel] / 255
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (sample(x - 1, y) - sample(x + 1, y)) * strength
      const ny = (sample(x, y + 1) - sample(x, y - 1)) * strength
      const inv = 1 / Math.hypot(nx, ny, 1)
      const k = (y * w + x) * 4
      out[k] = Math.round(127.5 + 127.5 * nx * inv)
      out[k + 1] = Math.round(127.5 + 127.5 * ny * inv)
      out[k + 2] = Math.round(127.5 + 127.5 * inv)
      out[k + 3] = 255
    }
  }
  const map = new T.DataTexture(out, w, h)
  map.flipY = true
  if (wrap) map.wrapS = map.wrapT = T.RepeatWrapping
  if (repeat) map.repeat.set(repeat[0], repeat[1])
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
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
  const normal = normalMapFromCanvas(c, weave ? 0.5 : 0.25, true, weave ? [2, 4] : undefined)
  return { map, normal }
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
    fog: false,
  })
}

// Surface colour carries broad handling wear. The fine grain in roughness
// and normal relief remains independent so it survives a change in sun angle.
function lining(leather: boolean) {
  const c = canvas(512)
  const rand = random(leather ? 594 : 168)
  const image = c.createImageData(512, 512)
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const u = x / 512,
        v = y / 512
      const edge = Math.min(u, v, 1 - u, 1 - v)
      const n = 14 * Math.sin(9 * u + 3 * v) * Math.sin(20 * v + 5 * u)
      const fold = Math.cos(35 * u + 2 * Math.sin(10 * v))
      const thread = (x + (y >> 1)) % 4 === 0 ? 17 : -6
      const value = leather
        ? 200 + n + (rand() - 0.5) * 59 + 35 * Math.exp(-edge * 32)
        : 202 + n * 0.45 + fold * 6 + thread + (rand() - 0.5) * 47 - 69 * Math.exp(-edge * 26)
      image.data.set([value, value, value, 255], 4 * (512 * y + x))
    }
  }
  c.putImageData(image, 0, 0)
  if (leather) {
    for (let i = 0; i < 370; i++) {
      const x = rand() * 512,
        y = rand() * 512
      c.strokeStyle = i % 3 ? '#3d241930' : '#fff4da4d'
      c.lineWidth = rand() * 1.8
      c.beginPath()
      c.moveTo(x, y)
      c.quadraticCurveTo(x + 7, y - 2, x + 19 * rand(), y + 10 * rand() - 5)
      c.stroke()
    }
  } else {
    for (const x of [112, 390]) {
      c.fillStyle = '#fff5d126'
      c.fillRect(x, 0, 21, 512)
      for (const dx of [0, 20]) {
        c.fillStyle = '#44352866'
        c.fillRect(x + dx, 0, 1, 512)
        c.fillStyle = '#fff5d1bd'
        for (let y = 0; y < 512; y += 6) c.fillRect(x + dx + 1, y, 1, 4)
      }
    }
  }
  return texture(c)
}

export function floorboards() {
  const c = canvas(512, 1024)
  const rng = random(272)
  const shade = c.createLinearGradient(0, 0, 0, 1024)
  shade.addColorStop(0, '#30261b')
  shade.addColorStop(0.22, '#91613c')
  shade.addColorStop(0.58, '#624530')
  shade.addColorStop(1, '#342519')
  c.fillStyle = shade
  c.fillRect(0, 0, 512, 1024)
  for (let i = 0; i < 2800; i++) {
    c.fillStyle = i % 2 ? '#d6a36e29' : '#2b1a0d40'
    c.fillRect(rng() * 512, rng() * 1024, 1 + rng(), rng() ** 3 * 260)
  }
  for (let i = 0; i < 390; i++) {
    c.save()
    c.translate(rng() * 512, rng() * 570)
    c.rotate(rng() - 0.5)
    c.fillStyle = i % 3 ? '#1a171580' : '#f5deab69'
    c.fillRect(0, 0, 1 + rng() * 2, rng() ** 2 * 96)
    c.restore()
  }
  for (let i = 0; i < 120; i++) {
    const x = rng() * 512,
      y = rng() * 450
    c.fillStyle = i % 4 ? '#382d20a8' : '#bb936c8c'
    for (let j = 0; j < 34; j++) {
      c.beginPath()
      c.arc(x + (rng() - 0.5) * 34, y + (rng() - 0.5) * 72, rng() ** 4 * 7, 0, Math.PI * 2)
      c.fill()
    }
  }
  const map = texture(c)
  const normalMap = normalMapFromCanvas(c, 0.55, false, undefined, -1)
  return new T.MeshStandardMaterial({ map, roughness: 0.88, normalMap, fog: false })
}

function wornSteel(chipped = false) {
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
  if (!chipped) return texture(c)
  for (let i = 0; i < 66; i++) {
    const x = rng() * 128,
      y = rng() * 512
    for (let j = 0; j < 10; j++) {
      const u = x + rng() * 7,
        v = y + rng() * 9
      c.fillStyle = '#281e12bc'
      c.fillRect(u - 1, v, 3, 1.5)
      c.fillStyle = '#d7cfb9cb'
      c.fillRect(u, v, 2, 1)
    }
  }
  return texture(c)
}

export function materials() {
  const envMap = cabinLight()
  const { map: noise, normal: noiseNormal } = grain(false)
  const { map: cloth, normal: clothNormal } = grain(true)
  const finish = (color: number, roughness: number, metalness = 0) =>
    new T.MeshStandardMaterial({
      color,
      roughness,
      roughnessMap: noise,
      metalness,
      envMap,
      envMapIntensity: 0.65,
      fog: false,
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
      fog: false,
    })
  const vinyl = (color: number) =>
    new T.MeshStandardMaterial({
      color,
      roughness: 0.96,
      roughnessMap: noise,
      normalMap: noiseNormal,
      normalScale: new T.Vector2(0.65, 0.65),
      envMap,
      envMapIntensity: 0.45,
      fog: false,
    })
  const aluminum = finish(0xb6b2a8, 0.59, 0.78)
  aluminum.normalMap = noiseNormal
  aluminum.normalScale = new T.Vector2(0.2, 0.2)
  const rubber = vinyl(0x252425)
  rubber.roughnessMap = cloth
  const yellow = paint(0xffb218)
  yellow.side = T.DoubleSide
  yellow.normalMap = noiseNormal
  yellow.normalScale = new T.Vector2(0.45, 0.45)
  const linen = finish(0xffb818, 0.98)
  linen.side = T.DoubleSide
  linen.roughnessMap = cloth
  linen.normalMap = clothNormal
  linen.normalScale = new T.Vector2(0.8, 0.8)
  const tube = paint(0xffffff)
  tube.fog = true
  tube.map = wornSteel()
  // Keep the engine exhaust finish separate from the chipped cabin enamel.
  const frame = tube.clone()
  frame.fog = false
  frame.map = wornSteel(true)
  const seat = vinyl(0x985d42)
  seat.map = lining(true)
  const fabric = finish(0xb29972, 1)
  fabric.map = lining(false)
  fabric.envMapIntensity = 0.92
  fabric.roughnessMap = cloth
  fabric.normalMap = clothNormal
  fabric.normalScale = new T.Vector2(0.6, 0.6)
  fabric.side = T.DoubleSide
  const webbing = finish(0x514b39, 1)
  webbing.map = cloth
  webbing.normalMap = clothNormal
  webbing.normalScale = new T.Vector2(0.6, 0.6)
  return {
    tube,
    frame,
    webbing,
    yellow,
    linen,
    rubber,
    red: paint(0xaa2817),
    metal: aluminum,
    rim: finish(0x393b3b, 0.38, 0.6),
    seal: vinyl(0x191b1d),
    stitch: finish(0xb1a180, 0.89),
    pad: vinyl(0x323434),
    seat,
    glass: plexiglass(envMap),
    fabric,
  }
}

export type Finishes = ReturnType<typeof materials>
