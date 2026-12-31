// @ts-ignore The browser project excludes Node typings. Only the offline tests use these.
import { spawnSync } from 'node:child_process'
// @ts-ignore
import { readFileSync } from 'node:fs'
// @ts-ignore
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { Behavior, stature, type Mammal } from './behavior'
import { boneCount, carriage } from './bones'
import { crowd } from './crowd'
import { designs } from './designs'
import { batch, previousPoses } from './distance'
import { fowl, perched, plumage, silhouette } from './flight'
import type { Animal } from './habitat'
import { skins, unpack } from './pack'
import { comb, type Mesh } from './sculpt'
import { marks } from './under'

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

/** What moves each point of a bird: nothing, its wing's stroke, or a step. */
const moves = (g: T.BufferGeometry) => Array.from({ length: g.attributes.lay.count }, (_, i) => g.attributes.lay.getW(i))
const otherStance = (g: T.BufferGeometry) => new T.BufferGeometry().setIndex(g.index).setAttribute('position', g.attributes.other).setAttribute('normal', g.attributes.otherNormal).setAttribute('color', g.attributes.color)

describe('birds', () => {
  it.each(['raven', 'eagle'] as const)(
    'keeps %s flight and wrist phases independent at both distances',
    (species) => {
      const detail = plumage(species), distant = silhouette(species)
      expect(detail.index!.count / 3).toBeLessThanOrEqual(10500)
      expect(distant.index!.count / 3).toBeLessThanOrEqual(760)
      for (const g of [detail, distant]) {
        const motion = moves(g)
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

it.each(fowl)('stands a %s on its feet with its head up or feeding', (kind) => {
  const bird = perched(kind)
  // Folded wings do not beat, and its legs step.
  expect(new Set(moves(bird))).toEqual(new Set([0, 2]))
  const tops = [bird, otherStance(bird)].map((g) => {
    checkGeometry(g)
    g.computeBoundingBox()
    expect(Math.abs(g.boundingBox!.min.y)).toBeLessThan(0.12)
    expect(g.index!.count / 3).toBeLessThan(4600)
    // How high the head is, which is ahead of the rest.
    const p = g.attributes.position, front = g.boundingBox!.max.z - 0.3
    let top = 0
    for (let i = 0; i < p.count; i++) if (p.getZ(i) > front) top = Math.max(top, p.getY(i))
    return top
  })
  expect(tops[0]).toBeGreaterThan(tops[1] + 0.1)
  // Before it opens its wings it stands as it stood, and they lie along its back.
  const shut = otherStance(plumage(kind)), width = (g: T.BufferGeometry) => (g.computeBoundingBox(), g.boundingBox!)
  checkGeometry(shut)
  const a = width(shut), b = width(bird)
  expect(a.max.x).toBeLessThan(b.max.x + 0.25)
  expect(a.max.y - a.min.y).toBeCloseTo(b.max.y - b.min.y, 0)
  const g = silhouette(kind)
  checkGeometry(g)
  expect(g.index!.count / 3).toBeLessThanOrEqual(870)
})

const shipped = new Map<Mammal, Mesh[]>()
for (const { name: species, level, mesh } of unpack<Mammal>(gunzipSync(readFileSync('public/wildlife/animals.bin')))) {
  if (!shipped.has(species)) shipped.set(species, [])
  shipped.get(species)![level] = mesh
}

// node tools/wildlife/animals.mjs writes these.
describe.each(Object.keys(designs) as Mammal[])('the sculpted %s', (species) => {
  const levels = shipped.get(species)!, { frame, forms, hair } = designs[species]
  it('is whole at every distance and keeps to its budget', () => {
    expect(levels).toHaveLength(skins.length)
    levels.forEach(({ position, normal, joints, weights, surface, index, skin }, level) => {
      const count = position.length / 3
      expect(skin / 3).toBeLessThanOrEqual(skins[level] * 1.35)
      expect(index.every((i) => i < count)).toBe(true)
      expect(joints.every((b) => b < boneCount)).toBe(true)
      for (let i = 0; i < count; i++) {
        expect(weights[i * 4] + weights[i * 4 + 1] + weights[i * 4 + 2] + weights[i * 4 + 3]).toBe(255)
        expect(Math.hypot(normal[i * 4], normal[i * 4 + 1], normal[i * 4 + 2])).toBeGreaterThan(120)
        expect(surface[i * 4 + 2]).toBeLessThan(1 << forms.length)
      }
    })
  })
  it('stands on the ground, as tall as it is taken to be, on all four feet', () => {
    levels.forEach(({ position, surface }, level) => {
      let top = 0
      const low = [Infinity, Infinity, Infinity, Infinity]
      for (let i = 0; i < position.length / 3; i++) {
        const [x, y, z] = position.subarray(i * 3)
        const foot = (x > 0 ? 1 : 0) + (z > 0 ? 2 : 0)
        low[foot] = Math.min(low[foot], y)
        if (!surface[i * 4 + 2] && z < frame.neck[1]) top = Math.max(top, y)
      }
      for (const y of low) expect(Math.abs(y)).toBeLessThan((level < 3 ? 0.02 : 0.035) * stature[species])
      expect(top).toBeGreaterThan(0.8 * stature[species])
      expect(top).toBeLessThan(1.12 * stature[species])
    })
  })
  it('grows its hair out of the skin', () => {
    const near = levels[0], grown = comb(near, hair), first = near.position.length / 3
    expect((grown.index.length - near.index.length) / 3).toBeGreaterThan(hair * 0.97)
    for (let i = near.index.length; i < grown.index.length; i += 303) {
      const [a, , tip] = grown.index.subarray(i)
      expect(a).toBeGreaterThanOrEqual(first)
      const long = Math.hypot(...[0, 1, 2].map((k) => grown.position[a * 3 + k] - grown.position[tip * 3 + k]))
      expect(long).toBeGreaterThan(0.0005)
      expect(long).toBeLessThan(0.3)
      // Rooted only in bones that move that skin, and thinning out in its turn.
      expect(grown.surface[a * 4 + 3]).toBeGreaterThan(0)
      expect(grown.weights[a * 4] + grown.weights[a * 4 + 1] + grown.weights[a * 4 + 2] + grown.weights[a * 4 + 3]).toBe(255)
    }
  })
})

it('draws a mixed herd in one go, each with its own pose, form and distance', () => {
  const root = new T.Group(), herd = crowd(root), levels = shipped.get('caribou')!
  levels.forEach((mesh, level) => level && herd.add('caribou', level, mesh))
  const animal = (form: number) => ({ form, scale: 1, p: new T.Vector3(), brain: new Behavior('caribou', form / 3) }) as unknown as Animal
  herd.begin()
  for (const form of [0, 1, 2]) herd.draw(animal(form), carriage(), new T.Matrix4(), 1, form ? 1 : 0, 0.5, 0)
  herd.draw(animal(1), carriage(), new T.Matrix4(), 1, 3, 0, 0)
  herd.finish()
  const seen = Object.fromEntries(root.children.map((o) => [o.name, (o as T.InstancedMesh).count]))
  // Its hair has not grown yet, so the nearest takes the skin meant for further off.
  expect(seen).toMatchObject({ 'caribou 1': 3, 'caribou 2': 0, 'caribou 3': 1 })
  const { value } = (root.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>).material.uniforms.herd, { data, width } = value.image
  // The renderer sends each range as a single row of the texture.
  for (const { start, count } of value.updateRanges) expect(Math.floor(start / (width * 4))).toBe(Math.floor((start + count - 1) / (width * 4)))
  expect([0, 1, 2, 3].map((row) => data[(row + 1) * width * 4 - 4])).toEqual([1, 2, 4, 2])
  value.onUpdate(value)
  // Left as it was posed it is only moved on, and nothing goes to the card. One out of sight is forgotten.
  const [first, second] = [animal(0), animal(1)], stood = root.getObjectByName('caribou 1') as T.InstancedMesh, m = new T.Matrix4()
  const pass = (draw: () => void) => (herd.begin(), draw(), herd.finish())
  pass(() => herd.draw(first, carriage(), new T.Matrix4().setPosition(5, 0, 0), 1, 1, 0, 0))
  value.onUpdate(value)
  value.clearUpdateRanges()
  pass(() => {
    expect(herd.keep(first, 0, 0, 2, 1, 0)).toBe(true)
    expect(herd.keep(second, 0, 0, 0, 1, 0)).toBe(false)
  })
  expect(stood.count).toBe(1)
  stood.getMatrixAt(0, m)
  expect([m.elements[12], m.elements[14]]).toEqual([5, 2])
  expect(value.updateRanges).toHaveLength(0)
  pass(() => {})
  pass(() => expect(herd.keep(first, 0, 0, 0, 1, 0)).toBe(false))
  herd.dispose()
  expect(root.children.every((o) => !(o as T.Mesh).visible || (o as T.InstancedMesh).count)).toBe(true)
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

it('keeps bird feathers free of intra-component self-intersections', () => {
  for (const kind of ['eagle', 'raven'] as const) {
    const g = plumage(kind)
    expect(selfIntersections(g)).toBe(0)
    g.dispose()
  }
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['coat', 'wing', 'wing shadow', 'under', 'shadow', 'feet'])('compiles the %s shader as GLSL ES 3.00 with and without sun', (kind) => {
    const root = new T.Group(), herd = crowd(root)
    herd.add('fox', 3, shipped.get('fox')![3])
    const [feet, fox] = root.children as T.InstancedMesh[]
    const flock = batch(new T.Group(), 'eagle', 1, new T.BufferGeometry()), below = new T.Group()
    marks(below)
    const material = (kind === 'coat' ? fox.material : kind === 'shadow' ? fox.customDepthMaterial : kind === 'wing shadow' ? flock.mesh.customDepthMaterial : kind === 'under' ? (below.children[0] as T.Mesh).material : kind === 'feet' ? feet.material : flock.mesh.material) as T.Material
    const shader = { ...(kind === 'feet' ? material : kind.endsWith('shadow') ? T.ShaderLib.depth : kind === 'under' ? T.ShaderLib.lambert : T.ShaderLib.phong), uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    if (kind === 'coat') {
      // Wet catchlights must scale by available sky/ambient light so unlit scenes stay dark.
      expect(shader.fragmentShader).toContain('skyLight * vec3(')
    }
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
            #define ${kind === 'wing' ? 'USE_COLOR' : 'DOUBLE_SIDED'}
            #define DEPTH_PACKING 3201
            #define USE_INSTANCING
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
    flock.dispose()
    herd.dispose()
  })
