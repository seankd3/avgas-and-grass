// Wear that follows a part's shape and what has happened to it: paint rubs off along its edges, and
// grime and rust gather in its corners and joints. The masks and the order the layers go on follow
// the curvature-wear method in the Blueprint Bin notes, and WORN CASE in the test pins them. What
// is ours, because these parts are boxes and tubes with a handful of vertices:
//   · only a part's own vertices count towards its curvature, never a neighbour that sits close by;
//   · a triangle wider than the wear itself carries its distance to the part's sharp edges instead,
//     so wear stays a strip along the edge however few vertices the face has;
//   · the noise is one texture read, ranked, so a share of rust is a share of the area, near or far.

import * as T from 'three'
import { random } from '../land'

/** How far wear reaches from an edge, m. Also the radius curvature is measured over. */
export const WEAR_M = 0.02
/** Metres one tile of the noise covers, and its texels. */
const TILE_M = 1.6, TEXELS = 256
/** A side no wear starts from: out of reach, but exact in a float32. */
const FAR = 1024
/** The most `rust` a byte holds: covering everything takes a little under this (see rustOver). */
const RUST_SPAN = 1.8
/** Faces meeting at more than this are an edge, not a curve. */
const SHARP = Math.cos((40 * Math.PI) / 180)

/** How far each layer has gone, 0–1 (rust: see rustOver), and whether bare metal lies under the finish. */
export type Amounts = { readonly wear: number; readonly grime: number; readonly dust: number; readonly rust: number; readonly metal: boolean }
export const unworn: Amounts = { wear: 0, grime: 0, dust: 0, rust: 0, metal: false }

/**
 * Curvature of each point: how far its neighbours within `radius` fall below its tangent plane.
 * 0.5 is flat, 1 fully convex, 0 fully concave. A point with fewer than three neighbours in reach
 * looks along its own edges (`ring`) instead.
 */
export function curvature(points: ArrayLike<number>, normals: ArrayLike<number>, radius = WEAR_M, gain = 1, ring?: readonly ReadonlySet<number>[]) {
  const n = points.length / 3, out = new Float32Array(n)
  const cells = new Map<string, number[]>()
  const cell = (i: number, a: number) => Math.floor(points[3 * i + a] / radius)
  for (let i = 0; i < n; i++) {
    const key = `${cell(i, 0)},${cell(i, 1)},${cell(i, 2)}`
    const list = cells.get(key)
    if (list) list.push(i)
    else cells.set(key, [i])
  }
  const near: number[] = []
  for (let i = 0; i < n; i++) {
    near.length = 0
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++)
          for (const j of cells.get(`${cell(i, 0) + x},${cell(i, 1) + y},${cell(i, 2) + z}`) ?? [])
            if (j !== i && Math.hypot(points[3 * j] - points[3 * i], points[3 * j + 1] - points[3 * i + 1], points[3 * j + 2] - points[3 * i + 2]) <= radius) near.push(j)
    let sum = 0, count = 0
    for (const j of near.length < 3 && ring ? ring[i] : near) {
      const dx = points[3 * j] - points[3 * i], dy = points[3 * j + 1] - points[3 * i + 1], dz = points[3 * j + 2] - points[3 * i + 2]
      sum -= (dx * normals[3 * i] + dy * normals[3 * i + 1] + dz * normals[3 * i + 2]) / Math.max(1e-9, Math.hypot(dx, dy, dz))
      count++
    }
    out[i] = T.MathUtils.clamp(0.5 + 2 * gain * (count ? sum / count : 0), 0, 1)
  }
  return out
}

const byte = (x: number) => Math.round(255 * T.MathUtils.clamp(x, 0, 1))

/**
 * Give a part its wear attributes, once, when its mesh is built. Works on (and returns) an
 * unindexed geometry holding that part alone. `joined` tells whether a point lies against a part
 * this one is fastened to: an edge there is a joint that holds grime, not a corner that is rubbed.
 */
