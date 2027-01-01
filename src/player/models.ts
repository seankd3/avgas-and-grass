import * as T from 'three'
import { buryLib, snowUniforms } from '../env/snowCover'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { surface } from './finishes'
import { shotgun, revolver } from './weapons'
import { finish } from './clothing'
import { gloveFinish } from './hide'
import { rod } from '../shapes'
import { random } from '../land'
import { bake } from '../shapes'
import { catalog } from './catalog'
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
    groundsheet: groundsheet(std({ color: 0x4d5235, roughness: 0.95, bumpMap: canvasWeave, bumpScale: 1.2 })),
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

/** Lets snow lie on a thing for as long as `open` is 1, as it lies on timber and roofs (src/env/snowCover.ts). */
export function snowedOn<M extends T.Material>(paint: M, open: T.IUniform<number>) {
  paint.userData.snowCap = 'inTheOpen>.5'
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.inTheOpen = open
    shader.fragmentShader = 'uniform float inTheOpen;\n' + shader.fragmentShader
  }
  return paint
}

// Laid on the ground, a dusting whitens it. Then it fades into the deeper snow that covers it, and
// only what stands on it shows.
function groundsheet<M extends T.Material>(paint: M) {
  paint.transparent = true
  paint.userData.snowCap = 'true'
  paint.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, snowUniforms)
    shader.vertexShader = buryLib + 'varying float sheetShows;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      sheetShows = 1.-smoothstep(.03,.06,snowDepth((modelMatrix*vec4(transformed,1.)).xz));`)
    shader.fragmentShader = 'varying float sheetShows;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      if(sheetShows<=0.) discard;
      diffuseColor.a *= sheetShows;`)
  }
  return paint
}

// Broken limbs in a loose bundle, or spruce boughs with the needles on.
export function firewood(m: Materials, green = false) {
  const root = new T.Group()
  const rng = random(green ? 41 : 17)
  for (let i = 0; i < (green ? 11 : 15); i++) {
    const a = i * 2.4,
      r = 0.028 * Math.sqrt(i)
    const y = Math.sin(a) * r,
      z = Math.cos(a) * r * 1.2
    const reach = 0.2 + 0.11 * rng(),
      thick = green ? 0.007 : 0.011 + 0.011 * rng()
    const slew = () => (rng() - 0.5) * 0.05
    rod(root, m.batten, [-reach, y + slew(), z + slew()], [reach, y + slew(), z + slew()], thick, thick * 0.7, 7)
    if (green) {
      const needles = add(root, new T.ConeGeometry(0.055, 0.3 + 0.2 * rng(), 7, 1), m.olive, (rng() - 0.5) * 0.2, y, z)
      needles.rotation.set(rng() * 3, 0, Math.PI / 2 + slew())
      needles.scale.z = 0.45
    }
  }
  bake(root, true)
  return root
}

// A short aluminium scoop on an ash shaft with a D handle. It lies along z, blade forward, face up.
export function shovel(m: Materials) {
  const root = new T.Group()
  const blade = new T.PlaneGeometry(0.25, 0.32, 10, 10)
  blade.rotateX(-Math.PI / 2)
  const at = blade.attributes.position as T.BufferAttribute
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i) / 0.125, z = at.getZ(i) / 0.16
    // Dished across, with a raised back where it meets the socket, and rounded front corners.
    at.setXYZ(i, at.getX(i) * (1 - 0.14 * Math.max(0, -z) ** 6), 0.03 * x * x + 0.035 * Math.max(0, z) ** 3 - 0.02, at.getZ(i) * (1 - 0.06 * x * x * Math.max(0, -z)) - 0.355)
  }
  blade.computeVertexNormals()
  const under = blade.clone()
  under.translate(0, -0.0025, 0)
  const index = under.index!
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i)
    index.setX(i, index.getX(i + 1))
    index.setX(i + 1, a)
  }
  under.computeVertexNormals()
  add(root, blade, m.chrome)
  add(root, under, m.chrome)
  for (const s of [-1, 1]) rod(root, m.chrome, [s * 0.124, 0.011, -0.5], [s * 0.125, 0.012, -0.21], 0.003, 0.003, 6)
  rod(root, m.chrome, [0, -0.02, -0.33], [0, 0.012, -0.12], 0.013, 0.019, 12)
  for (const z of [-0.16, -0.135]) rod(root, m.parkerized, [-0.021, 0.006, z], [0.021, 0.006, z], 0.004, 0.004, 8)
  const shaft = rod(root, m.walnut, [0, 0.01, -0.15], [0, 0, 0.4], 0.016, 0.0145, 14)
  shaft.name = 'Shaft'
  // The D: a socket, two bowed cheeks and a turned bar across them.
  rod(root, m.parkerized, [0, 0, 0.37], [0, 0, 0.42], 0.018, 0.018, 12)
  for (const s of [-1, 1]) {
    const curve = new T.CatmullRomCurve3([[0, 0.405], [0.03, 0.42], [0.05, 0.455], [0.052, 0.5]].map(([x, z]) => new T.Vector3(s * x, 0, z)))
    add(root, new T.TubeGeometry(curve, 10, 0.007, 8), m.parkerized)
  }
  rod(root, m.walnut, [-0.052, 0, 0.5], [0.052, 0, 0.5], 0.013, 0.013, 14)
  bake(root, true)
  const handle = new T.Object3D(), support = new T.Object3D()
  handle.position.set(0, 0, 0.5)
  support.position.set(0, 0.005, 0.03)
  root.add(handle, support)
  return { root, handle, support }
}

const shoeGap = 0.0095
// A pair of bear paws, pressed one on the other and tied at both ends: steamed ash frames, rawhide lacing and a leather binding.
export function snowshoes(m: Materials, pair = true) {
  const root = new T.Group()
  const edge = (t: number) => {
    // Round at the toe (-z) and drawn in to a short tail.
    const a = t * 2 * Math.PI, s = Math.sin(a), c = Math.cos(a)
    return [0.128 * s * (1 - 0.24 * Math.max(0, c) ** 1.5), 0.335 * c] as const
  }
  for (const [side, y] of pair ? [[-1, -shoeGap], [1, shoeGap]] : [[1, 0]]) {
    const rim = Array.from({ length: 28 }, (_, i) => {
      const [x, z] = edge(i / 28)
      return new T.Vector3(x, y + 0.018 * Math.max(0, -z / 0.335) ** 4, z)
    })
    add(root, new T.TubeGeometry(new T.CatmullRomCurve3(rim, true), 56, 0.0095, 7, true), m.batten)
    const across = (z: number) => {
      let x = 0
      for (let i = 0; i <= 64; i++) {
        const [ex, ez] = edge(i / 128)
        if (Math.abs(ez - z) < 0.012) x = Math.max(x, ex)
      }
      return x
    }
    for (const z of [-0.13, 0.13]) rod(root, m.batten, [-across(z), y, z], [across(z), y, z], 0.008, 0.008, 7)
    // Lacing both ways on the slant, which leaves diamond gaps.
    for (let i = -7; i <= 7; i++)
      for (const way of [-1, 1]) {
        const ends: number[][] = []
        for (let k = 0; k <= 40 && ends.length < 2; k++) {
          const z = -0.32 + k * 0.016, x = way * (z - i * 0.052) * 0.8, inside = Math.abs(x) <= across(z)
          if (inside && !ends.length) ends.push([x, y, z])
          else if (!inside && ends.length) ends.push([x - way * 0.0128, y, z - 0.016])
        }
        if (ends.length === 2 && ends[1][2] - ends[0][2] > 0.03) rod(root, m.tarp, ends[0], ends[1], 0.0018, 0.0018, 4)
      }
    const toe = add(root, new RoundedBoxGeometry(0.11, 0.006, 0.075, 1, 0.003), m.rubber, 0, y + 0.012, -0.06)
    toe.rotation.x = 0.06
    for (const s of [-1, 1]) rod(root, m.rubber, [s * 0.05, y + 0.013, -0.04], [s * 0.035 + side * 0.004, y + 0.013, 0.075], 0.0045, 0.0045, 5)
    boxAt(root, m.chrome, 0.043, y + 0.015, 0, 0.016, 0.004, 0.018)
  }
  // A thong wound round both frames at the toe and the tail.
  if (pair) for (const end of [-1, 1]) for (const x of [-0.009, 0, 0.009]) {
    const turn = add(root, new T.TorusGeometry(1, 0.13, 5, 12), m.rubber, x, end < 0 ? 0.018 : 0, end * 0.335)
    turn.rotation.y = Math.PI / 2
    turn.scale.set(0.0115, 0.0205, 0.0155)
  }
  bake(root, true)
  if (pair) for (const side of [1, -1]) {
    // Carried across the body with a hand under each end, palm up, the fingers closed round both near rims.
    const grip = new T.Object3D(), z = side * 0.24, x = side > 0 ? 0.0764 : 0.0893
    grip.name = side > 0 ? 'Right hold' : 'Left hold'
    grip.position.set(-x, side > 0 ? 0 : 0.005, z)
    grip.quaternion.setFromEuler(new T.Euler(0, -Math.PI / 2 + side * 0.38, 0))
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(0.3, 0, 0)))
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(0, 0, -side * Math.PI / 2)))
    root.add(grip)
  }
  return root
}

// One rough spruce board, or both of the pair lying together.
export function planks(m: Materials, boards = 2) {
  const root = new T.Group()
  const [x, y, z] = catalog.planks.half
  for (let i = 0; i < boards; i++) {
    const g = new RoundedBoxGeometry(2 * z, 2 * y, 2 * x, 1, 0.004)
    // The crates' pine, from the board of it that has no lettering.
    const uv = g.attributes.uv
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k), 0.765 + 0.22 * uv.getY(k))
    const board = add(root, g, m.pine, 0, (2 * i + 1 - boards) * y, 0)
    board.rotation.y = i ? -Math.PI / 2 : Math.PI / 2
    // A cleat under each end keeps a wheel from spitting it out.
    for (const end of [-1, 1]) boxAt(root, m.batten, 0, (2 * i + 1 - boards) * y + y, end * (z - 0.06), 2 * x - 0.02, 0.004, 0.045)
  }
  bake(root, true)
  return root
}

export function itemModel(kind: Kit, m: Materials, boards?: number): T.Group {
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
    case 'firewood':
      return firewood(m)
    case 'shovel':
      return shovel(m).root
    case 'snowshoes':
      return snowshoes(m)
    case 'planks':
      return planks(m, boards)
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
  firewood: [0, 0, 0],
  shovel: [0, 0, 0],
  snowshoes: [0, 0, 0],
  planks: [0, 0, 0],
}

export function tarp(m: Materials) {
  const g = new T.PlaneGeometry(2.6, 1.9, 26, 19)
  g.rotateX(-Math.PI / 2)
  const pos = g.attributes.position as T.BufferAttribute
  const rng = random(8)
  for (let i = 0; i < pos.count; i++) pos.setY(i, 0.012 + Math.max(0, Math.sin(pos.getX(i) * 7 + rng()) * 0.01))
  g.computeVertexNormals()
  const o = new T.Mesh(g, m.groundsheet)
  o.receiveShadow = true
  return o
}
