// @ts-ignore The browser project excludes Node typings. Only the offline shader test uses this.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { grainTexture, underfur } from './coat'
import { Behavior, stature } from './behavior'
import { plumage } from './flight'
import { packCoat, unpackCoat } from './parts'
import { anatomy, buildParts } from './rig'
import { batch, previousPoses, silhouette } from './distance'

function checkGeometry(g: T.BufferGeometry) {
  const { position, normal, color } = g.attributes
  const index = g.index!
  expect(index.count % 3).toBe(0)
  expect(normal.count).toBe(position.count)
  expect(color.count).toBe(position.count)
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    const n = a.fromBufferAttribute(normal, i).lengthSq()
    if (!(Math.abs(n - 1) < 1e-5)) throw new Error(`Invalid normal at vertex ${i}`)
  }
  for (let i = 0; i < index.count; i += 3) {
    // Work on the actual Float32 positions. Invalid indices also give non-finite area.
    a.fromBufferAttribute(position, index.getX(i))
    b.fromBufferAttribute(position, index.getX(i + 1))
    c.fromBufferAttribute(position, index.getX(i + 2))
    const area = b.sub(a).cross(c.sub(a)).lengthSq()
    if (!(Number.isFinite(area) && area > 0)) throw new Error(`Invalid triangle at index ${i}`)
  }
  expect(position.array.every(Number.isFinite)).toBe(true)
  expect(color.array.every(Number.isFinite)).toBe(true)
}

describe('worker wildlife meshes', () => {
  it('keeps skin ranges, tip weights and wet surfaces across worker transfer', () => {
    const parts = buildParts('bear').map((g) => {
      const transfer: Transferable[] = []
      const data = packCoat(g, transfer)
      const copy = unpackCoat(structuredClone(data, { transfer }))
      expect(copy.boundingSphere!.radius).toBeGreaterThan(0)
      expect(copy.getAttribute('surface').count).toBe(copy.getAttribute('position').count)
      expect(copy.userData.skin % 3).toBe(0)
      expect(copy.userData.skin).toBeLessThanOrEqual(copy.index!.count)
      return copy
    })
    expect(parts[0].userData.skin).toBeLessThan(parts[0].index!.count)
    const head = parts[1].getAttribute('surface')
    expect(head.array.some((v, i) => i % 2 === 0 && v === 255)).toBe(true)
    expect(head.array.some((v, i) => i % 2 === 1 && v > 0)).toBe(true)

    const model = anatomy('bear', parts)
    const rig = model.rig()
    const b = new Behavior('bear', 0.5)
    b.speed = 1.2
    b.action = 'walk'
    const feet: T.Mesh[] = []
    rig.root.traverse((o) => {
      if (o instanceof T.Mesh && (o.geometry === parts[4] || o.geometry === parts[7])) feet.push(o)
    })
    expect(feet).toHaveLength(4)
    const point = new T.Vector3()
    for (let i = 0; i < 32; i++) {
      b.stride = (i * Math.PI) / 16
      rig.pose(b, i / 30, 1, true)
      rig.root.updateMatrixWorld()
      const heights = feet.map((foot) => foot.getWorldPosition(point).y)
      expect(Math.min(...heights)).toBeCloseTo(0.088, 2)
      expect(Math.max(...heights)).toBeLessThan(0.25)
    }
    // A single shared trunk may be rendered near, in a shadow pass, then
    // on another animal at middle distance in the same frame.
    const other = model.rig()
    other.pose(b, 0, 1, false)
    const trunk = rig.root.getObjectByProperty('geometry', parts[0]) as T.Mesh
    const distant = other.root.getObjectByProperty('geometry', parts[0]) as T.Mesh
    // The renderer hooks only change the range. No GL context is needed here.
    const drawNear = trunk.onBeforeRender as () => void
    const drawFar = distant.onBeforeRender as () => void
    const drawShadow = trunk.onBeforeShadow as () => void
    drawNear()
    expect(parts[0].drawRange.count).toBe(Infinity)
    drawShadow()
    expect(parts[0].drawRange.count).toBe(parts[0].userData.skin)
    drawNear()
    drawFar()
    expect(parts[0].drawRange.count).toBe(parts[0].userData.skin)
    model.dispose()
  })
  it.each(['raven', 'eagle'] as const)(
    'keeps %s flight and wrist phases independent at both distances',
    (species) => {
      const detail = plumage(species === 'eagle'), distant = silhouette(species)
      expect(detail.g.index!.count / 3).toBeLessThanOrEqual(21200)
      expect(distant.g.index!.count / 3).toBeLessThanOrEqual(720)
      for (const { g, motion } of [detail, distant]) {
        checkGeometry(g)
        g.computeBoundingBox()
        const bounds = g.boundingBox!
        expect(bounds.max.x).toBeCloseTo(species === 'eagle' ? 3.49 : 3.34, 1)
        expect(bounds.min.x).toBeCloseTo(-bounds.max.x, 1)
        expect(bounds.min.z).toBeCloseTo(species === 'eagle' ? -1.46 : -1.79, 1)
        expect(motion.every(w => w >= 0 && w <= 1)).toBe(true)
        expect(motion.length).toBe(g.attributes.position.count)
        expect(motion.includes(1)).toBe(true)
        expect(motion.includes(0)).toBe(true)
        g.setAttribute('motion', new T.BufferAttribute(motion, 1))
        const group = batch(new T.Group(), species, 2, g)
        group.add(new T.Vector3(), 0, 1, 0.5, false, -0.2)
        group.add(new T.Vector3(0, 1, 0), 0, 1, -0.5, false, 0.2)
        group.finish()
        expect(g.attributes.phase.getX(0)).toBe(0.5)
        expect(g.attributes.phase.getY(1)).toBeCloseTo(0.2)
        group.dispose()
      }
    },
  )
})

