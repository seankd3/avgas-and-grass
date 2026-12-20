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
  const scale = strength / 255
  // Keep just three rows of heights. Pad their ends so the same four reads work
  // at the seams, and keep luminance in doubles until the final byte conversion.
  function readRow(y: number, row: Float64Array) {
    let i = y * w * 4
    if (channel < 0) {
      for (let x = 1; x <= w; x++, i += 4)
        row[x] = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114
    } else {
      for (let x = 1; x <= w; x++, i += 4) row[x] = src[i + channel]
    }
    row[0] = row[wrap ? w : 1]
    row[w + 1] = row[wrap ? 1 : w]
  }
  let above = new Float64Array(w + 2)
  let current = new Float64Array(w + 2)
  let below = new Float64Array(w + 2)
  function writeRow(k: number) {
    for (let x = 1; x <= w; x++, k += 4) {
      const nx = (current[x - 1] - current[x + 1]) * scale
      const ny = (below[x] - above[x]) * scale
      const inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1)
      out[k] = (127.5 + nx * inv + 0.5) | 0
      out[k + 1] = (127.5 + ny * inv + 0.5) | 0
      out[k + 2] = (127.5 + inv + 0.5) | 0
      out[k + 3] = 255
    }
  }
  readRow(wrap ? h - 1 : 0, above)
  readRow(0, current)
  for (let y = 0; y < h; y++) {
    readRow(y + 1 < h ? y + 1 : wrap ? 0 : y, below)
    writeRow(y * w * 4)
    const spare = above
    above = current
    current = below
    below = spare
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
  const buf = data.data
  for (let i = 0; i < 256 * 256; i++) {
    const thread = weave ? ((i & 2) === ((i >> 8) & 2) ? 40 : -40) : 0
    const n = 153 + (rng() - 0.5) * 105 + thread
    const o = i << 2
    buf[o] = n
    buf[o + 1] = n
    buf[o + 2] = n
    buf[o + 3] = 255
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

// Smooth value noise that tiles across the map, in -1..1.
function field(rand: () => number, cells: number) {
  const g = new Float64Array(cells * cells)
  for (let i = 0; i < g.length; i++) g[i] = rand() * 2 - 1
  return (u: number, v: number) => {
    const x = u * cells,
      y = v * cells,
      i = Math.floor(x),
      j = Math.floor(y)
    const sx = (x - i) ** 2 * (3 - 2 * (x - i)),
      sy = (y - j) ** 2 * (3 - 2 * (y - j))
    // Both linings sample [0, 1), so only the right and lower neighbours can wrap.
    const right = i + 1 === cells ? 0 : i + 1
    const row = j * cells
    const next = j + 1 === cells ? 0 : row + cells
    const top = g[row + i] + (g[row + right] - g[row + i]) * sx
    const bottom = g[next + i] + (g[next + right] - g[next + i]) * sx
    return top + (bottom - top) * sy
  }
}

// Surface colour carries broad handling wear. The fine grain in roughness and normal relief
// remains independent so it survives a change in sun angle. Both maps keep their contrast low
// at the scale of a few texels, so a lining panel across the cabin settles to an even tone.
//
// The vinyl: sun-faded saddle brown, rubbed lighter at the edges of each panel, with a dull
// thumb-polished patch where the belt latch rests (the cushion's middle, see outfit.ts) and a
// stitched repair in its front corner on the door side.
function vinylLining(c: CanvasRenderingContext2D, rand: () => number) {
  const broad = field(rand, 5),
    mottle = field(rand, 19),
    pebble = field(rand, 170)
  const image = c.createImageData(512, 512)
  const pixels = image.data
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const u = x / 512,
        v = y / 512
      const edge = Math.min(u, v, 1 - u, 1 - v)
      const value = 197 + 10 * broad(u, v) + 5 * mottle(u, v) + 5 * pebble(u, v) + (rand() - 0.5) * 4 + 12 * Math.exp(-edge * 16)
      const k = 4 * (512 * y + x)
      pixels[k] = pixels[k + 1] = pixels[k + 2] = value
      pixels[k + 3] = 255
    }
  c.putImageData(image, 0, 0)
  // Soft creases: a dark fold with a faint lit lip beside it.
  for (let i = 0; i < 46; i++) {
    const x = rand() * 512,
      y = rand() * 512,
      dx = 14 + rand() * 30,
      dy = (rand() - 0.5) * 20
    for (const [shift, color] of [
      [0, '#3d241926'],
      [1.4, '#fff1d614'],
    ] as const) {
      c.strokeStyle = color
      c.lineWidth = 1 + rand() * 1.2
      c.beginPath()
      c.moveTo(x, y + shift)
      c.quadraticCurveTo(x + dx / 2, y + dy + shift + (rand() - 0.5) * 8, x + dx, y + dy / 2 + shift)
      c.stroke()
    }
  }
  // Where the latch rubs: the grain polished flat and the brown worn toward tan.
  const rub = c.createRadialGradient(256, 250, 4, 256, 250, 54)
  rub.addColorStop(0, '#f2dcc038')
  rub.addColorStop(0.65, '#e9d0b01c')
  rub.addColorStop(1, '#e9d0b000')
  c.save()
  c.translate(256, 250)
  c.scale(1, 0.52)
  c.translate(-256, -250)
  c.fillStyle = rub
  c.fillRect(190, 140, 132, 220)
  c.restore()
  for (let i = 0; i < 14; i++) {
    c.strokeStyle = '#fff3df18'
    c.lineWidth = 0.8
    c.beginPath()
    c.ellipse(256 + (rand() - 0.5) * 30, 250 + (rand() - 0.5) * 10, 18 + rand() * 24, 5 + rand() * 8, 0, Math.PI * (1 + rand()), Math.PI * (1.3 + rand()))
    c.stroke()
  }
  // The repair: a newer, less faded piece, its edge lifted a little and its stitches pulled in.
  c.fillStyle = '#5a2c1630'
  c.beginPath()
  c.roundRect(340, 99, 74, 54, 7)
  c.fill()
  c.strokeStyle = '#fff0d424'
  c.lineWidth = 1
  c.beginPath()
  c.roundRect(340.5, 98.5, 74, 54, 7)
  c.stroke()
  c.setLineDash([2.2, 1.8])
  c.strokeStyle = '#26170e70'
  c.beginPath()
  c.roundRect(344, 103, 66, 46, 5)
  c.stroke()
  c.setLineDash([])
}

export const stringerHeights = [-0.145, 0.112] as const

// The cloth: a sun-faded tan lining laced to the longerons at the top and bottom of each panel and
// sewn at two seams near the uprights. Between laces the edge sags; from each lace short draw
// lines pull into the cloth, and a few long tension lines run across the field.
function clothLining(c: CanvasRenderingContext2D, rand: () => number) {
  const broad = field(rand, 6),
    slub = field(rand, 64)
  // The scalloped edge repeats every lace. Evaluate one span per row.
  const sag = new Float64Array(32)
  const scallop = new Float64Array(32)
  for (let x = 0; x < 32; x++) sag[x] = Math.abs(Math.sin((Math.PI * (x - 16)) / 32))
  const image = c.createImageData(512, 512)
  const pixels = image.data
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 32; x++) {
      const reach = 5 + 9 * sag[x]
      scallop[x] = -13 * sag[x] * (Math.exp(-y / reach) + Math.exp(-(511 - y) / reach))
    }
    for (let x = 0; x < 512; x++) {
      const u = x / 512,
        v = y / 512
      const edge = Math.min(u, v, 1 - u, 1 - v)
      const thread = ((x ^ y) & 1 ? 2.5 : -2.5) + ((y >> 1) & 1 ? 1.5 : -1.5)
      const value =
        168 + 9 * (1 - v) ** 2 + 6 * broad(u, v) + 3 * slub(u, v) + thread +
        (rand() - 0.5) * 6 + scallop[x & 31] - 34 * Math.exp(-edge * 28)
      const k = 4 * (512 * y + x)
      pixels[k] = pixels[k + 1] = pixels[k + 2] = value
      pixels[k + 3] = 255
    }
  }
  c.putImageData(image, 0, 0)
  const line = (color: string | CanvasGradient, width: number, points: number[]) => {
    c.strokeStyle = color
    c.lineWidth = width
    c.beginPath()
    c.moveTo(points[0], points[1])
    c.quadraticCurveTo(points[2], points[3], points[4], points[5])
    c.stroke()
  }
  // Draw lines from each lace, top and bottom, fading into the panel.
  for (let x = 16; x < 512; x += 32)
    for (const [y0, dir] of [
      [1, 1],
      [511, -1],
    ])
      for (const s of [-1, 1]) {
        const reach = 26 + rand() * 18,
          spread = s * (10 + rand() * 9)
        const fade = c.createLinearGradient(x, y0, x + spread, y0 + dir * reach)
        fade.addColorStop(0, '#3a2b1e2e')
        fade.addColorStop(1, '#3a2b1e00')
        line(fade, 1.6, [x, y0, x + spread * 0.4, y0 + dir * reach * 0.5, x + spread, y0 + dir * reach])
        const lit = c.createLinearGradient(x, y0, x + spread, y0 + dir * reach)
        lit.addColorStop(0, '#fff4dc1e')
        lit.addColorStop(1, '#fff4dc00')
        line(lit, 1.2, [x + s * 1.5, y0, x + spread * 0.4 + s * 1.5, y0 + dir * reach * 0.5, x + spread + s * 1.5, y0 + dir * reach])
      }
  // Double lockstitch either side of each raised stringer. The face
  // of the sidewall box runs from y = .315 to -.347 in cabin space.
  for (const height of stringerHeights) {
    const y = (0.315 - height) * 512 / 0.662
    const ridge = c.createLinearGradient(0, y - 16, 0, y + 16)
    ridge.addColorStop(0, '#261b1200')
    ridge.addColorStop(0.35, '#fff5d435')
    ridge.addColorStop(0.69, '#24170b52')
    ridge.addColorStop(1, '#261b1200')
    c.fillStyle = ridge
    c.fillRect(0, y - 16, 512, 32)
    for (const edge of [y - 8, y + 8])
      for (let x = 0; x < 512; x += 4) {
        c.fillStyle = '#27191388'
        c.fillRect(x, edge, 3.4, 1.9)
        c.fillStyle = '#f8e6bdad'
        c.fillRect(x, edge - 0.4, 2.8, 1.1)
      }
  }
  // Long tension lines between the seams.
  for (let i = 0; i < 9; i++) {
    const x = 150 + rand() * 60,
      y = 60 + rand() * 390,
      length = 120 + rand() * 120,
      rise = (rand() - 0.5) * 50
    line('#3a2b1e14', 3, [x, y, x + length / 2, y + rise / 2 + (rand() - 0.5) * 14, x + length, y + rise])
    line('#fff4dc10', 2, [x, y + 2.5, x + length / 2, y + rise / 2 + 2.5, x + length, y + rise + 2.5])
  }
  // Seams near the uprights: a crease, the ridges of the turned allowance, the stitch line and
  // small puckers where the thread has drawn the cloth in.
  for (const x of [138, 374]) {
    c.fillStyle = '#fff4dc14'
    c.fillRect(x - 6, 0, 4, 512)
    c.fillRect(x + 3, 0, 4, 512)
    c.fillStyle = '#2e22174d'
    c.fillRect(x - 1, 0, 2, 512)
    c.fillStyle = '#e8d9bb38'
    for (let y = 1; y < 512; y += 5) c.fillRect(x + 4, y, 1, 3)
    c.strokeStyle = '#3a2b1e1c'
    c.lineWidth = 1
    for (let y = 3; y < 512; y += 7) {
      c.beginPath()
      c.moveTo(x - 2, y)
      c.lineTo(x - 7, y + 4)
      c.moveTo(x + 2, y)
      c.lineTo(x + 8, y + 4)
      c.stroke()
    }
  }
}

