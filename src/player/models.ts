import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { surface } from './finishes'
import { shotgun, revolver } from './weapons'
import { finish } from './clothing'
import { gloveFinish } from './hide'
import { rod } from '../shapes'
import { random } from '../land'
import { bake } from '../shapes'
import type { Kit } from './inventory'

export { shotgun, revolver, shellModel, type Shotgun, type Revolver } from './weapons'

type Paint = (ctx: CanvasRenderingContext2D, w: number, h: number) => void
function canvasTexture(w: number, h: number, paint: Paint, srgb = true) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  paint(c.getContext('2d')!, w, h)
  const t = new T.CanvasTexture(c)
  if (srgb) t.colorSpace = T.SRGBColorSpace
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.anisotropy = 8
  return t
}
function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, base: number, spread: number) {
  const rng = random(seed)
  const img = ctx.createImageData(w, h)
  for (let i = 0; i < w * h; i++) {
    const n = base + (rng() - 0.5) * spread
    img.data.set([n, n, n, 255], i * 4)
  }
  ctx.putImageData(img, 0, 0)
}

// Materials and textures for one session of the module; everything here is disposed with it.
export function materials() {
  // A sky and a forest floor for reflections, so metal reads as metal outdoors.
  const env = canvasTexture(512, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    for (const [at, c] of [
      [0, '#1d3d6b'],
      [0.3, '#5f8fc0'],
      [0.47, '#f2d7b0'],
      [0.5, '#7d7a5c'],
      [0.56, '#3d4330'],
      [1, '#1a1a14'],
    ] as const)
      g.addColorStop(at, c)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    const rng = random(91)
    ctx.fillStyle = '#26301f'
    for (let x = 0; x < w; x += 3) {
      const t = 6 + rng() * 22
      ctx.fillRect(x, h * 0.5 - t, 3, t)
    }
    const sun = ctx.createRadialGradient(w * 0.62, h * 0.38, 0, w * 0.62, h * 0.38, 26)
    sun.addColorStop(0, 'rgba(255,248,225,1)')
    sun.addColorStop(1, 'rgba(255,220,170,0)')
    ctx.fillStyle = sun
    ctx.fillRect(0, 0, w, h)
  })
  env.mapping = T.EquirectangularReflectionMapping
  env.wrapS = env.wrapT = T.ClampToEdgeWrapping

  const walnut = surface(true), steel = surface(false)
  const grain = canvasTexture(128, 128, (ctx, w, h) => speckle(ctx, w, h, 5, 150, 90), false)
  const canvasWeave = canvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h)
      const rng = random(77)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const thread = ((x >> 1) + (y >> 1)) % 2 ? 22 : -22
          const n = 150 + thread + (rng() - 0.5) * 50
          img.data.set([n, n, n, 255], (y * w + x) * 4)
        }
      ctx.putImageData(img, 0, 0)
    },
    false,
  )
  const planks = canvasTexture(768, 512, (c, w, h) => {
    const rng = random(31)
    for (let i = 0; i < 4; i++) {
      const y = (i * h) / 4
      c.fillStyle = ['#b9905d', '#b58b55', '#c79f68', '#b9966a'][i]
      c.fillRect(0, y, w, h / 4)
      const knot = 130 + rng() * 508
      for (let j = 0; j < 190; j++) {
        const v = (rng() * h) / 4
        c.strokeStyle = j % 3 ? '#562f172d' : '#f9d49842'
        c.lineWidth = 0.4 + rng() * 1.5
        c.beginPath()
        for (let x = 0; x <= w; x += 6) {
          const r = (x - knot) / 71
          c.lineTo(
            x,
            y +
              v +
              3 * Math.sin(0.021 * x + i + v * 0.03) +
              15 * Math.sin((v - 64) * 0.043) * Math.exp(-r * r) +
              rng(),
          )
        }
        c.stroke()
      }
      c.beginPath()
      c.ellipse(knot, y + 64, 17, 5, 0.053, 0, Math.PI * 2)
      c.fillStyle = '#633b2482'
      c.fill()
      c.fillStyle = '#442b1b'
      c.fillRect(0, y, w, 3)
      c.fillStyle = '#ffe3b682'
      c.fillRect(0, y + 3, w, 2)
    }
    c.fillStyle = '#221c16da'
    c.font = '900 74px monospace'
    c.textAlign = 'center'
    c.fillText('SPRUCE CREEK', w / 2, 226)
    c.font = 'bold 51px monospace'
    c.fillText('AIR SVC   N72AK', w / 2, 338)
    for (let i = 0; i < 6500; i++) {
      c.fillStyle = i % 2 ? '#fff8bc42' : '#46281639'
      c.fillRect(rng() * w, rng() * h, 1 + rng() * 6, 1)
    }
  })
  const stencil = canvasTexture(256, 128, (c, w, h) => {
    c.fillStyle = '#383c25'
    c.fillRect(0, 0, w, h)
    c.strokeStyle = c.fillStyle = '#ded2ac'
    c.strokeRect(5, 5, w - 10, h - 10)
    c.textAlign = 'center'
    c.font = '900 57px sans-serif'
    c.fillText('AVGAS', 128, 68)
    c.font = 'bold 24px monospace'
    c.fillText('20 L   /   100LL', 128, 105)
    const rng = random(809)
    c.fillStyle = '#472d1d85'
    for (let i = 0; i < 700; i++) c.fillRect(w * rng(), h * rng(), rng() * 3, 1 + rng() * 2)
  })
  function chipped(base: string) {
    return canvasTexture(512, 512, (c, w, h) => {
      const rng = random(321)
      c.fillStyle = base
      c.fillRect(0, 0, w, h)
      for (let i = 0; i < 2600; i++) {
        const u = rng(),
          v = rng()
        const x = w * (i % 2 ? u : u ** 4),
          y = h * (i % 2 ? 1 - v ** 4 : v)
        c.fillStyle = i % 5 ? '#160e0d26' : '#ffeacc31'
        c.fillRect(x, y, 1 + rng() * 2, 1 + 17 * rng() ** 5)
        if (Math.min(x, y, w - x, h - y) > 18 || rng() > 0.19) continue
        for (let j = 0; j < 13; j++) {
          c.fillStyle = j < 7 ? '#291e15bd' : '#d1b89d97'
          c.fillRect(x + 6 * rng(), y + 5 * rng(), 3 * rng(), 1 + 2 * rng())
        }
      }
    })
  }
  const olive = chipped('#545733'),
    red = chipped('#9b291a')
  const std = (o: T.MeshStandardMaterialParameters) =>
    new T.MeshStandardMaterial({ envMap: env, envMapIntensity: 1, ...o })
  const m = {
    env,
    blued: std({ ...steel, vertexColors: true, metalness: 0.88, roughness: 0.47, envMapIntensity: 1.45 }),
    parkerized: std({ color: 0x34362f, metalness: 0.75, roughness: 0.62, roughnessMap: grain }),
    stainless: std({ ...steel, vertexColors: true, metalness: 0.9, roughness: 0.41, envMapIntensity: 1.22 }),
    bore: std({ color: 0x050505, metalness: 0.6, roughness: 0.6 }),
    walnut: new T.MeshPhysicalMaterial({
      ...walnut,
      roughness: 0.58,
      clearcoat: 0.55,
      clearcoatRoughness: 0.35,
      envMap: env,
    }),
    rubber: std({ color: 0x151515, roughness: 0.92 }),
    brass: std({ color: 0xc89a48, metalness: 1, roughness: 0.24 }),
    copper: std({ color: 0xb8714a, metalness: 1, roughness: 0.3 }),
    lead: std({ color: 0x6f7173, metalness: 0.6, roughness: 0.55 }),
    hull: std({ color: 0x9a1f1a, roughness: 0.42 }),
    orange: std({ color: 0xff6a12, roughness: 0.4, emissive: 0x401200 }),
    leather: finish(false),
    glove: gloveFinish(),
    fabric: finish(true),
    olive: std({
      map: olive,
      bumpMap: olive,
      bumpScale: 0.001,
      metalness: 0.35,
      roughness: 0.55,
      roughnessMap: grain,
    }),
    stencil: std({ metalness: 0.3, roughness: 0.6, map: stencil }),
    red: std({
      map: red,
      bumpMap: red,
      bumpScale: 0.001,
      metalness: 0.35,
      roughness: 0.4,
      roughnessMap: grain,
    }),
    chrome: std({ color: 0xdadada, metalness: 0.89, roughness: 0.38, roughnessMap: grain }),
    pine: std({ map: planks, bumpMap: planks, bumpScale: 0.0014, roughness: 0.82, roughnessMap: grain }),
    batten: std({ color: 0x6d4f2e, roughness: 0.85, roughnessMap: grain }),
    tarp: std({ color: 0x4d5235, roughness: 0.95, bumpMap: canvasWeave, bumpScale: 1.2 }),
    flash: new T.MeshBasicMaterial({
      color: 0xffddac,
      forceSinglePass: true,
      transparent: true,
      opacity: 0,
      blending: T.AdditiveBlending,
      depthWrite: false,
      side: T.DoubleSide,
      map: canvasTexture(128, 128, (ctx, w, h) => {
        const rng = random(55)
        ctx.translate(w / 2, h / 2)
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w / 2)
        g.addColorStop(0, 'rgba(255,255,250,1)')
        g.addColorStop(0.18, 'rgba(255,232,160,0.92)')
        g.addColorStop(0.47, 'rgba(255,145,48,0.45)')
        g.addColorStop(1, 'rgba(255,70,10,0)')
        ctx.fillStyle = g
        ctx.globalAlpha = 0.62
        ctx.fillRect(-w / 2, -h / 2, w, h)
        ctx.globalAlpha = 0.5
        for (let i = 0; i < 22; i++) {
          ctx.rotate(0.23 + rng() * 0.32)
          ctx.beginPath()
          ctx.moveTo(-4 - 14 * rng(), 0)
          const reach = -h * (0.16 + rng() * 0.33)
          ctx.bezierCurveTo(-12, -19, 4, reach + 9, rng() * 17, reach)
          ctx.quadraticCurveTo(6, -24, 12, 0)
          ctx.fill()
          ctx.beginPath()
          ctx.arc(rng() * 13, reach, 0.7 + rng() * 2, 0, Math.PI * 2)
          ctx.fill()
        }
      }),
    }),
    textures: [] as T.Texture[],
  }
  m.textures = [
    env,
    ...Object.values(walnut),
    grain,
    ...Object.values(steel),
    canvasWeave,
    m.leather.map!,
    m.leather.normalMap!,
    m.fabric.map!,
    m.fabric.normalMap!,
    planks,
    stencil,
    olive,
    red,
    m.flash.map!,
    m.glove.map!,
    m.glove.normalMap!,
    m.glove.roughnessMap!,
  ]
  return m
}
export type Materials = ReturnType<typeof materials>