// Former per-animal costs of the instanced ellipsoids, including all limbs.
it.each([
  ['bear', 480],
  ['moose', 720],
  ['caribou', 880],
  ['sheep', 480],
  ['fox', 460],
] as const)('keeps the %s outline grounded and within the distant mesh budget', (species, budget) => {
  const { g, motion } = silhouette(species)
  const { position } = g.attributes
  checkGeometry(g)
  expect(g.index!.count / 3).toBeLessThanOrEqual(budget)
  expect(motion.length).toBe(position.count)
  expect(selfIntersections(g)).toBe(0)
  const feet = new Set<string>()
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    if (y >= 0.55) expect(Math.abs(motion[i])).toBe(0)
    if (y !== 0) continue
    const side = Math.sign(position.getX(i)), end = Math.sign(position.getZ(i))
    expect(motion[i]).toBeCloseTo(side * end * 0.55)
    feet.add([side, end].join())
  }
  expect(feet.size).toBe(4)
  g.dispose()
})

it('tracks previous wing poses by animal across instance compaction, resetting after culling', () => {
  const geometry = new T.BufferGeometry()
  const history = previousPoses(geometry, 2)
  const a = {}, b = {}
  history.record(0, a, new T.Matrix4().makeTranslation(1,0,0), .3, .1)
  history.record(1, b, new T.Matrix4().makeTranslation(8,0,0), .8, -.1)
  history.finish(2)
  history.record(0, b, new T.Matrix4().makeTranslation(9,0,0), .9, .2)
  expect(geometry.attributes.priorPose.array[12]).toBe(8)
  expect(geometry.attributes.priorPhase.getX(0)).toBeCloseTo(.8)
  history.finish(1)
  history.record(0, a, new T.Matrix4().makeTranslation(2,0,0), .4, .2)
  expect(geometry.attributes.priorPose.array[12]).toBe(2)
  expect(geometry.attributes.priorPhase.getX(0)).toBeCloseTo(.4)
})

// Walk a rig across flat ground the way the game does: the brain advances the stride,
// the root moves at ground speed, and each foot in full contact must stay where it landed.
describe.each(['moose', 'bear'] as const)('%s stance', (species) => {
  const parts = buildParts(species)
  it.each([0.88, 1, 1.1])('keeps planted feet still at scale %s', (scale) => {
    const model = anatomy(species, parts)
    const rig = model.rig()
    const b = new Behavior(species, 0.3)
    b.action = 'walk'
    b.speed = 1.2
    const feet: T.Mesh[] = []
    rig.root.traverse((o) => {
      if (o instanceof T.Mesh && (o.geometry === parts[4] || o.geometry === parts[7])) feet.push(o)
    })
    const contact = (rig.root.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>).material.uniforms
      .feet.value as T.Vector3[]
    const index = (paw: T.Mesh) => (paw.geometry === parts[7] ? 2 : 0) + (paw.parent!.parent!.position.x > 0 ? 1 : 0)
    const landed = new Map<T.Mesh, T.Vector3>()
    let worst = 0,
      stances = 0
    const point = new T.Vector3()
    for (let i = 0; i < 600; i++) {
      const dt = 1 / 60
      b.age = 0
      b.step(dt, Infinity, false)
      rig.root.position.z += b.speed * dt
      rig.pose(b, i * dt, scale, true)
      rig.root.updateMatrixWorld()
      if (i < 60) continue
      for (const paw of feet) {
        paw.getWorldPosition(point)
        const start = landed.get(paw)
        if (contact[index(paw)].z < 0.999) landed.delete(paw)
        else if (!start) {
          landed.set(paw, point.clone())
          stances++
        } else worst = Math.max(worst, Math.hypot(point.x - start.x, point.z - start.z))
      }
    }
    expect(stances).toBeGreaterThan(8)
    expect(worst).toBeLessThan(0.015)
    model.dispose()
  })
})

