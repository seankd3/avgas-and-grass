import * as T from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  Fn,
  mix,
  modelViewMatrix,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl'
import { strips, type Strip } from '../land'
import { group } from '../shapes'
import type { Obstacle } from '../world'
import { cabin, drums, fuelShed, hangar, type Flue } from './buildings'
import { turned } from './hardware'
import { fuelLoad, fishingNet, tarp } from './gear'
import { lighting, patina } from './light'
import { finish as f, siding } from './materials'
import { homestead, lodge, mine, supplies, village } from './settlements'
import { pickup, wreck } from './vehicles'
import { black, cream, iron, red, sides, timber, Yard } from './yard'

function skiff(shell: Yard, near: Yard, x: number, z: number) {
  shell.box(iron, x, 0.166, z, 1.52, 0.213, 5.46, f.rust)
  for (const k of sides) {
    shell.box(red, x + k * 0.86, 0.494, z, 0.117, 0.791, 5.51, f.paint).rotation.z = -k * 0.283
    near.box(cream, x + k * 0.981, 0.872, z, 0.149, 0.072, 5.52)
    near.box(timber, x, 0.673, z + k * 1.58, 1.87, 0.122, 0.415)
    shell.rod(red, [x + k * 0.878, 0.496, z - 2.71], [x, 0.669, z - 4], 0.427, 0.324, 5)
  }
  shell.box(iron, x, 0.474, z + 2.74, 1.81, 0.724, 0.124)
  near.box(black, x, 1.02, z + 2.87, 0.545, 0.628, 0.65, f.paint)
  near.box(iron, x, 0.567, z + 3, 0.154, 0.89, 0.226)
  shell.solid(x, z - 0.365, 1.93, 0.89, 7)
}

export function camp(shell: Yard, near: Yard, smoke: Flue[]) {
  supplies(shell, near)
  switch (shell.s.type) {
    case 'base':
      hangar(shell, near)
      pickup(shell, near, -19, 208)
      fuelShed(shell, near, -30, 205)
      break
    case 'outpost':
      cabin(shell, near, smoke, -29, -3, 0xa16e47, iron, 5, 7, 'shed')
      drums(shell, near, -26, 3, 4, true)
      skiff(shell, near, -28, 12)
      fishingNet(near, -31, 7)
      break
    case 'village':
      village(shell, near, smoke)
      break
    case 'mine':
      mine(shell, near)
      break
    case 'lodge':
      lodge(shell, near, smoke)
      break
    case 'homestead':
      homestead(shell, near, smoke)
      break
    case 'glacier':
      for (let i = 0; i < 3; i++) {
        const x = -39 - (i % 2) * 4,
          z = i * 6
        for (const k of sides) {
          shell.box(
            i === 1 ? 0xbb4720 : 0xef7e23,
            x + k * 0.839,
            1.034,
            z,
            2.689,
            0.075,
            4.26,
            f.tarp,
          ).rotation.z = -k * 0.893
          for (const j of sides)
            near.rod(cream, [x, 2.08, z + j * 2.07], [x + k * 2.88, 0.04, z + j * 2.55], 0.017)
        }
        for (const k of sides) {
          const end = new T.CircleGeometry(1, 3, Math.PI / 2)
          // Close the ridge with a triangular fly sheet.
          const fly = shell.shape(k === 1 ? 0x965029 : 0xc47837, end, x, 0.69, z + k * 2.07, f.tarp)
          fly.scale.set(1.932, 1.383, 1)
          if (k < 0) fly.rotation.y = Math.PI
        }
        shell.solid(x, z, 3.28, 1.42, 4.25)
      }
      drums(shell, near, -34, -6, 4)
      near.box(0x315887, -34, 0.49, 2, 2.67, 1.04, 2.27, f.tarp)
      tarp(near, -34, 1.08, 2, 3.3, 2.82)
      near.solid(-34, 2, 2.67, 1.04, 2.27)
      break
    case 'sandbar':
      skiff(shell, near, -31, 5)
      wreck(shell, -38, -19)
      break
    case 'beach':
      skiff(shell, near, -31, 5)
      cabin(shell, near, smoke, -36, -19, red, iron, 5, 7, 'shed')
      fishingNet(near, -30, -11)
      // Salmon drying racks beside the fish camp.
      for (const z of [-8, -5]) {
        for (const k of sides) near.box(timber, -32 + k * 2, 1.25, z, 0.17, 2.5, 0.17)
        near.box(timber, -32, 2.16, z, 4.61, 0.18, 0.17)
        for (let i = 0; i < 15; i++)
          near.rod(0xb85836, [-33.71 + i * 0.24, 2.13, z], [-33.68 + i * 0.24, 1.49, z], 0.037, 0.107, 5)
        near.solid(-32, z, 4.23, 2.5, 0.185)
      }
      break
    default:
      cabin(shell, near, smoke, -33, -7, red, iron, 4, 6, 'shed')
      drums(shell, near, -29, 1, 3)
      fuelLoad(near, -31, 1, true)
      shell.rod(iron, [-34, 0, 2], [-34, 8.46, 2], 0.088)
      shell.solid(-34, 2, 0.18, 8.46, 0.18)
      for (let i = 0; i < 4; i++) near.box(cream, -34, 6 + i * 0.62, 2, 1.56, 0.055, 0.083)
  }
}

