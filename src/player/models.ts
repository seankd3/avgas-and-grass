import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { random } from '../land'
import type { Kind } from './inventory'

// Procedural, physically based models of what the player handles. Guns point down -z with the
// origin at the firing hand; `sight` is the height of the sight line above that origin.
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

  const walnut = canvasTexture(512, 128, (ctx, w, h) => {
    const rng = random(17)
    ctx.fillStyle = '#4a2a16'
    ctx.fillRect(0, 0, w, h)
    for (let i = 0; i < 70; i++) {
      const y0 = rng() * h,
        a = 2 + rng() * 9,
        f = 0.004 + rng() * 0.02,
        ph = rng() * 7
      ctx.strokeStyle = `rgba(${20 + rng() * 30},${10 + rng() * 14},${4},${0.25 + rng() * 0.4})`
      ctx.lineWidth = 0.6 + rng() * 2.2
      ctx.beginPath()
      for (let x = 0; x <= w; x += 4) ctx.lineTo(x, y0 + Math.sin(x * f + ph) * a + Math.sin(x * f * 3.1) * a * 0.3)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgba(140,80,40,0.12)'
    for (let i = 0; i < 400; i++) ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 6, 1)
  })
  const grain = canvasTexture(128, 128, (ctx, w, h) => speckle(ctx, w, h, 5, 150, 90), false)
  const brushed = canvasTexture(256, 64, (ctx, w, h) => {
    const rng = random(23)
    ctx.fillStyle = '#8a8a8a'
    ctx.fillRect(0, 0, w, h)
    for (let i = 0; i < 500; i++) {
      const v = 100 + rng() * 80
      ctx.fillStyle = `rgb(${v},${v},${v})`
      ctx.fillRect(rng() * w, rng() * h, 20 + rng() * 120, 1)
    }
  }, false)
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
  const plaid = canvasTexture(128, 128, (ctx, w, h) => {
    // Red and black buffalo check wool.
    ctx.fillStyle = '#7d1a14'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(14,10,10,0.82)'
    ctx.fillRect(0, 0, w / 2, h)
    ctx.fillRect(0, 0, w, h / 2)
    ctx.fillStyle = 'rgba(10,8,8,0.6)'
    ctx.fillRect(0, 0, w / 2, h / 2)
    const rng = random(4)
    for (let i = 0; i < 1500; i++) {
      ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.25)' : 'rgba(200,120,100,0.12)'
      ctx.fillRect(rng() * w, rng() * h, 1, 2)
    }
  })
  plaid.repeat.set(3, 3)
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
    blued: std({ color: 0x23272c, metalness: 1, roughness: 0.34, roughnessMap: grain }),
    parkerized: std({ color: 0x34362f, metalness: 0.75, roughness: 0.62, roughnessMap: grain }),
    stainless: std({ color: 0xc4c7c8, metalness: 1, roughness: 0.27, roughnessMap: brushed }),
    bore: std({ color: 0x050505, metalness: 0.6, roughness: 0.6 }),
    walnut: new T.MeshPhysicalMaterial({
      map: walnut,
      roughness: 0.48,
      roughnessMap: grain,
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
    glove: std({ color: 0x3f2a1b, roughness: 0.88, roughnessMap: grain, bumpMap: grain, bumpScale: 0.6 }),
    gloveCuff: std({ color: 0x2a1d14, roughness: 0.9 }),
    sleeve: std({ map: plaid, roughness: 0.96, bumpMap: canvasWeave, bumpScale: 0.8 }),
    olive: std({ color: 0x46492a, metalness: 0.35, roughness: 0.55, roughnessMap: grain }),
    stencil: std({ color: 0x46492a, metalness: 0.3, roughness: 0.6, map: stencil }),
    red: std({ color: 0x8c1a12, metalness: 0.35, roughness: 0.4, roughnessMap: grain }),
    chrome: std({ color: 0xdadada, metalness: 1, roughness: 0.15 }),
    pine: std({ map: planks, roughness: 0.82, roughnessMap: grain }),
    batten: std({ color: 0x6d4f2e, roughness: 0.85, roughnessMap: grain }),
    tarp: std({ color: 0x4d5235, roughness: 0.95, bumpMap: canvasWeave, bumpScale: 1.2 }),
    flash: new T.MeshBasicMaterial({
      color: 0xffc070,
      transparent: true,
      opacity: 0,
      blending: T.AdditiveBlending,
      depthWrite: false,
      side: T.DoubleSide,
      map: canvasTexture(128, 128, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
        g.addColorStop(0, 'rgba(255,255,240,1)')
        g.addColorStop(0.25, 'rgba(255,190,90,0.85)')
        g.addColorStop(1, 'rgba(255,90,20,0)')
        ctx.fillStyle = g
        ctx.translate(w / 2, h / 2)
        for (let i = 0; i < 7; i++) {
          ctx.rotate((Math.PI * 2) / 7)
          ctx.beginPath()
          ctx.moveTo(-6, 0)
          ctx.lineTo(0, -h / 2)
          ctx.lineTo(6, 0)
          ctx.fill()
        }
        ctx.beginPath()
        ctx.arc(0, 0, w / 4, 0, Math.PI * 2)
        ctx.fill()
      }),
    }),
    textures: [] as T.Texture[],
  }
  m.textures = [env, walnut, grain, brushed, canvasWeave, plaid, planks, stencil, m.flash.map!]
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
// A cylinder along z from z0 to z1.
function tube(p: T.Object3D, mat: T.Material, x: number, y: number, z0: number, z1: number, r: number, r1 = r, sides = 24) {
  const o = add(p, new T.CylinderGeometry(r1, r, Math.abs(z1 - z0), sides), mat, x, y, (z0 + z1) / 2)
  o.rotation.x = (Math.PI / 2) * (z1 < z0 ? -1 : 1)
  return o
}
// A side profile (z, y pairs) extruded across x, centered.
function profile(p: T.Object3D, mat: T.Material, pts: [number, number][], width: number, bevel = 0.004) {
  const s = new T.Shape()
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)))
  const g = new T.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8 })
  g.translate(0, 0, -(width - bevel * 2) / 2)
  // Turn so the profile's first coordinate runs along model z and the extrusion runs across x.
  g.rotateY(-Math.PI / 2)
  // Box-project UVs along the length so wood grain runs down the stock.
  const pos = g.attributes.position as T.BufferAttribute
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getZ(i) * 2.2
    uv[i * 2 + 1] = pos.getY(i) * 2.2 + pos.getX(i) * 0.5
  }
  g.setAttribute('uv', new T.BufferAttribute(uv, 2))
  g.computeVertexNormals()
  return add(p, g, mat)
}

