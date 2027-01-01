import * as T from 'three'
import { localPoint, outposts, random, strips, surveyAltitude, type Strip } from '../land'
import { group } from '../shapes'
import { worthDrawing } from '../render/detail'
import type { Obstacle } from '../world'
import { padOf } from '../clearings'
import { airfield, lay } from './airfield'
import { cabin, drums, fuelShed, hangar, officeWalls, type Flue } from './buildings'
import { turned } from './hardware'
import { fuelLoad, fishingNet, salmon, tarp } from './gear'
import { lighting, patina } from './light'
import { block, loft, plate, type Spot } from './loft'
import { finish as f, siding } from './materials'
import { planeOf } from './parked'
import { homestead, lodge, mine, supplies, village } from './settlements'
import { pickup, wreck } from './vehicles'
import { skiff } from './village/boats'
import { black, cream, iron, red, sides, timber, Yard } from './yard'

/** Hauled out on the bank, bow toward the head of the strip. */
function beached(shell: Yard, near: Yard, x: number, z: number) {
  shell.place(x, 0.02, z - 0.3, Math.PI / 2, () => near.place(x, 0.02, z - 0.3, Math.PI / 2, () => skiff(shell, near, 4)))
  shell.solid(x, z - 0.365, 1.93, 0.89, 5.6)
}

export function camp(shell: Yard, near: Yard, smoke: Flue[]) {
  supplies(shell, near)
  const pad = padOf({ ...shell.s, degrees: (Math.atan2(shell.s.sin, shell.s.cos) * 180) / Math.PI })
  if (pad) airfield(shell, near, smoke, pad)
  switch (shell.s.type) {
    case 'base': {
      hangar(shell, near)
      const truck = new T.Vector2(-19, 208)
      pickup(shell, near, truck.x, truck.y)
      shell.tracks(new T.CubicBezierCurve(truck, new T.Vector2(-19, 198),
        new T.Vector2(-22, 186), new T.Vector2(-14, 168)), .862, .66)
      fuelShed(shell, near, -30, 205)
      officeWalls(shell, near)
      break
    }
    case 'outpost':
      cabin(shell, near, smoke, -29, -3, 0xa16e47, iron, 5, 7, 'shed')
      drums(shell, near, -26, 3, 4, true)
      beached(shell, near, -28, 12)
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
        const cloth = i === 1 ? 0xa8482a : 0xd07a2c, half = 2.13, high = 2.0, wide = 1.67
        // The ridge sags between its poles, and each side bellies in between the pegs.
        const sheet = (k: number, out: number) => (v: number): Spot[] => Array.from({ length: 9 }, (_, j): Spot => {
          const t = j / 8, pull = 1 - (v / half) ** 2, slack = 0.05 * Math.sin(Math.PI * t) * (1 + pull) + 0.018 * Math.sin(9 * v + 7 * t + i) * t
          return [x + k * (wide * t - slack * 0.75) + k * out, high - (high - 0.05) * t - 0.07 * pull * (1 - t) - slack * 0.6 + 0.03 * t * Math.abs(Math.cos(3.7 * v)), z + v]
        })
        for (const k of sides) {
          const rows = Array.from({ length: 13 }, (_, n) => -half + (2 * half * n) / 12), over = sheet(k, 0), under = sheet(k, -0.012)
          shell.shape(cloth, loft(rows.map(v => [...over(v), ...under(v).reverse()])), 0, 0, 0, f.tarp)
          // Poles cross at each end and hold the fly out past the wall.
          near.rod(0xb9bcb8, [x - 0.02 * k, high + 0.12, z + k * (half + 0.02)], [x - wide * 0.96, 0, z + k * (half + 0.06)], 0.013)
          near.rod(0xb9bcb8, [x + 0.02 * k, high + 0.12, z + k * (half + 0.02)], [x + wide * 0.96, 0, z + k * (half + 0.06)], 0.013)
          near.rod(cream, [x, high + 0.02, z + k * half], [x, 0.02, z + k * (half + 1.9)], 0.005, 0.005, 4)
          near.box(iron, x, 0.05, z + k * (half + 1.92), 0.02, 0.2, 0.03, f.paint).rotation.x = k * 0.35
          for (const v of [-1.9, 0, 1.9]) {
            near.rod(cream, [x + k * wide * 0.98, 0.07, z + v], [x + k * (wide + 0.45), 0.01, z + v], 0.005, 0.005, 4)
            near.box(iron, x + k * (wide + 0.46), 0.04, z + v, 0.03, 0.16, 0.02, f.paint).rotation.z = -k * 0.4
          }
          const door = plate([[-wide * 0.94, 0.03], [wide * 0.94, 0.03], [0, high - 0.12]], 0.012)
          shell.shape(new T.Color(cloth).multiplyScalar(0.82).getHex(), door, x, 0, z + k * (half - 0.05), f.tarp)
          near.rod(0x2a2a2a, [x, 0.05, z + k * (half - 0.03)], [x, high - 0.35, z + k * (half - 0.03)], 0.008, 0.008, 4)
        }
        shell.solid(x, z, 3.28, 1.42, 4.25)
      }
      drums(shell, near, -34, -6, 4)
      near.box(0x315887, -34, 0.49, 2, 2.67, 1.04, 2.27, f.tarp)
      tarp(near, -34, 1.08, 2, 3.3, 2.82)
      near.solid(-34, 2, 2.67, 1.04, 2.27)
      break
    case 'sandbar':
      beached(shell, near, -31, 5)
      wreck(shell, -38, -19)
      break
    case 'beach':
      beached(shell, near, -31, 5)
      cabin(shell, near, smoke, -36, -19, red, iron, 5, 7, 'shed')
      fishingNet(near, -30, -11)
      // Salmon drying racks beside the fish camp.
      const rng = random(1997)
      for (const z of [-8, -5]) {
        for (const k of sides) near.box(timber, -32 + k * 2, 1.25, z, 0.17, 2.5, 0.17)
        near.box(timber, -32, 2.16, z, 4.61, 0.18, 0.17)
        for (const k of sides) {
          const pole = z + k * 0.22
          near.rod(0x8a7355, [-34.2, 2.27, pole], [-29.8, 2.27, pole], 0.03, 0.026, 6)
          near.place(-32, 0, pole, Math.PI / 2, p => {
            for (let i = 0; i < 17; i++) if (rng() < 0.85) salmon(p, rng, 0, 2.27, -1.9 + i * 0.235)
          })
        }
        near.solid(-32, z, 4.23, 2.5, 0.185)
      }
      break
    default:
      if (pad) break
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
        shell.lime(i * 3.35, side * (s.length / 2 - 7), 1.4, 6, 0.62 + 0.3 * Math.abs(i / bars))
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

const perStack = 72
/** One torn scrap of smoke. Each puff turns it its own way, and thins it from the edges in. */
function scrap() {
  const n = 64, rng = random(311), data = new Uint8Array(n * n * 4), lumps = Array.from({ length: 26 }, () => {
    const a = rng() * 6.283, r = 0.62 * rng() ** 0.7
    return [r * Math.cos(a), r * Math.sin(a), 0.14 + 0.24 * rng(), 0.5 + 0.5 * rng()]
  })
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (2 * i + 1) / n - 1, y = (2 * j + 1) / n - 1
    let thick = 0
    for (const [u, v, r, k] of lumps) thick += k * Math.exp(-((x - u) ** 2 + (y - v) ** 2) / (r * r))
    data.set([255, 255, 255, 255 * Math.min(1, 0.34 * thick) * Math.max(0, 1 - Math.hypot(x, y) ** 3)], 4 * (j * n + i))
  }
  const map = new T.DataTexture(data, n, n)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}