export function markers(shell: Yard) {
  const s = shell.s
  const original = s.type === 'base' || s.type === 'outpost'
  const count = original ? 10 : Math.ceil(s.length / 48)
  for (const side of sides) {
    const x = side * (s.width / 2 + (original ? 1 : 2))
    for (let i = 0; i <= count; i++) {
      const z = s.length * (i / count - 0.5)
      shell.box(black, x, 0.037, z, 0.473, 0.073, 0.473)
      shell.shape(
        0xff6921,
        turned(
          [
            [0.215, 0.07],
            [0.196, 0.11],
            [0.054, 0.634],
            [0.056, 0.658],
            [0.036, 0.664],
          ],
          12,
        ),
        x,
        0,
        z,
        f.cloth,
      )
      shell.shape(
        black,
        turned(
          [
            [0.036, 0.664],
            [0, 0.557],
          ],
          12,
        ),
        x,
        0,
        z,
      )
      shell.shape(cream, new T.CylinderGeometry(0.101, 0.143, 0.152, 12, 1, true), x, 0.4, z, f.cloth)
    }
    const bars = original ? 3 : s.type === 'village' || s.type === 'mine' ? 2 : 0
    if (bars)
      for (let i = -bars; i <= bars; i++)
        shell.box(cream, i * 3.35, 0.046, side * (s.length / 2 - 7), 1.4, 0.022, 6, f.paint)
  }
  const x = s.width / 2 + (original ? 4 : 6),
    z = original ? 43 : 47
  shell.rod(iron, [x, 0, z], [x, 6.92, z], 0.085, 0.048)
  shell.rod(cream, [x, 0, z], [x, 1.19, z], 0.108)
  shell.rod(iron, [x, 0, z], [x, 0.091, z], 0.202, 0.178, 8, f.rust)
  for (const k of sides)
    for (const j of sides)
      shell.rod(
        iron,
        [x + k * 0.104, 0.085, z + j * 0.104],
        [x + k * 0.104, 0.127, z + j * 0.104],
        0.023,
        0.023,
        6,
      )
  for (const h of [1.16, 3.8, 6.68]) shell.rod(red, [x, h, z], [x, h + 0.082, z], h < 2 ? 0.11 : 0.08)
  shell.solid(x, z, 0.2, 7, 0.2)
  return { x, z }
}

function smokePlumes(parent: T.Group, stacks: Flue[], afterDark: T.IUniform<number>) {
  const perStack = 24
  const count = stacks.length * perStack
  const quad = new T.PlaneGeometry(1, 1)
  const geo = new T.InstancedBufferGeometry()
  geo.index = quad.index
  geo.attributes = quad.attributes
  const puffs = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  puffs.setUsage(T.DynamicDrawUsage)
  const age = new T.InstancedBufferAttribute(new Float32Array(count), 1)
  age.setUsage(T.DynamicDrawUsage)
  geo.setAttribute('puffPos', puffs)
  geo.setAttribute('age', age)
  geo.instanceCount = count

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const c = canvas.getContext('2d')!
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, '#ebe7e2bf')
  g.addColorStop(0.48, '#d1d2ce71')
  g.addColorStop(1, '#cdcace00')
  c.fillStyle = g
  c.fillRect(0, 0, 64, 64)
  const smokeMap = new T.CanvasTexture(canvas)
  const smokeTex = texture(smokeMap)
  const uAfterDark = uniform(0)

  const vDensity = varying(float(0), 'vSmkDens')
  const vWarmth = varying(float(0), 'vSmkWarm')
  const vUv = varying(vec3(0), 'vSmkUv')

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
  })
  mat.vertexNode = Fn(() => {
    const a = attribute('age', 'float')
    const center = attribute('puffPos', 'vec3')
    const size = float(0.52).add(a.mul(6.4))
    const mv = modelViewMatrix.mul(vec4(center, float(1))).toVar()
    mv.xy.addAssign(positionLocal.xy.mul(size))
    vWarmth.assign(float(1).sub(smoothstep(float(0.03), float(0.38), a)))
    vDensity.assign(float(1).sub(smoothstep(float(0.12), float(1), a)).mul(smoothstep(float(0), float(0.036), a)))
    vUv.assign(vec3(uv(), float(0)))
    return cameraProjectionMatrix.mul(mv)
  })()
  mat.colorNode = Fn(() => {
    const texCol = smokeTex.sample(vUv.xy).rgb
    const nightCol = vec3(0.13, 0.16, 0.21).add(vec3(0.49, 0.21, 0.05).mul(vWarmth))
    return texCol.mul(mix(vec3(1), nightCol, uAfterDark))
  })()
  mat.opacityNode = Fn(() => smokeTex.sample(vUv.xy).a.mul(0.32).mul(vDensity))()

  const smoke = new T.Mesh(geo, mat)
  smoke.frustumCulled = false
  parent.add(smoke)
  return (t: number, dx: number, dz: number) => {
    uAfterDark.value = afterDark.value
    for (let i = 0; i < count; i++) {
      const [x, y, z] = stacks[Math.floor(i / perStack)]
      const a = (i / perStack + t * 0.138 + x * 0.013 + 2) % 1
      age.setX(i, a)
      const phase = t * 1.24 - a * 9 + x + z
      const drift = a * a * (4.6 - 1.45 * a)
      puffs.setXYZ(
        i,
        x + dx * drift + a * (0.57 * Math.sin(phase) + 0.18 * Math.cos(i)),
        y + 0.15 + 8.4 * a - 2.8 * a * a + 0.21 * a * Math.cos(phase),
        z + dz * drift + a * (0.49 * Math.cos(phase) + 0.21 * Math.sin(i)),
      )
    }
    puffs.needsUpdate = age.needsUpdate = true
  }
}

