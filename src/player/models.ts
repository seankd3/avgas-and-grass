import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { surface } from './finishes'
import { shotgun, revolver } from './weapons'
import { finish } from './clothing'
import { gloveFinish } from './hide'
import { random } from '../land'
import { bake } from '../shapes'
import type { Kind } from './inventory'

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
  const canvasWeave = canvasTexture(128, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h)
    const rng = random(77)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const thread = ((x >> 1) + (y >> 1)) % 2 ? 22 : -22
        const n = 150 + thread + (rng() - 0.5) * 50
        img.data.set([n, n, n, 255], (y * w + x) * 4)
      }
    ctx.putImageData(img, 0, 0)
  }, false)
  const planks = canvasTexture(256, 256, (ctx, w, h) => {
    const rng = random(31)
    for (let i = 0; i < 4; i++) {
      const v = 150 + rng() * 40
      ctx.fillStyle = `rgb(${v},${v * 0.78},${v * 0.5})`
      ctx.fillRect(0, (i * h) / 4, w, h / 4)
      ctx.strokeStyle = 'rgba(90,60,30,0.35)'
      for (let k = 0; k < 9; k++) {
        const y0 = (i * h) / 4 + rng() * (h / 4)
        ctx.beginPath()
        for (let x = 0; x <= w; x += 8) ctx.lineTo(x, y0 + Math.sin(x * 0.03 + k) * 2)
        ctx.stroke()
      }
      ctx.fillStyle = 'rgba(40,25,10,0.8)'
      ctx.fillRect(0, ((i + 1) * h) / 4 - 2, w, 2)
    }
    ctx.fillStyle = 'rgba(25,25,25,0.78)'
    ctx.font = 'bold 30px monospace'
    ctx.textAlign = 'center'
    ctx.fillText('SPRUCE CREEK', w / 2, h * 0.44)
    ctx.font = 'bold 22px monospace'
    ctx.fillText('AIR SVC  N72AK', w / 2, h * 0.6)
  })
  const stencil = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#d8d0b0'
    ctx.font = 'bold 64px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('AVGAS', w / 2, h * 0.58)
  })

  const std = (o: T.MeshStandardMaterialParameters) => new T.MeshStandardMaterial({ envMap: env, envMapIntensity: 1, ...o })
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
    olive: std({ color: 0x46492a, metalness: 0.35, roughness: 0.55, roughnessMap: grain }),
    stencil: std({ color: 0x46492a, metalness: 0.3, roughness: 0.6, map: stencil }),
    red: std({ color: 0x8c1a12, metalness: 0.35, roughness: 0.4, roughnessMap: grain }),
    chrome: std({ color: 0xdadada, metalness: 1, roughness: 0.15 }),
    pine: std({ map: planks, roughness: 0.82, roughnessMap: grain }),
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
    env, ...Object.values(walnut), grain, ...Object.values(steel), canvasWeave, m.leather.map!, m.leather.normalMap!, m.fabric.map!, m.fabric.normalMap!,
    planks, stencil, m.flash.map!, m.glove.map!, m.glove.normalMap!, m.glove.roughnessMap!,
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
  add(root, new RoundedBoxGeometry(w, h, d, 4, 0.02), m.olive, 0, 0, 0)
  // Stamped X on both faces and the label.
  for (const s of [-1, 1]) {
    for (const r of [1, -1]) {
      const rib = boxAt(root, m.olive, (s * w) / 2, -0.02, 0.01, 0.01, 0.5, 0.025)
      rib.rotation.x = r * 0.62
      rib.scale.y = 0.72
    }
    const label = add(root, new T.PlaneGeometry(0.14, 0.14), m.stencil, s * (w / 2 + 0.006), 0.13, 0.05)
    label.rotation.y = (s * Math.PI) / 2
  }
  // Three handles across the top and the spout with its cap.
  for (const z of [-0.07, 0, 0.07]) {
    add(root, new T.CylinderGeometry(0.012, 0.012, 0.008, 24), m.olive, 0, h / 2 + 0.045, z).rotation.x = Math.PI / 2
    for (const s of [-1, 1]) boxAt(root, m.olive, 0, h / 2 + 0.02, z + s * 0.004, 0.012, 0.05, 0.008)
  }
  const handle = boxAt(root, m.olive, 0, h / 2 + 0.05, 0, 0.022, 0.012, 0.17)
  const spout = new T.Group()
  spout.position.set(0, h / 2 + 0.01, -d / 2 + 0.05)
  root.add(spout)
  const neck = add(spout, new T.CylinderGeometry(0.022, 0.024, 0.04, 20), m.olive, 0, 0.01, -0.01)
  neck.rotation.x = -0.6
  const cap = add(spout, new T.CylinderGeometry(0.026, 0.026, 0.02, 20), m.olive, 0, 0.03, -0.025)
  cap.rotation.x = -0.6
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
  const grip = add(root, new T.CylinderGeometry(0.013, 0.013, 0.26, 16), m.rubber, 0, 0.152, 0)
  grip.rotation.z = Math.PI / 2
  return { root, grip }
}

export function crate(m: Materials) {
  const root = new T.Group()
  add(root, new T.BoxGeometry(0.58, 0.38, 0.38), m.pine)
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
    root.add(handle)
    add(root, new T.TubeGeometry(path, 32, 0.011, 10), m.tarp)
    return handle
  })
  return { root, handles }
}

export function itemModel(kind: Kind, m: Materials): T.Group {
  let root: T.Group
  switch (kind) {
    case 'shotgun':
      root = shotgun(m).root
      break
    case 'revolver':
      root = revolver(m).root
      break
    case 'jerrycan':
      root = jerrycan(m).root
      break
    case 'toolbox':
      root = toolbox(m).root
      break
    case 'crate':
      root = crate(m).root
      break
  }
  bake(root, true)
  return root
}

// How each model sits inside its physics box (the box is centered; models have their own origin).
export const modelOffset: Record<Kind, [number, number, number]> = {
  shotgun: [0, 0.015, 0.25],
  revolver: [0, 0, 0.075],
  jerrycan: [0, -0.02, 0],
  toolbox: [0, -0.025, 0],
  crate: [0, 0, 0],
}

export function tarp(m: Materials) {
  const g = new T.PlaneGeometry(2.6, 1.9, 26, 19)
  g.rotateX(-Math.PI / 2)
  const pos = g.attributes.position as T.BufferAttribute
  const rng = random(8)
  for (let i = 0; i < pos.count; i++) pos.setY(i, 0.012 + Math.max(0, Math.sin(pos.getX(i) * 7 + rng()) * 0.01))
  g.computeVertexNormals()
  const o = new T.Mesh(g, m.tarp)
  o.receiveShadow = true
  return o
}