/** Wood smoke. The graphics card moves it, so a whole town's chimneys cost no work each frame. */
export function smokePlumes(parent: T.Group, stacks: Flue[]) {
  const puffs = new T.BufferAttribute(new Float32Array(stacks.length * perStack * 3), 3)
  const order = new T.BufferAttribute(new Float32Array(puffs.count), 1)
  for (let i = 0; i < puffs.count; i++) {
    puffs.setXYZ(i, ...stacks[Math.floor(i / perStack)])
    order.setX(i, i % perStack)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', puffs)
  geo.setAttribute('order', order)
  const smoke = new T.Points(geo, new T.PointsMaterial({ map: scrap(), transparent: true, opacity: 0.3, depthWrite: false, size: 1 }))
  const drift = { value: new T.Vector3() }
  smoke.material.onBeforeCompile = (shader) => {
    shader.uniforms.drift = drift
    shader.vertexShader =
      'attribute float order; uniform vec3 drift; varying float density; varying vec2 spin; float age;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      // Every stove burns its own way: how hard it draws, how high its smoke stands, how it curls.
      vec3 own=fract(sin(vec3(dot(position.xz,vec2(12.9,78.2)),dot(position.xz,vec2(39.3,11.1)),dot(position.xz,vec2(73.2,52.7))))*vec3(437.5,619.3,233.9));
      float turn=order/${perStack}.+drift.z*(.042+.02*own.x)+own.y;
      // Close together over the pipe, then drawn apart down the wind.
      age=pow(fract(turn),1.4);
      float each=fract(sin(order*7.13+floor(turn)*3.7)*91.7), phase=drift.z*(.5+.4*own.z)-age*(7.+6.*own.x)+6.283*own.y;
      // It climbs while it is warm, levels off and lies out in a thin sheet.
      float still=1./(1.+.22*length(drift.xy)), high=(5.+11.*own.x)*(.45+.55*still);
      float run=age*(5.+15.*age), curl=age*(.5+1.6*age);
      transformed+=vec3(drift.x*run+curl*(sin(phase)+.7*(each-.5)),
        .02+high*(1.-exp(-3.2*age))+.35*curl*cos(phase*1.3),
        drift.y*run+curl*(.9*cos(phase)+.7*(fract(each*7.)-.5)));`,
      ).replace(
        'gl_PointSize = size;',
        `
      // Each puff reaches well past the next, so the smoke leaves the pipe as one ribbon.
      float wide=.62+(6.2+2.6*own.z)*pow(age,.72);
      gl_PointSize = size*wide;
      float a=6.283*each+(each-.5)*drift.z*.3;
      spin=vec2(cos(a),sin(a));
      density=(.55+.45*own.z)*(1.-smoothstep(.35,1.,age))/(1.+4.2*age)*smoothstep(0.,.006,age);`,
      )
    shader.fragmentShader =
      'varying float density; varying vec2 spin;\n' +
      shader.fragmentShader.replace(
        '#include <map_particle_fragment>',
        `vec2 at=gl_PointCoord-.5;
      at=mat2(spin.x,spin.y,-spin.y,spin.x)*at;
      float thick=texture2D(map,at+.5).a;
      // It thins from its edges, so an old puff is ragged where a new one is whole.
      diffuseColor.a*=density*smoothstep(.2*(1.-density),1.,thick);
      diffuseColor.rgb*=vec3(.86,.88,.92)*mix(.8,1.06,thick);
      #ifdef WX_CLOUD_LIGHT
        // Lit by the sky about it, and brightest looking up at the sun through it.
        // Once the sun is off the land only the blue of the sky is left on it.
        vec3 dim=dot(wxLight,vec3(.3,.6,.1))*vec3(.36,.42,.52);
        diffuseColor.rgb*=mix(dim,wxLight,smoothstep(.01,.16,wxSun.y))*(.82+.5*pow(max(0.,dot(normalize(wxRay),wxSun)),5.));
      #endif`,
      )
  }
  smoke.frustumCulled = false
  parent.add(smoke)
  return (t: number, dx: number, dz: number) => {
    // Small enough to keep its fractions when the page has been open for days.
    drift.value.set(dx, dz, t % 86400)
  }
}