// Small builders.
function add(parent: T.Object3D, geo: T.BufferGeometry, mat: T.Material, x = 0, y = 0, z = 0) {
  const o = new T.Mesh(geo, mat)
  o.position.set(x, y, z)
  o.castShadow = true
  o.receiveShadow = true
  parent.add(o)
  return o
}
const boxAt = (p: T.Object3D, mat: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) =>
  add(p, new T.BoxGeometry(w, h, d), mat, x, y, z)

export function jerrycan(m: Materials) {
  const root = new T.Group()
  const h = 0.47,
    d = 0.35,
    w = 0.17
  add(root, new RoundedBoxGeometry(w, h, d, 2, 0.026), m.olive)
  add(root, new RoundedBoxGeometry(w + 0.003, 0.023, d + 0.004, 1, 0.01), m.olive, 0, -0.219)
  add(root, new RoundedBoxGeometry(0.014, h + 0.005, d + 0.004, 1, 0.007), m.olive)
  for (const side of [-1, 1]) {
    for (const k of [-1, 1])
      rod(
        root,
        m.olive,
        [side * 0.082, -0.172, k * 0.124],
        [side * 0.082, 0.104, -k * 0.124],
        0.011,
        0.011,
        8,
      )
    const label = add(root, new T.PlaneGeometry(0.151, 0.076), m.stencil, side * 0.086, 0.157, 0)
    label.rotation.y = (side * Math.PI) / 2
  }
  for (const x of [-0.046, 0, 0.046]) {
    const curve = new T.CatmullRomCurve3(
      [
        [-0.088, 0.225],
        [-0.08, 0.271],
        [-0.061, 0.285],
        [0.082, 0.285],
        [0.117, 0.276],
        [0.136, 0.223],
      ].map(([z, y]) => new T.Vector3(x, y, z)),
    )
    add(root, new T.TubeGeometry(curve, 13, 0.011, 8), m.olive)
  }
  const handle = new T.Object3D()
  handle.position.set(0, 0.285, 0)
  const spout = new T.Group()
  spout.position.set(0, h / 2 + 0.01, -d / 2 + 0.05)
  const cap = new T.Object3D()
  cap.position.set(0, 0.03, -0.025)
  spout.add(cap)
  const neck = new T.Group()
  neck.position.copy(spout.position)
  neck.rotation.x = -0.6
  root.add(neck)
  for (const [y, r, l] of [
    [0, 0.034, 0.046],
    [0.021, 0.037, 0.009],
    [0.031, 0.032, 0.016],
    [0.04, 0.035, 0.006],
  ])
    add(neck, new T.CylinderGeometry(r, r, l, 20), m.olive, 0, y)
  boxAt(neck, m.olive, 0, 0.05, 0, 0.014, 0.012, 0.084)
  for (const x of [-0.018, 0.018]) boxAt(neck, m.olive, x, 0.045, 0.026, 0.005, 0.019, 0.045)
  bake(root, true)
  root.add(handle, spout)
  return { root, handle, spout, cap }
}