export type Shotgun = ReturnType<typeof shotgun>
export function shotgun(m: Materials) {
  const root = new T.Group()
  const g = new T.Group()
  root.add(g)
  // Built with the wrist of the stock at (0, 0.02, 0.05); shifted so the hand is the origin.
  g.position.set(0, -0.02, -0.05)
  const axis = 0.058
  // Receiver, with an ejection port and a loading port.
  add(g, new RoundedBoxGeometry(0.036, 0.074, 0.215, 3, 0.006), m.blued, 0, 0.04, -0.127)
  boxAt(g, m.bore, 0.0182, 0.05, -0.15, 0.002, 0.024, 0.06)
  boxAt(g, m.bore, 0, 0.0025, -0.16, 0.022, 0.002, 0.07)
  // Barrel, magazine tube, cap and the clamp that joins them.
  tube(g, m.blued, 0, axis, -0.234, -0.745, 0.0118)
  tube(g, m.bore, 0, axis, -0.744, -0.7465, 0.0095)
  tube(g, m.blued, 0, 0.031, -0.234, -0.68, 0.0112)
  tube(g, m.blued, 0, 0.031, -0.68, -0.703, 0.0128, 0.012)
  boxAt(g, m.blued, 0, 0.044, -0.655, 0.022, 0.04, 0.016)
  // Rifle sights for slugs: a ramp front sight with a bead and a ghost ring on the receiver.
  boxAt(g, m.blued, 0, axis + 0.016, -0.728, 0.006, 0.012, 0.022)
  const bead = add(g, new T.SphereGeometry(0.0022, 12, 8), m.orange, 0, axis + 0.0235, -0.73)
  const ring = add(g, new T.TorusGeometry(0.0062, 0.0016, 8, 20), m.blued, 0, axis + 0.0235, -0.07)
  boxAt(g, m.blued, 0, 0.0815, -0.07, 0.016, 0.006, 0.016)
  for (const s of [-1, 1]) boxAt(g, m.blued, s * 0.008, 0.087, -0.07, 0.003, 0.012, 0.012)
  // Pump: a ribbed walnut forend on two action bars.
  const pump = new T.Group()
  g.add(pump)
  const forend = tube(pump, m.walnut, 0, 0.034, -0.3, -0.49, 0.0215, 0.0215, 28)
  forend.scale.set(1, 1, 1.12)
  for (let i = 0; i < 9; i++) tube(pump, m.bore, 0, 0.034, -0.33 - i * 0.017, -0.333 - i * 0.017, 0.0218)
  for (const s of [-1, 1]) boxAt(pump, m.blued, s * 0.012, 0.028, -0.27, 0.002, 0.006, 0.14)
  // Trigger and guard.
  boxAt(g, m.blued, 0, -0.012, -0.075, 0.012, 0.004, 0.09)
  boxAt(g, m.blued, 0, -0.002, -0.032, 0.012, 0.02, 0.004)
  const trigger = boxAt(g, m.blued, 0, 0.0, -0.068, 0.005, 0.022, 0.006)
  trigger.rotation.x = 0.25
  // Walnut stock with a black recoil pad and sling swivels.
  const stock = profile(
    g,
    m.walnut,
    [
      [-0.02, 0.074],
      [0.06, 0.06],
      [0.14, 0.054],
      [0.33, 0.05],
      [0.33, -0.1],
      [0.2, -0.06],
      [0.08, -0.012],
      [0.04, -0.004],
      [-0.02, 0.004],
    ],
    0.04,
  )
  const pad = profile(g, m.rubber, [[0.33, 0.052], [0.355, 0.054], [0.355, -0.104], [0.33, -0.102]], 0.044, 0.003)
  add(g, new T.TorusGeometry(0.008, 0.0015, 6, 12), m.blued, 0, -0.08, 0.27).rotation.y = Math.PI / 2
  add(g, new T.TorusGeometry(0.008, 0.0015, 6, 12), m.blued, 0, 0.012, -0.692).rotation.y = Math.PI / 2
  // Side saddle on the left of the receiver, showing the reserve shells.
  boxAt(g, m.parkerized, -0.0205, 0.04, -0.13, 0.003, 0.05, 0.13)
  const saddle: T.Object3D[] = []
  for (let i = 0; i < 6; i++) {
    const shell = shellModel(m)
    shell.position.set(-0.033, 0.04, -0.075 - i * 0.021)
    g.add(shell)
    saddle.push(shell)
  }
  // A shell for the hand to feed into the loading port, and one for the ejection.
  const loose = shellModel(m)
  const muzzle = new T.Object3D()
  muzzle.position.set(0, axis, -0.76)
  g.add(muzzle)
  const port = new T.Object3D()
  port.position.set(0.02, 0.05, -0.15)
  g.add(port)
  const support = new T.Object3D() // where the left hand holds the pump
  support.position.set(0, 0.008, -0.39)
  pump.add(support)
  // The stock sits under the cheek when aiming; the view hides it then, as the eye would.
  return { root, pump, saddle, loose, muzzle, port, support, bead, ring, stock: [stock, pad], sight: axis + 0.0235 - 0.02, length: 0.84 }
}
export function shellModel(m: Materials) {
  const shell = new T.Group()
  add(shell, new T.CylinderGeometry(0.0103, 0.0103, 0.05, 16), m.hull, 0, 0.006, 0)
  add(shell, new T.CylinderGeometry(0.0108, 0.0108, 0.017, 16), m.brass, 0, -0.025, 0)
  return shell
}