export function destinations(scene: T.Scene, obstacles: Obstacle[], windAt: (strip: Strip) => { x: number; z: number }) {
  const material = siding()
  const trim = new MeshStandardNodeMaterial({ roughness: 0.74 })
  const field = patina(),
    updateLights = lighting(scene, material, trim, field)
  function site(s: Strip) {
    const root = group(scene, s.x, s.y, s.z)
    root.rotation.y = -s.heading
    root.name = s.name
    const details = group(root)
    const shell = new Yard(s, obstacles),
      near = new Yard(s, obstacles)
    const stacks: Flue[] = []
    const { x, z } = markers(shell)
    camp(shell, near, stacks)
    shell.shade(details, field, near, updateLights.afterDark)
    shell.bake(root, material, trim, true)
    near.bake(details, material, trim, false)
    const sock = group(root, x, 6.92, z)
    // Cut both ends open and carry one fold pattern through all five gores.
    for (let i = 0; i < 5; i++) {
      const panel = new T.CylinderGeometry(0.358 - i * 0.049, 0.407 - i * 0.049, 0.52, 16, 3, true)
      const p = panel.attributes.position
      for (let j = 0; j < p.count; j++) {
        const t = i + 0.5 + p.getY(j) / 0.52,
          a = Math.atan2(p.getZ(j), p.getX(j))
        const scale = 1 + t * (0.009 * Math.cos(4 * a + t) + 0.006 * Math.sin(7 * a - 4 * t))
        p.setXYZ(j, p.getX(j) * scale, p.getY(j), p.getZ(j) * scale + 0.003 * t * t * Math.sin(2 * t))
      }
      panel.computeVertexNormals()
      panel.rotateZ(-Math.PI / 2)
      near.shape(i % 2 ? cream : 0xff6822, panel, 0.26 + i * 0.52, 0, 0, f.cloth)
    }
    near.shape(iron, new T.TorusGeometry(0.406, 0.015, 6, 24), 0, 0, 0).rotation.y = Math.PI / 2
    for (const k of sides) near.rod(iron, [0, 0, 0], [0, 0, k * 0.41], 0.012)
    near.bake(sock, material, trim, false)
    const smoke = stacks.length ? smokePlumes(details, stacks, updateLights.afterDark) : null
    root.updateMatrixWorld(true)
    root.traverse((o) => {
      if (o !== sock && o.parent !== sock) {
        o.matrixAutoUpdate = false
        if (o !== root) o.matrixWorldAutoUpdate = false
      }
    })
    const center = root.position.clone()
    if (s.type === 'base') center.z += 186
    return (camera: T.Vector3, t: number) => {
      root.visible = root.position.distanceToSquared(camera) < 2600 ** 2
      if (!root.visible) return
      details.visible = center.distanceToSquared(camera) < (s.type === 'lodge' ? 410 : 270) ** 2
      const wind = windAt(s)
      const dx = wind.x * s.cos + wind.z * s.sin,
        dz = wind.z * s.cos - wind.x * s.sin
      const speed = Math.hypot(dx, dz)
      sock.visible = root.position.distanceToSquared(camera) < 1100 ** 2
      sock.rotation.set(
        0,
        -Math.atan2(dz, dx),
        -0.12 - 1.13 / (1 + speed * 0.52) + 0.028 * Math.sin(t * 3),
        'YXZ',
      )
      if (details.visible) smoke?.(t, dx, dz)
    }
  }
  const sites = strips.map(site)
  function update(camera: T.Vector3) {
    updateLights()
    const t = performance.now() * 0.001
    for (const update of sites) update(camera, t)
  }
  return Object.assign(update, { material, trim })
}