export function toolbox(m: Materials) {
  const root = new T.Group()
  add(root, new RoundedBoxGeometry(0.5, 0.17, 0.22, 3, 0.012), m.red, 0, -0.03, 0)
  const lid = add(root, new RoundedBoxGeometry(0.5, 0.06, 0.22, 3, 0.02), m.red, 0, 0.075, 0)
  lid.scale.set(1, 1, 0.98)
  boxAt(root, m.chrome, 0, 0.05, 0.111, 0.48, 0.006, 0.002)
  for (const s of [-1, 1]) {
    boxAt(root, m.chrome, s * 0.18, 0.04, 0.112, 0.035, 0.045, 0.006)
    boxAt(root, m.chrome, s * 0.14, 0.13, 0, 0.012, 0.04, 0.012)
  }
  for (const side of [-1, 1]) {
    const x = side * 0.18
    boxAt(root, m.rubber, x, 0.036, 0.116, 0.02, 0.032, 0.003)
    rod(root, m.chrome, [x - 0.019, 0.048, 0.119], [x + 0.019, 0.048, 0.119], 0.004)
    boxAt(root, m.chrome, x, 0.026, 0.119, 0.016, 0.027, 0.005)
    rod(root, m.chrome, [x, 0.037, 0.119], [x, 0.037, 0.124], 0.003)
    boxAt(root, m.chrome, side * 0.14, 0.105, 0, 0.043, 0.008, 0.036)
    rod(root, m.chrome, [side * 0.14, 0.151, 0], [side * 0.124, 0.151, 0], 0.015)
    boxAt(root, m.rubber, side * 0.19, -0.116, 0, 0.057, 0.009, 0.184)
    rod(root, m.chrome, [x - 0.026, 0.045, -0.11], [x + 0.026, 0.045, -0.11], 0.006)
  }
  boxAt(root, m.rubber, 0, 0.05, -0.11, 0.464, 0.005, 0.006)
  for (let i = -6; i <= 6; i++)
    rod(root, m.rubber, [i * 0.017 - 0.002, 0.152, 0], [i * 0.017 + 0.002, 0.152, 0], 0.014, 0.014, 12)
  rod(root, m.rubber, [-0.13, 0.152, 0], [0.13, 0.152, 0], 0.013, 0.013, 16)
  bake(root, true)
  const grip = new T.Object3D()
  grip.position.y = 0.152
  root.add(grip)
  return { root, grip }
}

