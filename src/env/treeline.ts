import { worldOrder } from './drawOrder'
import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  Discard,
  distance,
  dot,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  If,
  log2,
  max,
  min,
  mix,
  mod,
  normalize,
  positionLocal,
  smoothstep,
  sqrt,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { altitude, bank, random, smooth } from '../land'
import { discardHashedAlpha, foliageSnowNode, getSceneWeather, type WeatherTSL } from '../tsl/atmosphere'
import { ecology, hardwoods } from './ecology'
import { distantCrown } from './flora/distantMix'
import { groveAtlas, groveSpan, krummholz } from './flora/groves'
import { exteriorTile } from './perimeter'
import { sunlight } from './weather'

export const groveFar = 3650
export const groveVisibleRange = 3700
export const grovePrefetchRange = 3950

export function groveViewportMetrics(viewportHeight: number, maxPointSize = 64) {
  const height = Math.max(1, viewportHeight)
  const cap = Math.max(1, maxPointSize)
  return {
    halfHeight: height * 0.5,
    maxPx: Math.min(cap, Math.max(1, height * 0.04)),
  }
}

// Retained for backwards compatibility with older callers/tests; WebGPU expands groves
// into native billboard quads so point-size hardware limits no longer apply.
export function bindGroveViewport(_points: T.Object3D, _material: T.Material) {}

/**
 * Expands grove roots (N x 3) and tree params (N x 2) into camera-facing billboard
 * quads (4N vertices, 6N indices) so WebGPU renders crisp, full-size distant groves
 * at any DPR without WebGPU's 1px point-list restriction.
 */
export function expandGroveQuads(roots: Float32Array, trees: Float32Array) {
  const count = Math.floor(roots.length / 3)
  const position = new Float32Array(count * 4 * 3)
  const tree = new Float32Array(count * 4 * 2)
  const corner = new Float32Array(count * 4 * 2)
  const index = new Uint32Array(count * 6)
  const corners = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ]
  for (let i = 0; i < count; i++) {
    const rx = roots[3 * i]
    const ry = roots[3 * i + 1]
    const rz = roots[3 * i + 2]
    const tx = trees[2 * i]
    const ty = trees[2 * i + 1]
    const baseV = i * 4
    for (let c = 0; c < 4; c++) {
      const v = baseV + c
      position[3 * v] = rx
      position[3 * v + 1] = ry
      position[3 * v + 2] = rz
      tree[2 * v] = tx
      tree[2 * v + 1] = ty
      corner[2 * v] = corners[c][0]
      corner[2 * v + 1] = corners[c][1]
    }
    const baseI = i * 6
    index[baseI] = baseV
    index[baseI + 1] = baseV + 1
    index[baseI + 2] = baseV + 2
    index[baseI + 3] = baseV
    index[baseI + 4] = baseV + 2
    index[baseI + 5] = baseV + 3
  }
  return { position, tree, corner, index }
}

/**
 * Pure TSL Distant Treeline Grove Billboard Material.
 */