function lining(leather: boolean) {
  const c = canvas(512)
  ;(leather ? vinylLining : clothLining)(c, random(leather ? 594 : 168))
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
  if (!chipped) return c
  // Worn primer around a smaller core of exposed metal, mostly near the
  // welded ends. Drag marks follow the length of the tube.
  for (let i = 0; i < 58; i++) {
    const x = rng() * 128,
      y = 256 + (i % 2 ? 1 : -1) * 256 * Math.sqrt(rng())
    c.fillStyle = '#d2c19755'
    c.fillRect(x, y, 1.3, 4 + rng() ** 3 * 25)
    for (let j = 0; j < 7; j++) {
      const u = x + rng() * 5,
        v = y + rng() * 9
      c.fillStyle = '#503a22bc'
      c.fillRect(u - 0.8, v - 0.5, 2.8, 2.4)
      c.fillStyle = '#d7cfb9bf'
      c.fillRect(u, v, 1.6, 1.3)
    }
  }
  return c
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
  tube.map = texture(wornSteel())
  // Keep the engine exhaust finish separate from the chipped cabin enamel.
  const frame = tube.clone()
  frame.fog = false
  const enamel = wornSteel(true)
  frame.map = texture(enamel)
  frame.normalMap = normalMapFromCanvas(enamel, -0.43)
  frame.metalness = 0.1
  frame.clearcoatRoughness = 0.22
  frame.envMapIntensity = 0.94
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
  webbing.userData.precompile = 'cabin'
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