export function crate(m: Materials) {
  const root = new T.Group()
  add(root, new RoundedBoxGeometry(0.58, 0.38, 0.38, 1, 0.004), m.pine)
  for (const side of [-1, 1]) {
    for (const k of [-1, 1]) {
      add(root, new RoundedBoxGeometry(0.036, 0.014, 0.38, 1, 0.004), m.batten, side * 0.235, k * 0.19, 0)
      for (const end of [-1, 1]) {
        rod(
          root,
          m.tarp,
          [side * 0.235, k * 0.195, end * 0.143],
          [side * 0.235, k * 0.199, end * 0.143],
          0.005,
        )
        rod(root, m.tarp, [side * 0.285, k * 0.17, end * 0.205], [side * 0.285, k * 0.17, end * 0.209], 0.005)
      }
      add(
        root,
        new T.TorusGeometry(0.017, 0.004, 5, 14),
        m.batten,
        side * 0.291,
        0.082,
        k * 0.096,
      ).rotation.y = Math.PI / 2
    }
  }
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ])
    boxAt(root, m.batten, (x * 0.58) / 2, 0, (z * 0.38) / 2, 0.035, 0.4, 0.035)
  for (const y of [-1, 1]) {
    boxAt(root, m.batten, 0, (y * 0.38) / 2, 0.19, 0.6, 0.035, 0.012)
    boxAt(root, m.batten, 0, (y * 0.38) / 2, -0.19, 0.6, 0.035, 0.012)
  }
  // The rope pulls taut in the middle, leaving room between the
  // knuckles and the planks. Use the same handles on the stowed crate.
  const handles = [-1, 1].map(side => {
    const path = new T.CurvePath<T.Vector3>()
    const points = [[0.286, 0.082, -0.096], [0.345, 0.145, -0.063],
      [0.345, 0.145, 0.063], [0.286, 0.082, 0.096]].map(([x, y, z]) => new T.Vector3(x * side, y, z))
    for (let i = 1; i < points.length; i++) path.add(new T.LineCurve3(points[i - 1], points[i]))
    const handle = new T.Object3D()
    handle.name = side < 0 ? 'Left rope' : 'Right rope'
    handle.position.lerpVectors(points[1], points[2], 0.5)
    add(root, new T.TubeGeometry(path, 24, 0.011, 8), m.tarp)
    return handle
  })
  bake(root, true)
  root.add(...handles)
  return { root, handles }
}