// Close rigs keep the triangle budget they had before the close-encounter pass:
// skin is drawn near and into shadows, fibres only near.
it.each([
  ['moose', 17772, 67265],
  ['bear', 28620, 58373],
  ['caribou', 14868, 64715],
  ['sheep', 18168, 64715],
  ['fox', 12960, 64715],
] as const)('keeps the %s close rig within its triangle budget', (species, skinBudget, fibreBudget) => {
  const parts = buildParts(species)
  const model = anatomy(species, parts)
  for (const g of parts) {
    checkGeometry(g)
    expect(g.userData.skin).toBeGreaterThan(0)
    expect(g.userData.skin % 3).toBe(0)
    expect(g.userData.skin).toBeLessThanOrEqual(g.index!.count)
    expect(g.attributes.surface.count).toBe(g.attributes.position.count)
  }
  for (const g of parts.slice(0, 2)) {
    expect(g.userData.skin).toBeLessThan(g.index!.count)
    expect(g.attributes.surface.array.some((v, i) => i % 2 === 1 && v > 0)).toBe(true)
  }
  expect(parts[1].attributes.surface.array.some((v, i) => i % 2 === 0 && v === 255)).toBe(true)
  let draws = 0
  let skin = 0,
    fibre = 0
  const rig = model.rig()
  const b = new Behavior(species, 0)
  b.action = 'walk'
  rig.pose(b, 0, 1, false)
  rig.root.updateMatrixWorld()
  const skinBounds = new T.Box3(), point = new T.Vector3()
  rig.root.traverse((o) => {
    if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshPhongMaterial)) return
    const g = o.geometry as T.BufferGeometry
    for (let i = 0; i < g.userData.skin; i++) {
      point.fromBufferAttribute(g.attributes.position, g.index!.getX(i)).applyMatrix4(o.matrixWorld)
      skinBounds.expandByPoint(point)
    }
    draws++
    skin += g.userData.skin / 3
    fibre += (g.index!.count - g.userData.skin) / 3
  })
  // Compare the actual skin in the neutral pose, excluding guard hairs and the contact plane.
  const { g } = silhouette(species)
  g.computeBoundingBox()
  for (const end of ['min', 'max'] as const) {
    const delta = g.boundingBox![end].multiplyScalar(stature[species]).distanceTo(skinBounds[end])
    expect(delta).toBeLessThan(stature[species] * 0.05)
  }
  g.dispose()
  expect(draws).toBe(species === 'bear' ? 16 : 14)
  expect(skin).toBeLessThanOrEqual(skinBudget)
  expect(fibre).toBeLessThanOrEqual(fibreBudget)
  model.dispose()
})

function triIntersects(a0: T.Vector3, a1: T.Vector3, a2: T.Vector3, b0: T.Vector3, b1: T.Vector3, b2: T.Vector3) {
  const segTri = (p: T.Vector3, q: T.Vector3, v0: T.Vector3, v1: T.Vector3, v2: T.Vector3) => {
    const dir = q.clone().sub(p)
    const e1 = v1.clone().sub(v0), e2 = v2.clone().sub(v0)
    const h = dir.clone().cross(e2)
    const a = e1.dot(h)
    if (Math.abs(a) < 1e-10) return false
    const f = 1 / a
    const s = p.clone().sub(v0)
    const u = f * s.dot(h)
    if (u <= 1e-6 || u >= 1 - 1e-6) return false
    const r = s.clone().cross(e1)
    const v = f * dir.dot(r)
    if (v <= 1e-6 || u + v >= 1 - 1e-6) return false
    const t = f * e2.dot(r)
    return t > 1e-6 && t < 1 - 1e-6
  }
  return (
    segTri(a0, a1, b0, b1, b2) || segTri(a1, a2, b0, b1, b2) || segTri(a2, a0, b0, b1, b2) ||
    segTri(b0, b1, a0, a1, a2) || segTri(b1, b2, a0, a1, a2) || segTri(b2, b0, a0, a1, a2)
  )
}