export type Revolver = ReturnType<typeof revolver>
export function revolver(m: Materials) {
  const root = new T.Group()
  const g = new T.Group()
  root.add(g)
  g.position.set(0, 0, 0.01)
  const axis = 0.047
  // Frame: top strap, the window around the cylinder, and the grip frame.
  add(g, new RoundedBoxGeometry(0.034, 0.012, 0.085, 2, 0.003), m.stainless, 0, axis + 0.025, -0.046)
  add(g, new RoundedBoxGeometry(0.034, 0.03, 0.03, 2, 0.004), m.stainless, 0, axis - 0.004, -0.009)
  add(g, new RoundedBoxGeometry(0.034, 0.032, 0.016, 2, 0.003), m.stainless, 0, axis - 0.01, -0.09)
  add(g, new RoundedBoxGeometry(0.03, 0.02, 0.11, 2, 0.004), m.stainless, 0, axis - 0.027, -0.05)
  // Barrel with a full underlug, rib, crown and a ramp front sight with an orange insert.
  tube(g, m.stainless, 0, axis, -0.098, -0.2, 0.0095)
  add(g, new RoundedBoxGeometry(0.019, 0.017, 0.1, 2, 0.004), m.stainless, 0, axis - 0.013, -0.149)
  boxAt(g, m.stainless, 0, axis + 0.0105, -0.15, 0.011, 0.004, 0.1)
  tube(g, m.bore, 0, axis, -0.1995, -0.2005, 0.0062)
  boxAt(g, m.stainless, 0, axis + 0.021, -0.188, 0.0035, 0.019, 0.02)
  boxAt(g, m.orange, 0, axis + 0.027, -0.181, 0.0037, 0.005, 0.005)
  // Rear sight: a notched blade on the top strap; the sight line runs along the notch floor.
  for (const s of [-1, 1]) boxAt(g, m.blued, s * 0.0042, axis + 0.034, -0.012, 0.0042, 0.007, 0.012)
  // Cylinder on a crane that swings out to the left for loading.
  const crane = new T.Group()
  crane.position.set(-0.012, axis - 0.02, 0)
  g.add(crane)
  // The cylinder axis sits below the bore, so the chamber at twelve o'clock lines up with it.
  const cylinder = new T.Group()
  cylinder.position.set(0.012, 0.02 - 0.0128, -0.052)
  crane.add(cylinder)
  const drum = add(cylinder, new T.CylinderGeometry(0.0205, 0.0205, 0.044, 6 * 6), m.stainless)
  drum.rotation.x = Math.PI / 2
  boxAt(crane, m.stainless, 0.002, 0.004, -0.06, 0.006, 0.008, 0.07)
  const chambers: { round: T.Object3D; nose: T.Object3D }[] = []
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    const x = Math.sin(a) * 0.0128,
      y = Math.cos(a) * 0.0128
    // Flutes between chambers.
    const flute = boxAt(cylinder, m.blued, Math.sin(a + Math.PI / 6) * 0.0205, Math.cos(a + Math.PI / 6) * 0.0205, 0, 0.004, 0.004, 0.03)
    flute.rotation.z = -(a + Math.PI / 6)
    tube(cylinder, m.bore, x, y, 0.0221, 0.0223, 0.0058)
    tube(cylinder, m.bore, x, y, -0.0221, -0.0223, 0.0058)
    const round = new T.Group()
    round.position.set(x, y, 0)
    cylinder.add(round)
    tube(round, m.brass, 0, 0, 0.0232, 0.0218, 0.0066) // rim at the back
    const nose = tube(round, m.copper, 0, 0, -0.0214, -0.0226, 0.0052, 0.0035)
    chambers.push({ round, nose })
  }
  // Hammer and trigger.
  const hammer = new T.Group()
  hammer.position.set(0, axis + 0.005, 0.004)
  g.add(hammer)
  const spur = boxAt(hammer, m.stainless, 0, 0.012, 0.006, 0.008, 0.026, 0.008)
  spur.rotation.x = -0.4
  boxAt(g, m.stainless, 0, axis - 0.052, -0.035, 0.008, 0.004, 0.05)
  boxAt(g, m.stainless, 0, axis - 0.045, -0.06, 0.008, 0.018, 0.004)
  const trigger = boxAt(g, m.stainless, 0, axis - 0.042, -0.034, 0.006, 0.024, 0.006)
  trigger.rotation.x = 0.2
  // Finger-groove rubber grip.
  profile(
    g,
    m.rubber,
    [
      [0.012, axis - 0.022],
      [-0.024, axis - 0.022],
      [-0.024, axis - 0.045],
      [-0.018, axis - 0.07],
      [-0.006, axis - 0.1],
      [0.002, axis - 0.125],
      [0.03, axis - 0.13],
      [0.038, axis - 0.1],
      [0.03, axis - 0.06],
      [0.022, axis - 0.03],
    ],
    0.038,
    0.006,
  )
  const muzzle = new T.Object3D()
  muzzle.position.set(0, axis, -0.205)
  g.add(muzzle)
  const support = new T.Object3D()
  support.position.set(0, axis - 0.09, 0.03)
  g.add(support)
  return { root, crane, cylinder, chambers, hammer, muzzle, support, sight: axis + 0.0305, length: 0.3 }
}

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
    tube(root, m.olive, 0, h / 2 + 0.045, z - 0.004, z + 0.004, 0.012)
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
  return { root }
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
  for (const s of [-1, 1]) {
    const rope = add(root, new T.TorusGeometry(0.05, 0.008, 6, 16, Math.PI), m.tarp, s * 0.3, 0.06, 0)
    rope.rotation.y = Math.PI / 2
  }
  return { root }
}