export function itemModel(kind: Kit, m: Materials): T.Group {
  let root: T.Group
  switch (kind) {
    case 'shotgun':
      root = shotgun(m).root
      break
    case 'revolver':
      root = revolver(m).root
      break
    case 'jerrycan':
      return jerrycan(m).root
    case 'toolbox':
      return toolbox(m).root
    case 'crate':
      return crate(m).root
  }
  // Far props can share the same steel shader. Vertex tints retain the
  // two finishes and leave a batch for the moving parts now frozen in place.
  root.traverse((o) => {
    if (o instanceof T.Mesh && o.material === m.stainless) o.material = m.blued
  })
  bake(root, true)
  return root
}

// How each model sits inside its physics box (the box is centered; models have their own origin).
export const modelOffset: Record<Kit, [number, number, number]> = {
  shotgun: [0, 0.015, 0.25],
  revolver: [0, 0, 0.075],
  jerrycan: [0, -0.02, 0],
  toolbox: [0, -0.025, 0],
  crate: [0, 0, 0],
}

export function tarp(m: Materials) {
  // Reuse the pilot's woven fabric. Put the mesh stations at the turned hem,
  // its recessed seam and the two creases left from folding the sheet away.
  const edge = [0, 0.006, 0.05, 0.056, 0.073]
  const rise = [0.012, 0.018, 0.016, 0.0135], shade = [0.48, 1.14, 0.86, 0.56]
  const foldX = -0.53, foldZ = -0.06
  const cut = (half: number, middle: number[]) =>
    [...edge.map(d => d - half), ...middle, ...edge.map(d => half - d).reverse()]
  const xs = cut(1.3, [-1.13, -0.88, -0.64, -0.57, foldX, -0.49, -0.21, 0.09, 0.33, 0.55, 0.82, 1, 1.14])
  const zs = cut(0.95, [-0.74, -0.44, -0.11, foldZ, -0.021, 0.19, 0.5, 0.77])
  const pos: number[] = [], uv: number[] = [], colors: number[] = [], index: number[] = []
  const olive = new T.Color(0x565938)
  function point(x: number, y: number, z: number, tone: number, color = olive) {
    pos.push(x, y, z)
    uv.push(x * 8, -z * 8)
    colors.push(color.r * tone, color.g * tone, color.b * tone)
  }
  const n = xs.length
  for (let j = 0; j < zs.length; j++) for (let i = 0; i < n; i++) {
    const u = xs[i], v = zs[j]
    const hem = Math.min(i, n - 1 - i, j, zs.length - 1 - j)
    const x = u + 0.033 * Math.sin(4 * v + u) * (1 - u * u / 1.69) - 0.012 * u * (1 + Math.cos(9 * v - u))
    const z = v + 0.023 * Math.cos(6 * u - v) * (1 - v * v / 0.9025) - 0.012 * v * (1 + Math.sin(8 * u + v))
    const crease = u === foldX ? 0.5 + 0.5 * Math.sin(6 * v) : v === foldZ ? 0.5 + 0.5 * Math.cos(5 * u) : 0
    const slack = Math.sin(11 * u + 5 * v) * Math.cos(13 * v - u)
    const y = (rise[hem] ?? 0.0135) + (hem ? 0.0015 * slack + 0.0025 * crease : 0)
    const fade = 0.12 * Math.sin(3 * u - 2 * v) + 0.09 * Math.cos(9 * v + u)
    const tone = (shade[hem] ?? 1) + 0.15 * slack + 0.25 * crease + fade
    point(x, y, z, tone)
  }

  // The corner cell wraps around the rolled, tarnished lip of a grommet.
  // Leave the centre open and stitch the ring to the cloth, with no decals.
  function eyelet(corners: number[]) {
    const [a, , c] = corners
    const x = (pos[3 * a] + pos[3 * c]) / 2, z = (pos[3 * a + 2] + pos[3 * c + 2]) / 2
    const start = pos.length / 3
    for (const [r, y, paint] of [[0.016, 0.015, 0x322f20], [0.013, 0.018, 0x957647],
      [0.009, 0.019, 0xb89860], [0.006, 0.012, 0x201f19]]) {
      const color = new T.Color(paint)
      for (let i = 0; i < 8; i++) {
        const angle = -(i + 3) * Math.PI / 4
        point(x + r * Math.cos(angle), y, z + r * Math.sin(angle), 1, color)
      }
    }
    for (let i = 0; i < 4; i++) {
      const left = corners[i], right = corners[(i + 1) % 4], mid = start + 2 * i + 1
      index.push(left, right, mid, left, mid, mid - 1, right, start + (2 * i + 2) % 8, mid)
    }
    for (let ring = start; ring < pos.length / 3 - 8; ring += 8) for (let i = 0; i < 8; i++) {
      const u = ring + i, v = ring + (i + 1) % 8
      index.push(u, v, u + 8, v, v + 8, u + 8)
    }
  }
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + n
    if ((i === 1 || i === n - 3) && (j === 1 || j === zs.length - 3)) eyelet([a, b, b + 1, a + 1])
    else index.push(a, b, a + 1, b, b + 1, a + 1)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  const o = new T.Mesh(g, m.fabric)
  o.receiveShadow = true
  return o
}