function selfIntersections(g: T.BufferGeometry, indexCount = g.index!.count) {
  const p = g.getAttribute('position'), idx = g.index!.array
  const parent = Int32Array.from({ length: p.count }, (_, i) => i)
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  for (let i = 0; i < indexCount; i += 3) {
    parent[find(idx[i])] = find(idx[i + 1])
    parent[find(idx[i + 1])] = find(idx[i + 2])
  }
  const comps = new Map<number, number[]>()
  for (let i = 0; i < indexCount; i += 3) {
    const r = find(idx[i])
    let list = comps.get(r)
    if (!list) comps.set(r, (list = []))
    list.push(i)
  }
  let hits = 0
  for (const starts of comps.values()) {
    const tris = starts.map((i) => {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2]
      const va = new T.Vector3().fromBufferAttribute(p, a)
      const vb = new T.Vector3().fromBufferAttribute(p, b)
      const vc = new T.Vector3().fromBufferAttribute(p, c)
      return [a, b, c, va, vb, vc, new T.Box3().setFromPoints([va, vb, vc])] as const
    })
    for (let i = 0; i < tris.length; i++) {
      const t1 = tris[i]
      for (let j = i + 1; j < tris.length; j++) {
        const t2 = tris[j]
        if (!t1[6].intersectsBox(t2[6])) continue
        if (t1[0] === t2[0] || t1[0] === t2[1] || t1[0] === t2[2] ||
            t1[1] === t2[0] || t1[1] === t2[1] || t1[1] === t2[2] ||
            t1[2] === t2[0] || t1[2] === t2[1] || t1[2] === t2[2]) continue
        if (triIntersects(t1[3], t1[4], t1[5], t2[3], t2[4], t2[5])) hits++
      }
    }
  }
  return hits
}

it('keeps swept antlers, horns, claws and bird feathers free of intra-component self-intersections', () => {
  const eagle = plumage(true).g
  const raven = plumage(false).g
  expect(selfIntersections(eagle)).toBe(0)
  expect(selfIntersections(raven)).toBe(0)
  eagle.dispose()
  raven.dispose()
  for (const species of ['moose', 'caribou', 'sheep', 'fox', 'bear'] as const) {
    const parts = buildParts(species)
    expect(selfIntersections(parts[1], parts[1].userData.skin), `${species} head`).toBe(0)
    if (species === 'bear') {
      expect(selfIntersections(parts[4], parts[4].userData.skin), 'bear rear paw').toBe(0)
      expect(selfIntersections(parts[7], parts[7].userData.skin), 'bear front paw').toBe(0)
    }
    for (const g of parts) g.dispose()
  }
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['coat', 'wing'])('compiles the %s shader as GLSL ES 3.00 with and without sun', (kind) => {
    const coat = kind === 'coat'
    const texture = grainTexture()
    const flock = batch(new T.Group(), 'eagle', 1, new T.BufferGeometry())
    const material = coat ? underfur(texture, new T.Vector4()) : flock.mesh.material
    const base = coat ? T.ShaderLib.phong : T.ShaderLib.lambert
    const shader = { ...base, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    if (coat) {
      expect(shader.fragmentShader.match(/texture2D\(peltNoise/g)).toHaveLength(3)
      // Wet catchlights must scale by available sky/ambient light so unlit scenes stay dark.
      expect(shader.fragmentShader).toContain('skyLight * vec3(')
    } else expect(shader.vertexShader).toContain('wingOffset(')
    for (const stage of ['vert', 'frag']) {
      const vertex = stage === 'vert'
      const source = expand(vertex ? shader.vertexShader : shader.fragmentShader)
      for (const sun of [0, 1]) {
        for (const hemi of [0, 1]) {
          const input = `#version 300 es
            precision highp float;
            precision highp int;
            #define texture2D texture
            #define average threeAverage
            #define USE_COLOR
            #define ${coat ? 'DOUBLE_SIDED' : 'USE_INSTANCING'}
            #define varying ${vertex ? 'out' : 'in'}
            #define attribute in
            uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
            uniform mat3 normalMatrix;
            uniform vec3 cameraPosition;
            uniform bool isOrthographic;
            ${vertex ? `in vec3 position, normal, color;
              in vec2 uv;
              in mat4 instanceMatrix;` : `#define gl_FragColor fragColor
              out vec4 fragColor;
              vec4 linearToOutputTexel(vec4 c){return c;}`}
            ${source
              .replace(/\bNUM_DIR_LIGHTS\b/g, String(sun))
              .replace(/\bNUM_HEMI_LIGHTS\b/g, String(hemi))
              .replace(/\bNUM_\w+\b/g, '0')}
          `
          const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
          expect(result.status, stage + result.stdout + result.stderr).toBe(0)
        }
      }
    }
    if (coat) material.dispose()
    texture.dispose()
    flock.dispose()
  })