export function treelineMaterial(wx?: WeatherTSL) {
  const { map, relief } = groveAtlas()
  const material = new MeshBasicNodeMaterial({
    alphaToCoverage: true,
    side: T.DoubleSide,
    fog: !wx,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  })
  const colorTex = texture(map)
  const reliefTex = texture(relief)
  const uWxSun = wx ? wx.uniforms.sun : uniform(sunlight)
  const uWxLight = wx ? wx.uniforms.light : uniform(new T.Color(1, 1, 1))
  const sunlightRGB = wx ? wx.uniforms.sunRadiance : uniform(new T.Color(3, 3, 3))
  const uWxSnow = wx ? wx.uniforms.snow : uniform(0)

  const vVis = varying(float(1), 'vTrVis')
  const vElev = varying(float(0), 'vTrElev')
  const vTone = varying(float(1), 'vTrTone')
  const vCell = varying(vec2(0), 'vTrCell')
  const vLocal = varying(vec2(0), 'vTrLocal')
  const vLit = varying(vec3(0, 1, 0), 'vTrLit')
  const vAir = varying(vec4(0, 0, 0, 1), 'vTrAir')

  material.vertexNode = Fn(() => {
    const root = positionLocal
    const treeAttr = attribute('tree', 'vec2')
    const cornerAttr = attribute('corner', 'vec2')

    const d = distance(root, cameraPosition)
    const vis = smoothstep(float(780), float(1150), d).mul(float(1).sub(smoothstep(float(2850), float(groveFar), d)))

    const id = floor(treeAttr.x)
    const cell = vec2(mod(id, float(8)), floor(id.div(8)))
    const tone = float(0.81).add(fract(treeAttr.x).mul(0.38))
    const mirrorX = fract(treeAttr.x.mul(13)).lessThan(float(0.5)).select(float(-1), float(1))

    const eye = cameraPosition.sub(root).div(max(d, float(0.001)))
    const elevation = smoothstep(float(0.08), float(0.67), eye.y)
    const right = normalize(vec3(eye.z, float(0), eye.x.negate()).add(vec3(0.0001, 0, 0)))
    const up = normalize(cross(eye, right))
    const lit = vec3(mirrorX.mul(dot(right, uWxSun)), dot(up, uWxSun), dot(eye, uWxSun))

    const spanWorld = treeAttr.y.mul(float(groveSpan))
    const spread = fract(treeAttr.x.mul(7)).mul(.28).add(.86)
    const center = vec3(root.x, root.y.add(treeAttr.y.mul(0.5)), root.z)
    const worldPos = center
      .add(right.mul(cornerAttr.x.mul(spanWorld).mul(spread)))
      .add(up.mul(cornerAttr.y.mul(spanWorld)))

    vVis.assign(vis)
    vElev.assign(elevation)
    vTone.assign(tone)
    vCell.assign(cell)
    vLocal.assign(vec2(cornerAttr.x.mul(mirrorX), cornerAttr.y))
    // Evaluate air and cloud at the four expanded corners as for the
    // nearer trees. Coverage below the alpha threshold cannot survive.
    const drop = vis.lessThan(float(0.3))
    If(drop.not(), () => {
      vLit.assign(wx ? lit.mul(wx.cloudDirect(worldPos)) : lit)
      if (wx) vAir.assign(wx.vertexAir(worldPos))
    })

    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(worldPos, float(1))))
    return drop.select(vec4(2, 2, 2, 1), clip)
  })()

  const evalGrove = Fn(() => {
    const loc = vLocal.add(0.5)
    const uvLow = vCell.add(loc).div(vec2(8, 4))
    const uvHigh = uvLow.add(vec2(0, 0.5))
    const fp = fwidth(uvLow).mul(vec2(1024, 512))
    const lod = min(float(4), log2(max(float(1), max(fp.x, fp.y)))).toVar()
    If(max(abs(vLocal.x), abs(vLocal.y)).greaterThan(float(0.4375)), () => { Discard() })

    const sampleCol = mix(colorTex.sample(uvLow).level(lod), colorTex.sample(uvHigh).level(lod), vElev)
    const shape = mix(reliefTex.sample(uvLow).level(lod), reliefTex.sample(uvHigh).level(lod), vElev)

    const coverage = min(float(1), sampleCol.a.mul(float(1.35).sub(sampleCol.a.mul(0.35)))).mul(vVis)
    discardHashedAlpha(coverage, 0.3, 0.62)

    const rgb = sampleCol.rgb.div(max(float(0.23), sampleCol.a)).toVar()
    const shNorm = shape.div(max(float(0.01), sampleCol.a))
    const xy = shNorm.xy.mul(2).sub(1)
    const n = vec3(xy.x, xy.y, sqrt(max(float(0), float(1).sub(dot(xy, xy)))))
    // The lower branches see less of the sky. Let the warm beam
    // follow the actual sun, including its disappearance at dusk.
    const direct = max(float(0), dot(n, vLit))
    const sky = uWxLight.rgb.mul(float(.455).add(shNorm.z.mul(.285)))
    const beam = sunlightRGB.rgb.mul(direct.mul(float(.14).add(shNorm.z.mul(.228))))
    rgb.mulAssign(vTone.mul(shNorm.w))
    If(uWxSnow.greaterThan(float(0)), () => {
      rgb.assign(foliageSnowNode(rgb, uWxSnow))
    })
    rgb.mulAssign(sky.add(beam))
    if (wx) rgb.assign(rgb.mul(vAir.a).add(vAir.rgb))
    return vec4(rgb, coverage)
  })

  const out = evalGrove().toVar('groveOut')
  material.colorNode = out.rgb
  material.opacityNode = out.a

  material.userData.textures = { groveColor: map, groveRelief: relief }
  function release() {
    material.removeEventListener('dispose', release)
    map.dispose()
    relief.dispose()
  }
  material.addEventListener('dispose', release)
  return material
}