export function itemModel(kind: Kind, m: Materials): T.Group {
  switch (kind) {
    case 'shotgun':
      return shotgun(m).root
    case 'revolver':
      return revolver(m).root
    case 'jerrycan':
      return jerrycan(m).root
    case 'toolbox':
      return toolbox(m).root
    case 'crate':
      return crate(m).root
  }
}

// How each model sits inside its physics box (the box is centered; models have their own origin).
export const modelOffset: Record<Kind, [number, number, number]> = {
  shotgun: [0, 0.015, 0.25],
  revolver: [0, 0, 0.075],
  jerrycan: [0, -0.02, 0],
  toolbox: [0, -0.025, 0],
  crate: [0, 0, 0],
}

// A work glove with a plaid wool sleeve. The hand's origin is the palm; fingers curl toward -z.
export function arm(m: Materials, side: 1 | -1) {
  const root = new T.Group()
  const hand = new T.Group()
  root.add(hand)
  add(hand, new RoundedBoxGeometry(0.08, 0.03, 0.09, 3, 0.012), m.glove, 0, 0, 0)
  const fingers = new T.Group()
  fingers.position.set(0, -0.006, -0.045)
  hand.add(fingers)
  for (let i = 0; i < 4; i++) {
    const f = add(fingers, new T.CapsuleGeometry(0.0088, 0.044, 4, 10), m.glove, (i - 1.5) * 0.019 * side * -1, -0.012, -0.012)
    f.rotation.x = 1.0
  }
  const thumb = add(hand, new T.CapsuleGeometry(0.011, 0.04, 4, 8), m.glove, side * -0.045, 0.004, -0.018)
  thumb.rotation.set(0.4, 0, side * -0.9)
  add(hand, new T.CylinderGeometry(0.046, 0.042, 0.05, 16), m.gloveCuff, 0, 0, 0.065).rotation.x = Math.PI / 2
  // Sleeve, pointing back toward the shoulder along +z of the hand.
  const sleeve = add(hand, new T.CylinderGeometry(0.06, 0.05, 0.42, 18), m.sleeve, 0, 0.004, 0.29)
  sleeve.rotation.x = Math.PI / 2
  return { root, hand, fingers }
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