export function destinations(scene: T.Scene, obstacles: Obstacle[], windAt: (strip: Strip) => { x: number; z: number }) {
  const material = siding(),
    trim = new T.MeshStandardMaterial({ roughness: 0.74, userData: { snowCap: 'true' } })
  const field = patina(),
    solids: Obstacle[] = [],
    updateLights = lighting(scene, material, trim, field)
  function site(s: Strip) {
    const root = group(scene, s.x, s.y, s.z)
    root.rotation.y = -s.heading
    root.name = s.name
    const details = group(root)
    const posts = group(root)
    const line = new Yard(s, obstacles),
      shell = new Yard(s, obstacles),
      near = new Yard(s, obstacles)
    const stacks: Flue[] = []
    const { x, z } = markers(line)
    line.bake(posts, material, trim, true)
    const walls = obstacles.length
    camp(shell, near, stacks)
    // What a pilot sees from afar is the largest thing that stands here.
    const largest = obstacles.slice(walls).reduce((most, o) => Math.max(most, Math.min(o.h, 4), Math.max(o.w, o.d) * Math.min(1, o.h / 3)), 4)
    solids.push(...obstacles.slice(walls))
    shell.takeMarks(line)
    shell.shade(root, updateLights.marks, near, (x, z) => { const at = localPoint(s, x, z); return surveyAltitude(at.x, at.z) - s.y })
    shell.bake(root, material, trim, true)
    near.bake(details, material, trim, false)
    for (const { kind, x, y, z, turn } of shell.parked) {
      const plane = planeOf(kind)
      for (const [parent, geometry] of [[root, plane.shell], [details, plane.near]] as const) {
        const mesh = new T.Mesh(geometry, material)
        mesh.position.set(x, y, z)
        mesh.rotation.y = turn
        mesh.receiveShadow = true
        mesh.castShadow = parent === root
        parent.add(mesh)
      }
    }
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
    const smoke = stacks.length ? smokePlumes(details, stacks) : null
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
      const away = center.distanceTo(camera)
      root.visible = worthDrawing(root.visible, largest, away)
      if (!root.visible) return
      // Cones and the mast are gone long before the roofs are. They stand along the whole field.
      posts.visible = worthDrawing(posts.visible, 0.66, Math.max(0, root.position.distanceTo(camera) - s.length / 2), 0.4)
      // Boards, tools and trim, of about this size. A lodge's logs are coarser.
      details.visible = worthDrawing(details.visible, s.type === 'lodge' ? 0.55 : 0.36, away)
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
  const sites = [...strips, ...outposts].map(site)
  function update(camera: T.Vector3) {
    updateLights()
    const t = performance.now() * 0.001
    for (const update of sites) update(camera, t)
  }
  return Object.assign(update, { material, trim, marks: updateLights.marks, solids })
}