export function dress(source: T.BufferGeometry, amounts: Amounts, joined?: (p: T.Vector3) => boolean) {
  const g = source.index ? source.toNonIndexed() : source
  if (g !== source) source.dispose()
  const at = g.getAttribute('position'), n = at.count
  // Weld the corners back into points: neighbours and sides are the shape's, not the buffer's.
  const ids = new Map<string, number>(), point = new Uint32Array(n), xyz: number[] = []
  for (let i = 0; i < n; i++) {
    const x = at.getX(i), y = at.getY(i), z = at.getZ(i)
    const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`
    let id = ids.get(key)
    if (id === undefined) {
      ids.set(key, (id = xyz.length / 3))
      xyz.push(x, y, z)
    }
    point[i] = id
  }
  const v = (id: number, to: T.Vector3) => to.set(xyz[3 * id], xyz[3 * id + 1], xyz[3 * id + 2])
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), d = new T.Vector3()
  const faces: T.Vector3[] = [], areas: number[] = [], normals = new Float32Array(xyz.length)
  const ring = Array.from({ length: xyz.length / 3 }, () => new Set<number>())
  const sides = new Map<string, number[]>()
  for (let t = 0; t < n; t += 3) {
    v(point[t], a), v(point[t + 1], b), v(point[t + 2], c)
    const face = new T.Vector3().crossVectors(d.subVectors(b, a), c.sub(a)), area = face.length()
    faces.push(face.multiplyScalar(1 / Math.max(area, 1e-20)))
    areas.push(area)
    for (let k = 0; k < 3; k++) {
      const p = point[t + ((k + 1) % 3)], q = point[t + ((k + 2) % 3)]
      // Every face counts once towards a corner's normal, by its area and not its split.
      for (let j = 0; j < 3; j++) normals[3 * point[t + k] + j] += face.getComponent(j) * area
      if (p === q) continue
      ring[p].add(q)
      ring[q].add(p)
      const id = Math.min(p, q) + ':' + Math.max(p, q), list = sides.get(id)
      if (list) list.push(t + k)
      else sides.set(id, [t + k])
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    for (let j = 0; j < 3; j++) normals[i + j] /= length
  }
  const curve = curvature(xyz, normals, WEAR_M, 1, ring)
  const against = joined && Uint8Array.from({ length: curve.length }, (_, i) => (joined(v(i, a)) ? 1 : 0))

  const edge = new Float32Array(3 * n).fill(FAR), shape = new Uint8Array(4 * n), by = new Uint8Array(4 * n)
  const wide = new Uint8Array(n / 3)
  for (let t = 0; t < n; t += 3) {
    v(point[t], a), v(point[t + 1], b), v(point[t + 2], c)
    // Narrower than the wear, a face is all edge and the byte at its corners is enough.
    if (areas[t / 3] / Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a), 1e-9) > WEAR_M) wide[t / 3] = 1
  }
  for (const [id, list] of sides) {
    const first = Math.floor(list[0] / 3)
    // Folded, or an open rim: a sheet's lip and a cloth's hem are edges too.
    if (list.length > 1 && list.every((s) => faces[Math.floor(s / 3)].dot(faces[first]) > SHARP)) continue
    const [p, q] = id.split(':').map(Number)
    const inner = list.length === 2 && faces[first].dot(v(point[list[1]], a).sub(v(p, b))) > 1e-6
    const sign = inner || joined?.(v(p, a).add(v(q, b)).multiplyScalar(0.5)) ? -1 : 1
    const length = v(p, a).distanceTo(v(q, b))
    for (const s of list) {
      const t = Math.floor(s / 3), k = s % 3
      if (!wide[t]) continue
      // The height of the corner facing this side runs to nothing along it, so what the pixel gets
      // is its distance from the side. A joint's is negative.
      for (let j = 0; j < 3; j++) edge[3 * (3 * t + j) + k] = j === k ? (sign * areas[t]) / length : 0
      // A hair of sign at the side itself, where the distance is nothing.
      if (sign < 0) for (let j = 0; j < 3; j++) if (j !== k) edge[3 * (3 * t + j) + k] = -1e-6
    }
  }
  for (let i = 0; i < n; i++) {
    let bend = wide[Math.floor(i / 3)] ? 0 : 2 * curve[point[i]] - 1
    if (bend && against?.[point[i]]) bend = -Math.abs(bend)
    shape.set([Math.round(128 + 127 * bend), amounts.metal ? 255 : 0, 255], 4 * i)
    // The last one counts down: WebGL reads a missing attribute as (0, 0, 0, 1), and that must be unworn.
    by.set([byte(amounts.wear), byte(amounts.grime), byte(amounts.dust), byte(1 - amounts.rust / RUST_SPAN)], 4 * i)
  }
  g.setAttribute('wearEdge', new T.BufferAttribute(edge, 3))
  g.setAttribute('wearShape', new T.BufferAttribute(shape, 4, true))
  g.setAttribute('wearBy', new T.BufferAttribute(by, 4, true))
  return g
}

/** The amount of rust that leaves a share `area` of a flat face rusted, from ranked noise. */
export function rustOver(area: number) {
  if (!(area > 0)) return 0
  // The mask is a ramp 0.12 wide over evenly spread ranks; take the threshold its mean puts at `area`.
  const cut = area < 0.06 ? 1 - Math.sqrt(0.24 * area) : area > 0.94 ? Math.sqrt(0.24 * (1 - Math.min(1, area))) - 0.12 : 0.94 - area
  return (1.45 - cut) / 0.9
}

/** GLSL of floats, tested as it stands: the masks, and the layers over one channel. C is curvature, n the noise. */
export const layers = /* glsl */ `
  float ramp(float x, float t, float w) { return clamp((x - t) / w, 0., 1.); }
  float wearMask(float C, float n, float W) {
    return W <= 0. ? 0. : ramp(clamp(2. * C - 1., 0., 1.) + 1.2 * (n - .5), 1. - W, .08);
  }
  float grimeMask(float C, float ao, float n, float G) {
    return G <= 0. ? 0. : ramp(max(clamp(1. - 2. * C, 0., 1.), 1. - ao) + .8 * (n - .5), 1. - G, .2);
  }
  float dustMask(float up, float n, float D) {
    return D <= 0. ? 0. : ramp(up, .45, .4) * ramp(n, .75 * (1. - D), .15);
  }
  float rustMask(float C, float worn, float n, float R) {
    return R <= 0. ? 0. : ramp(max(clamp(1. - 2. * C, 0., 1.), worn) + n, 1.45 - .9 * R, .12);
  }
  float rustShare(float R) { return R <= 0. ? 0. : clamp(.9 * R - .51, 0., 1.); }
  float wornColour(float base, float under, float rusty, float dirty, float dusty, float w, float r, float g, float d) {
    return mix(mix(mix(mix(base, under, w), rusty, r), dirty, .85 * g), dusty, d);
  }
  float wornRoughness(float base, float under, float w, float r, float g, float d, float B, float n) {
    float x = mix(mix(base, under, w), .85, r);
    x = mix(mix(x, max(x, .7), g), .9, d);
    return clamp(x * (1. + .5 * B * (n - .5)), 0., 1.);
  }
  float wornMetal(float base, float under, float w, float r, float g, float d) {
    return mix(base, under, w) * (1. - r) * (1. - g) * (1. - d);
  }`

/** GLSL: the part's curvature at this pixel, from the byte at its corners and its distance to an edge. */
const shapeAt = /* glsl */ `
  varying vec3 vWearEdge, vWearShape;
  float curveAt(float footprint) {
    // A geometry nobody dressed has no shape to go by.
    if (vWearShape.z < .5) return .5;
    vec3 edge = vWearEdge;
    float bend = (vWearShape.x * 255. - 128.) / 127.;
    vec3 out3 = mix(vec3(${FAR}.), edge, greaterThanEqual(edge, vec3(0.)));
    vec3 in3 = mix(vec3(${FAR}.), -edge, lessThan(edge, vec3(0.)));
    float convex = min(out3.x, min(out3.y, out3.z)), concave = min(in3.x, min(in3.y, in3.z));
    // A pixel wider than the strip sees only its share of it.
    float thin = min(1., ${WEAR_M} / max(footprint, 1e-4));
    bend += thin * ((1. - smoothstep(0., ${WEAR_M}, convex)) - (1. - smoothstep(0., ${WEAR_M}, concave)));
    return .5 + .5 * clamp(bend, -1., 1.);
  }`

/** Four tiling noise fields, each replaced by its rank: exactly the share t of texels lie below t. */
export function rankedNoise(size = TEXELS) {
  const data = new Uint8Array(4 * size * size), rng = random(9173)
  // Chips, blots, rust seeds and fine break-up, by how many cells their coarsest octave has.
  for (const [channel, start] of [32, 8, 12, 64].entries()) {
    const field = new Float32Array(size * size)
    for (let cells = start, weight = 1; cells <= size; cells *= 2, weight *= 0.58) {
      const lattice = Float32Array.from({ length: cells * cells }, rng)
      const ease = (x: number) => x * x * (3 - 2 * x)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const u = (x * cells) / size, w = (y * cells) / size, i = Math.floor(u), j = Math.floor(w)
          const fu = ease(u - i), fv = ease(w - j), i1 = (i + 1) % cells, j1 = ((j + 1) % cells) * cells
          const p = lattice[i + j * cells], q = lattice[i1 + j * cells], r = lattice[i + j1], s = lattice[i1 + j1]
          field[x + y * size] += weight * (p + (q - p) * fu + (r - p) * fv + (p - q - r + s) * fu * fv)
        }
    }
    const order = Uint32Array.from(field, (_, i) => i).sort((p, q) => field[p] - field[q])
    order.forEach((texel, rank) => (data[4 * texel + channel] = Math.floor((256 * rank) / order.length)))
  }
  return data
}

const linear = (r: number, g: number, b: number) => {
  const c = new T.Color().setRGB(r, g, b, T.SRGBColorSpace)
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}
/** Bring a part's shape to the fragment shader, where curveAt(metres a pixel covers) reads it. */
export function carryShape(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = 'attribute vec3 wearEdge; attribute vec4 wearShape; varying vec3 vWearEdge, vWearShape;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWearEdge = wearEdge; vWearShape = wearShape.xyz;')
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + shapeAt)
}

const pars = /* glsl */ `
  uniform sampler2D wearNoise;
  varying vec3 vWearAt, vWearFace;
  varying vec4 vWearBy;
  ${layers}`

const surface = /* glsl */ `
  #include <metalnessmap_fragment>
  {
    vec3 side = abs(vWearFace);
    vec2 on = (side.x > max(side.y, side.z) ? vWearAt.zy : side.y > side.z ? vWearAt.xz : vWearAt.xy) / ${TILE_M.toFixed(2)};
    vec2 onX = dFdx(on), onY = dFdy(on);
    vec3 faceUp = inverseTransformDirection(normalize(vNormal), viewMatrix);
    float R = (1. - vWearBy.w) * ${RUST_SPAN};
    if (vWearBy.x + vWearBy.y + vWearBy.z + R > 0.) {
      float footprint = ${TILE_M.toFixed(2)} * max(length(onX), length(onY));
      // Past a few centimetres a pixel the noise is its own mean, and is not read.
      float far = smoothstep(.02, .08, footprint);
      vec4 n = far < 1. ? mix(textureGrad(wearNoise, on, onX, onY), vec4(.5), far) : vec4(.5);
      float C = curveAt(footprint);
      float w = wearMask(C, n.r, vWearBy.x), g = grimeMask(C, 1., n.g, vWearBy.y), d = dustMask(faceUp.y, n.g, vWearBy.z);
      float r = mix(rustMask(C, w, n.b, R), rustShare(R), far);
      bool metal = vWearShape.y > .5;
      // Under paint is metal. Under weathered wood is paler wood.
      vec3 base = diffuseColor.rgb, under = metal ? ${linear(0.56, 0.57, 0.58)} : min(vec3(1.), mix(vec3(dot(base, vec3(.3, .59, .11))), base, .6) * 1.45);
      vec3 rusty = mix(vec3(.12, .03, .01), vec3(.3, .1, .03), n.r), dirty = ${linear(0.22, 0.19, 0.15)}, dusty = ${linear(0.71, 0.67, 0.6)};
      for (int i = 0; i < 3; i++) diffuseColor[i] = wornColour(base[i], under[i], rusty[i], dirty[i], dusty[i], w, r, g, d);
      roughnessFactor = wornRoughness(roughnessFactor, metal ? .35 : .8, w, r, g, d, .3, n.a);
      metalnessFactor = wornMetal(metalnessFactor, metal ? 1. : 0., w, r, g, d);
    }
  }`

let cachedWearNoise: Uint8Array | undefined
const pendingWearTextures = new Set<T.DataTexture>()

/** Upgrade all browser wear-noise textures once the worker finishes computing (or loading from cache) rankedNoise(). */
export function upgradeWearNoise(bytes: Uint8Array) {
  cachedWearNoise = bytes
  for (const tex of pendingWearTextures) {
    const dest = tex.image.data as Uint8Array
    if (dest.length === bytes.length) {
      dest.set(bytes)
      tex.needsUpdate = true
    }
  }
  pendingWearTextures.clear()
}

/** Let a standard material show the wear its geometries carry. A geometry without any looks as new. */
export function weathered(m: T.MeshStandardMaterial) {
  const asyncBuild = typeof Worker !== 'undefined' && !cachedWearNoise
  const data = cachedWearNoise
    ? cachedWearNoise.slice()
    : asyncBuild
      ? new Uint8Array(4 * TEXELS * TEXELS).fill(128)
      : (cachedWearNoise = rankedNoise()).slice()
  const noise = new T.DataTexture(data, TEXELS, TEXELS)
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  noise.magFilter = T.LinearFilter
  noise.minFilter = T.LinearMipmapLinearFilter
  noise.generateMipmaps = true
  noise.needsUpdate = true
  if (asyncBuild) pendingWearTextures.add(noise)
  m.addEventListener('dispose', () => {
    pendingWearTextures.delete(noise)
    noise.dispose()
  })
  const prepare = m.onBeforeCompile, key = m.customProgramCacheKey() + '-worn'
  m.customProgramCacheKey = () => key
  m.onBeforeCompile = (shader, renderer) => {
    prepare.call(m, shader, renderer)
    shader.uniforms.wearNoise = { value: noise }
    carryShape(shader)
    shader.vertexShader = 'attribute vec4 wearBy; varying vec4 vWearBy; varying vec3 vWearAt, vWearFace;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWearBy = wearBy; vWearAt = position; vWearFace = normal;')
    // The masks use three.js's own helpers, so they go in after them.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + pars)
      .replace('#include <metalnessmap_fragment>', surface)
  }
}