export function treeline(scene?: T.Scene) {
  const material = treelineMaterial(scene ? getSceneWeather(scene) : undefined)
  return (x: number, z: number, prepared?: ReturnType<typeof distantRoots>) => {
    const { roots, trees } = prepared ?? distantRoots(x, z)
    if (!roots.length) return
    const q = expandGroveQuads(roots, trees)
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(q.position, 3))
    geometry.setAttribute('tree', new T.BufferAttribute(q.tree, 2))
    geometry.setAttribute('corner', new T.BufferAttribute(q.corner, 2))
    geometry.setIndex(new T.BufferAttribute(q.index, 1))
    const mesh = new T.Mesh(geometry, material)
    mesh.renderOrder = worldOrder.vegetation
    return mesh
  }
}

export const groveLimit = 144

function appendGroves(x: number, z: number, roots: number[], trees: number[]) {
  const rng = random(Math.imul(x, 174337) ^ Math.imul(z, 751813) ^ 531)
  const sites = Array.from({ length: 256 }, (_, i) => {
    const u = x + ((i % 16) + 0.1 + 0.8 * rng()) * 64
    const v = z + ((i >> 4) + 0.1 + 0.8 * rng()) * 64
    const y = altitude(u, v)
    const shore = y > 2.4 && y < 425 ? bank(u, v) : 0
    const stand = shore > 5 ? ecology(u, v, y, shore) : undefined
    const cover = stand ? stand.canopy * (1 - stand.burn) : 0
    return { u, v, y, shore, cover, score: 0 }
  })
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i]
    if (site.cover < 0.08) continue
    const west = i % 16 ? sites[i - 1] : site
    const east = i % 16 < 15 ? sites[i + 1] : site
    const north = sites[i - 16] ?? site
    const south = sites[i + 16] ?? site
    const edge = site.cover - Math.min(west.cover, east.cover, north.cover, south.cover)
    const crest = site.y - Math.min(Math.max(west.y, east.y), Math.max(north.y, south.y))
    const priority = Math.max(smooth(0.14, 0.55, edge), smooth(2, 10, crest), 1 - smooth(24, 65, site.shore))
    site.score = site.cover * (0.29 + 0.71 * priority) - rng()
  }
  const selected = sites.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
  for (const { u, v, y, shore, cover } of selected.slice(0, groveLimit)) {
    const south = (y - altitude(u, v + 6)) / 6
    const slope = Math.max(Math.abs(south), Math.abs(y - altitude(u + 6, v)) / 6)
    if (slope > 0.72) continue
    const stand = ecology(u, v, y, shore, slope, south)
    const [tree, h] = distantCrown(stand, u, v, rng(), rng(), rng())
    const scrub = cover < 0.26 || stand.willow + stand.alder > 0.54
    const gold = hardwoods(stand)
    const mixed = gold > 0.18 && gold < 0.65
    const twisted = stand.high > 0.48 && tree < 8
    const id = twisted
      ? krummholz
      : scrub
        ? 12 + Math.floor(3 * rng())
        : tree >= 8
          ? Math.floor(tree)
          : (mixed ? 4 : 0) + (Math.floor(tree) % 4)
    roots.push(u, y, v)
    trees.push(id + (tree % 1), twisted || scrub ? Math.max(4.1, h * 0.62) : h)
  }
}

export function distantRoots(x: number, z: number) {
  const roots: number[] = []
  const trees: number[] = []
  appendGroves(x, z, roots, trees)
  return { roots: new Float32Array(roots), trees: new Float32Array(trees) }
}

export function tileGroves(x: number, z: number) {
  const roots: number[] = []
  const trees: number[] = []
  for (const u of [x, x + 1024]) {
    for (const v of [z, z + 1024]) {
      if (exteriorTile(u, v, 1024)) continue
      appendGroves(u, v, roots, trees)
    }
  }
  return { roots: new Float32Array(roots), trees: new Float32Array(trees) }
}
