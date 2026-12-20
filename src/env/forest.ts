import { worldOrder } from './drawOrder'
import * as T from 'three'
import { MeshBasicNodeMaterial, MeshLambertNodeMaterial, type Node } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  Discard,
  distance,
  dot,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  If,
  length,
  log2,
  mat3,
  max,
  min,
  mix,
  modelViewMatrix,
  normalGeometry,
  normalLocal,
  normalViewGeometry,
  normalize,
  positionGeometry,
  positionView,
  positionViewDirection,
  positionWorld,
  referenceAttribute,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl'
import { random } from '../land'
import { treeIndex } from '../render/plots'
import { reflectLayer } from '../render/reflection'
import {
  discardHashedAlpha,
  foliageSnowNode,
  getSceneWeather,
  leafTransmissionNode,
  type WeatherTSL,
} from '../tsl/atmosphere'
import type { Obstacle } from '../world'
import { groundModels, species, treeModels } from './boughs'
import {
  atlasHeight, atlasWidth, crownColor, crownGeometry, crownHeight, crownRanges, crownWidth, gutter,
  leafHeight, leafRow, leafStride, leafWidth, row, sprayRange, sprayRow, stride, topRow,
} from './crowns'
import { capacity, coverReach, groundPlots } from './flora/cover'
import { canopyWind, stemHeight, stemLean, stemMatrix, type CanopyAir } from './flora/standForm'
import { sampleStem, type Stem } from './plant'
import { scatter } from './scatter'
import { shadeField, shadeSpan } from './shade'
import { crownRange, flyway, streamStands } from './stands'
import { sunlight } from './weather'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any

type Surface = (x: number, z: number) => number
type TreeClock = { value: number; air?: CanopyAir }
const cellSize = 600
const farBase = 280
const metresPerHeight = 68
const nearEnd = 42
const nearRadius = nearEnd + 1
type Stand = { x: number; z: number; trees: Stem[] }

function populate(surface: Surface, obstacles: Obstacle[]) {
  const rng = random(235)
  const stands = new Map<string, Stand>()
  scatter(flyway.left, flyway.top, flyway.right, flyway.bottom, 9, (x, z) => {
    const stem = sampleStem(x, z, surface, rng)
    if (!stem) return
    stem.h = stemHeight(stem.y, stem.id, stem.angle, stem.h)
    const a = Math.floor(x / cellSize)
    const b = Math.floor(z / cellSize)
    const key = a + ',' + b
    if (!stands.has(key)) stands.set(key, { x: (a + 0.5) * cellSize, z: (b + 0.5) * cellSize, trees: [] })
    stands.get(key)!.trees.push(stem)
    stem.lean = stemLean(stem.y, stem.width, stem.id, stem.angle)
    obstacles.push(stem)
  })
  return [...stands.values()]
}

type TreeBuilder = Parameters<MeshBasicNodeMaterial['setupDiffuseColor']>[0]

// Both materials read the packed stand data in their vertex stage. Three
// normally multiplies the entire diffuse output by it a second time, which
// also paints birch bark the colour of autumn leaves.
function treeDiffuse(builder: TreeBuilder, setup: () => void) {
  const obj = builder.object as T.InstancedMesh
  const saved = obj.instanceColor
  obj.instanceColor = null
  try {
    setup()
  } finally {
    obj.instanceColor = saved
  }
}

/**
 * Pure TSL Octahedral Crown Impostors & Inclined Canopy Sprays.
 * Zero onBeforeCompile hacks; uses unified WeatherTSL for cloud shadows,
 * backlit birch transmission glow, snow dusting, and scene.fogNode aerial perspective.
 */
export function crownsMaterial(
  crowns: T.Texture,
  timeRef: TreeClock,
  _previousTime?: { value: number },
  wx?: WeatherTSL,
) {
  class CrownNodeMaterial extends MeshBasicNodeMaterial {
    override setupDiffuseColor(builder: TreeBuilder) {
      treeDiffuse(builder, () => super.setupDiffuseColor(builder))
    }
  }

  const mat = new CrownNodeMaterial({
    alphaToCoverage: true,
    side: T.DoubleSide,
    fog: !wx,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  })
  const breeze = uniform(new T.Vector4())
  const uWind = breeze.x
  const uSun = uniform(sunlight)
  const uTint = uniform(new T.Color(0xffffff))
  const crownTex = texture(crowns)

  const uWxSun = wx ? wx.uniforms.sun : uSun
  const uWxSolar = wx ? wx.uniforms.solarScale : uniform(1)
  const uWxLight = wx ? wx.uniforms.light : uniform(new T.Color(1, 1, 1))
  const uWxSnow = wx ? wx.uniforms.snow : uniform(0)

  const vMainUv = varying(vec2(0), 'vCrnUv0')
  const vSecondUv = varying(vec2(0), 'vCrnUv1')
  const vAbove = varying(vec3(0), 'vCrnAbove')
  const vWeights = varying(vec3(1, 0, 0), 'vCrnW')
  const vVis = varying(float(1), 'vCrnVis')
  const vTint = varying(vec3(1), 'vCrnTint')
  const vIrradiance = varying(vec3(1), 'vCrnLight')
  const vAir = varying(vec4(0, 0, 0, 1), 'vCrnAir')

  const crownUV = (id: FloatNode, start: FloatNode, coord: Vec2Node, height = crownHeight) => {
    const px = id.mul(stride).add(gutter).add(coord.x.mul(crownWidth))
    const py = start.add(gutter).add(float(1).sub(coord.y).mul(height))
    return vec2(px.div(atlasWidth), float(1).sub(py.div(atlasHeight)))
  }
  const needleNormal = varying(vec3(0, 1, 0), 'vNeedleNormal')

  mat.vertexNode = Fn(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const instMat = referenceAttribute('instanceMatrix', 'mat4') as any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const instCol = referenceAttribute('instanceColor', 'vec3') as any
    const root = instMat.mul(vec4(0, 0, 0, 1)).xyz
    const eye = cameraPosition.sub(root)
    const dist = length(eye)
    const id = floor(instCol.x)
    const col0 = instMat.mul(vec4(1, 0, 0, 0))
    const col1 = instMat.mul(vec4(0, 1, 0, 0))
    const w = col0.x
    const h = col1.y
    const leanX = col1.x
    const leanZ = col1.z
    const reach = min(float(crownRange), float(farBase).add(h.mul(metresPerHeight)))
    const spray = normalGeometry.y.lessThan(float(0.5))

    const culled = dist.lessThanEqual(float(24)).or(dist.greaterThanEqual(reach)).or(spray.and(dist.greaterThanEqual(float(sprayRange)).or(id.greaterThanEqual(float(14)))))

    const angle = fract(instCol.x).mul(8)
    const ca = cos(angle)
    const sa = sin(angle)
    const relief = float(1).sub(smoothstep(float(86), float(sprayRange), dist))
    const fade = smoothstep(float(24), float(nearEnd), dist)
    const coverage = smoothstep(float(0), float(0.56), fade).mul(float(1).sub(smoothstep(reach.mul(0.52), reach, dist)))
    const vis = coverage.toVar()

    const offset = vec3(0).toVar()
    const outward = vec3(0, 1, 0).toVar()
    const lightVal = float(1).toVar()
    const mainUv = vec2(0).toVar()
    const secUv = vec2(0).toVar()
    const above = vec3(0, 0, id).toVar()
    const weights = vec3(1, 0, 0).toVar()
    const uvIn = uv()

    If(spray, () => {
      const radial = vec2(ca.mul(normalGeometry.x).add(sa.mul(normalGeometry.z)), ca.mul(normalGeometry.z).sub(sa.mul(normalGeometry.x)))
      const tangent = vec2(radial.y, radial.x.negate())
      const u = float(0).toVar()
      const facing = float(0).toVar()
      If(id.lessThan(8), () => {
        // Spruce fans stay attached to the stem as its yaw and lean change.
        const extent = normalGeometry.x.mul(0.04).add(0.46)
        offset.xz.assign(radial.mul(uvIn.x.mul(w).mul(extent)))
        const y = uvIn.y.mul(normalGeometry.z.mul(0.016).add(0.984))
        offset.y.assign(y.mul(h))
        u.assign(uvIn.x.mul(normalGeometry.x.lessThan(0).select(-0.5, 0.5)).add(0.5))
        const line = eye.xz.sub(vec2(leanX, leanZ).mul(eye.y.div(h)))
        facing.assign(abs(dot(tangent, line)).div(max(float(0.01), dist)))
        outward.assign(vec3(radial.x, y.mul(0.48).add(0.34), radial.y))
      }).Else(() => {
        const y = normalGeometry.x.mul(0.067).add(0.64).add(positionGeometry.y.mul(0.55))
        offset.xz.assign(radial.mul(float(0.25).sub(positionGeometry.y.mul(0.13)))
          .add(tangent.mul(positionGeometry.x.mul(0.62))).mul(w))
        offset.y.assign(y.mul(h))
        const side = radial.add(tangent.mul(positionGeometry.x.mul(1.9)))
        outward.assign(normalize(vec3(side.x, positionGeometry.y.add(0.47), side.y)))
        u.assign(normalGeometry.x.lessThan(0).select(float(1).sub(uvIn.x), uvIn.x))
        facing.assign(abs(dot(radial, eye.xz).add(eye.y.mul(0.13 / 0.55).mul(w).div(h))).div(max(float(0.01), dist)))
      })
      lightVal.assign(dot(outward, uSun).mul(0.52).add(0.87))
      mainUv.assign(crownUV(id, float(sprayRow), vec2(u, uvIn.y)))
      const overhead = smoothstep(float(0.54), float(0.92), eye.y.div(max(float(0.01), dist)))
      vis.mulAssign(relief.mul(uvIn.y.mul(0.31).add(0.69)).mul(smoothstep(float(0.12), float(0.42), facing))
        .mul(float(1).sub(overhead.mul(0.88))))
    }).Else(() => {
      const view = eye.div(max(float(0.001), dist))
      const right = normalize(vec3(eye.z, float(0), eye.x.negate()).add(vec3(0.0001, 0, 0)))
      // view.xz * rotate (transpose)
      const locX = view.x.mul(ca).sub(view.z.mul(sa))
      const locZ = view.x.mul(sa).add(view.z.mul(ca))
      const pitch = smoothstep(float(0.54), float(0.98), view.y)
      const wRaw = vec3(locZ.mul(locZ), locX.mul(locX), pitch.mul(view.y).mul(view.y))
      const wNorm1 = wRaw.div(max(float(1e-5), wRaw.x.add(wRaw.y).add(wRaw.z)))
      const wCut = max(vec3(0), wNorm1.sub(0.045))
      weights.assign(wCut.div(max(float(1e-5), wCut.x.add(wCut.y).add(wCut.z))))
      const opposite = vec2(1).sub(step(vec2(0), vec2(locZ, locX))).toVar()
      If(id.greaterThanEqual(species.birch.start).and(id.lessThan(species.alder.start)), () => {
        // A sign change mirrors only the leaf image whose weight is zero
        // at that bearing. Keep the original continuous blend and sway.
        const base = species.birch.start * stride + gutter
        const i = id.sub(species.birch.start)
        const u = abs(opposite.sub(uvIn.x)).mul(leafWidth)
        const v = float(1).sub(uvIn.y).mul(leafHeight)
        const upright = vec2(u.x.add(base), i.mul(leafRow).add(gutter).add(v))
        const transposedX = v.add(base + leafStride)
        const last = vec2(transposedX, u.x.add((species.alder.start - species.birch.start) * leafStride + gutter))
        const side = vec2(transposedX, i.mul(leafStride).add(gutter).add(u.y))
        const scale = vec2(1 / atlasWidth, -1 / atlasHeight)
        mainUv.assign(mix(upright, last, step(float(species.poplar.start), id)).mul(scale).add(vec2(0, 1)))
        secUv.assign(side.mul(scale).add(vec2(0, 1)))
      }).Else(() => {
        mainUv.assign(crownUV(id, opposite.x.mul(2 * row), uvIn))
        secUv.assign(crownUV(id, opposite.y.mul(2 * row).add(row), uvIn))
      })
      const axX = right.x.mul(ca).sub(right.z.mul(sa))
      const axZ = right.x.mul(sa).add(right.z.mul(ca))
      const top = smoothstep(float(0.69), float(0.98), view.y)
      const screenUp = cross(view, right)
      const upDir = mix(vec3(0, 1, 0), screenUp.mul(w.div(max(float(0.01), h))), top)
      const projected = clamp(dot(screenUp, upDir).mul(h).div(w), float(1), float(1.75))
      const along = positionGeometry.y.sub(float(1).sub(pitch).mul(0.15)).mul(projected)
      const overhead = vec2(0.5).add(vec2(axX, axZ).mul(positionGeometry.x)).add(vec2(axZ, axX.negate()).mul(along))
      above.assign(vec3(overhead.x, overhead.y, id))
      offset.assign(right.mul(positionGeometry.x.mul(w)).add(upDir.mul(positionGeometry.y.mul(h)))
        .add(vec3(float(0), h.mul(mix(float(0.49), float(0.72), top)), float(0))))
      const fir = view.mul(0.53).add(right.mul(positionGeometry.x.mul(2.3))).add(upDir.mul(positionGeometry.y.mul(0.56).add(0.34)))
      const leafy = normalize(view.mul(0.64).add(right.mul(positionGeometry.x.mul(2))).add(upDir.mul(positionGeometry.y)))
      const dome = view.mul(0.72).add(right.mul(positionGeometry.x).add(screenUp.mul(positionGeometry.y)).mul(2.1))
      outward.assign(mix(id.lessThan(8).select(fir, leafy), dome, pitch))
      lightVal.assign(dot(normalize(outward), uSun).mul(0.55).add(0.92))
    })

    // Open-grown spruce spread below the leader. The foot of the tree stays fixed.
    const shelter = fract(angle.mul(1.79).add(instCol.y.mul(7.31)))
    If(id.lessThan(14), () => {
      const vigour = fract(angle.mul(3.73).add(instCol.z.mul(11.43)))
      const extent = id.lessThan(8).select(vigour.mul(0.62).sub(0.08), vigour.mul(0.29).sub(0.12))
      const bend = vec2(sa, ca).mul(shelter.sub(0.5)).mul(w).mul(id.lessThan(8).select(0.43, 0.23))
      offset.xz.addAssign(offset.xz.mul(extent).add(bend.mul(offset.y.div(h))).mul(smoothstep(float(42), float(166), dist)))
    })

    // Bend the tree by its height above the root. Use the same phase and
    // axis through the transition to the nearby branch mesh.
    const leanFrac = offset.y.div(max(float(0.01), h))
    If(dist.lessThan(float(260)), () => {
      const sway = sin(uWind.mul(1.9).add(dot(root.xz, vec2(0.15, 0.21))))
      const fadeOut = float(1).sub(smoothstep(float(175), float(260), dist))
      offset.xz.addAssign(breeze.yz.mul(offset.y).mul(leanFrac).mul(sway).mul(fadeOut))
    })
    const worldP = root.add(offset).add(vec3(leanX.mul(leanFrac), float(0), leanZ.mul(leanFrac)))

    const tint = vec3(instCol.y, instCol.z, instCol.z.mul(0.88)).toVar()
    const radiance = vec3(lightVal).toVar()
    const glow = vec3(0).toVar()
    const isBirch = id.greaterThanEqual(float(8)).and(id.lessThan(float(14)))
    If(isBirch, () => {
      const through = leafTransmissionNode(dot(outward, uWxSun), dot(eye.div(max(float(0.001), dist)), uWxSun).negate())
      glow.assign(vec3(0.99, 0.73, 0.32).mul(through.div(max(float(0.05), lightVal))).mul(smoothstep(float(0), float(0.12), uWxSun.y)).mul(smoothstep(float(0.26), float(0.66), leanFrac)))
    }).ElseIf(id.lessThan(float(8)), () => {
      const needles = mix(vec3(0.69, 0.81, 1.01), vec3(1.16, 1.09, 0.78), shelter)
      const cast = id.greaterThanEqual(4).select(vec3(0.88, 0.92, 0.96), vec3(1))
      radiance.assign(mix(vec3(1), needles.mul(cast), smoothstep(float(35), float(130), dist)))
    }).Else(() => {
      tint.assign(vec3(instCol.z))
    })

    needleNormal.assign(outward)
    vMainUv.assign(mainUv)
    vSecondUv.assign(secUv)
    vAbove.assign(above)
    vWeights.assign(weights)
    vVis.assign(vis)
    vTint.assign(tint.mul(clamp(float(0.38).add(leanFrac.mul(0.69)), float(0.38), float(1.07))).mul(radiance).mul(uTint))
    // Visibility varies by corner on the branch cards. Moving just one
    // corner outside clip space stretches a triangle across the viewport.
    const drop = culled.or(coverage.lessThan(float(0.03)))
    // Instance matrices here contain packed tree data, not an ordinary
    // world transform. Integrate the atmosphere at the four actual crown
    // corners before rasterising thousands of overlapping leaf pixels.
    If(drop.not(), () => {
      const cloud = wx ? wx.cloudDirect(worldP) : float(1)
      const transmission = vec3(1).add(glow.mul(uWxSolar).mul(cloud))
      vIrradiance.assign(transmission.mul(mix(float(0.45), float(1), cloud)).mul(uWxLight.rgb))
      if (wx) vAir.assign(wx.vertexAir(worldP))
    })
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(worldP, float(1))))
    return drop.select(vec4(2, 2, 2, 1), clip)
  })()

  const sampleCrown = (coord: Vec2Node) => {
    const size = vec2(atlasWidth, atlasHeight)
    const dx = dFdx(coord).mul(size), dy = dFdy(coord).mul(size)
    const span = dx.mul(dx).add(dy.mul(dy))
    const lod = min(float(4), log2(max(float(1), max(span.x, span.y))).mul(0.5))
    return crownTex.sample(coord).level(lod)
  }

  const evalCrown = Fn(() => {
    If(vVis.lessThan(float(0.03)), () => { Discard() })
    const sampleCol = vec4(0).toVar()
    If(vWeights.x.greaterThan(float(0)), () => {
      sampleCol.addAssign(sampleCrown(vMainUv).mul(vWeights.x))
    })
    If(vWeights.y.greaterThan(float(0)), () => {
      sampleCol.addAssign(sampleCrown(vSecondUv).mul(vWeights.y))
    })
    If(vWeights.z.greaterThan(float(0)), () => {
      const rim = abs(vAbove.xy.sub(0.5))
      const mask = float(1).sub(smoothstep(float(0.46), float(0.5), max(rim.x, rim.y)))
      const top = clamp(vec2(vAbove.x, float(1).sub(vAbove.y)), vec2(0), vec2(1))
      sampleCol.addAssign(sampleCrown(crownUV(vAbove.z, float(topRow), top, crownWidth)).mul(vWeights.z.mul(mask)))
    })
    const base = min(float(1), sampleCol.a.mul(float(1.35).sub(sampleCol.a.mul(0.35))))
    const coverage = base.mul(float(1.5).sub(base.mul(0.5))).mul(vVis)
    discardHashedAlpha(coverage, 0.32, 0.56)

    const rgb = sampleCol.rgb.div(max(float(0.23), sampleCol.a)).mul(vTint).toVar()
    If(vAbove.z.lessThan(7.5), () => {
      const beam = smoothstep(float(-0.27), float(0.89), dot(normalize(needleNormal), uSun))
      const daylight = mix(vec3(0.44, 0.57, 0.74), vec3(1.26, 1.20, 1.04), beam)
      rgb.mulAssign(mix(vec3(0.92, 0.98, 1), daylight, uWxSolar))
    })
    If(uWxSnow.greaterThan(float(0)), () => {
      rgb.assign(foliageSnowNode(rgb, uWxSnow))
    })
    rgb.mulAssign(vIrradiance)
    if (wx) rgb.assign(rgb.mul(vAir.a).add(vAir.rgb))
    return vec4(rgb, coverage)
  })

  const crownOut = evalCrown().toVar('crownOut')
  mat.colorNode = crownOut.rgb
  mat.opacityNode = crownOut.a

  // Sync wind & tint cleanly
  const sync = () => {
    canopyWind(breeze.value, timeRef.value, timeRef.air)
    uTint.value.copy(mat.color)
  }
  mat.userData.sync = sync
  return mat
}

/**
 * Pure TSL Near 3D Branches & Forest Floor Undergrowth Material.
 * Features lean-corrected normals, coherent stand wind sway, backlit leaf transmission,
 * snow dusting, and crisp alpha-to-coverage.
 */
export function branchMaterial(
  detail: ReturnType<typeof treeModels>['detail'],
  timeRef: TreeClock,
  shade?: T.Texture,
  wx?: WeatherTSL,
) {
  const ground = !!shade
  class BranchNodeMaterial extends MeshLambertNodeMaterial {
    override setupDiffuseColor(builder: TreeBuilder) {
      if (ground) super.setupDiffuseColor(builder)
      else treeDiffuse(builder, () => super.setupDiffuseColor(builder))
    }
  }
  const mat = new BranchNodeMaterial({
    alphaToCoverage: true,
    side: T.DoubleSide,
    fog: true,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  })

  const breeze = uniform(new T.Vector4())
  const uWind = breeze.x
  const uTint = uniform(new T.Color(0xffffff))
  const mapTex = texture(detail.map)
  const placeholderShade = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  placeholderShade.needsUpdate = true
  const shadeTex = texture(shade ?? placeholderShade)

  const uWxSun = wx ? wx.uniforms.sun : uniform(sunlight)
  const uWxSnow = wx ? wx.uniforms.snow : uniform(0)
  const uSunRad = wx ? wx.uniforms.sunRadiance : uniform(new T.Color(2, 2, 2))

  const vFade = varying(float(0), 'vBrFade')
  const vLeaf = varying(float(0), 'vBrLeaf')
  const vBarkHeight = varying(float(0), 'vBrHeight')
  const vCol = varying(vec3(1), 'vBrCol')
  const vUv = varying(vec2(0), 'vBrUv')

  mat.positionNode = Fn(() => {
    // Three has already applied the instance transform to positionLocal here.
    // Bend in plant space, where Y runs from root to tip. Squaring the world
    // altitude instead can throw a single branch across the entire camera.
    const pos = positionGeometry.toVar()
    const flex = attribute('flex', 'float')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const instMat = referenceAttribute('instanceMatrix', 'mat4') as any
    const root = instMat.mul(vec4(0, 0, 0, 1)).xyz
    const offset = mat3(instMat).mul(positionGeometry)
    const phase = dot(root.xz, vec2(0.15, 0.21))
    const sway = sin(uWind.mul(1.9).add(phase))
    const leaf = step(float(0), flex).mul(mix(float(0.13), float(1), step(float(0.5), flex))).toVar()
    const col = vertexColor().rgb.mul(uTint).toVar()
    const dist = distance(cameraPosition, root)

    if (ground) {
      const fine = instMat.mul(vec4(0, 1, 0, 0)).y.lessThan(float(0.38))
      const fade = fine.select(
        smoothstep(float(9), float(coverReach.inner), dist),
        smoothstep(float(21), float(coverReach.outer), dist),
      )
      const sh = shadeTex.sample(root.xz.div(float(shadeSpan))).level(float(0)).rg
      const variation = fract(phase.mul(81.74))
      const fallen = flex.lessThan(float(-1))
      const heightLight = fallen.select(float(0.87), float(0.22).add(max(float(0), pos.y).mul(0.83)))
      leaf.mulAssign(sh.r)
      col.mulAssign(mix(vec3(0.82, 0.87, 0.96), vec3(1.34, 1.09, 0.88), variation).mul(float(0.34).add(sh.r.mul(0.33)).add(sh.g.mul(0.33))).mul(heightLight))
      If(fallen.not(), () => {
        const gust = sway.add(sin(uWind.mul(0.81).add(phase.mul(0.34))).mul(0.32))
        pos.x.addAssign(pos.y.mul(pos.y).mul(gust.mul(0.061).add(sin(uWind.mul(4.1).add(phase.mul(7)).add(offset.z.mul(5))).mul(0.028))).mul(breeze.w))
      })
      vFade.assign(fade)
    } else {
      const fade = smoothstep(float(24), float(nearEnd), dist)
      // Rotate the outward crown normal into the leaning stem's frame.
      // Solve transpose(basis) * n = local normal, including the shear.
      const radial = positionGeometry.sub(vec3(0, 0.43, 0))
      const n = flex.greaterThanEqual(float(0)).select(normalize(normalGeometry.add(radial.mul(1.35))), normalGeometry)
      const right = instMat.element(0).xz
      const up = instMat.element(1).xyz
      const forward = instMat.element(2).xz
      const lateral = right.mul(n.x).add(forward.mul(n.z)).div(max(float(1e-6), dot(right, right)))
      const vertical = n.y.sub(dot(up.xz, lateral)).div(max(float(1e-4), up.y))
      normalLocal.assign(vec3(lateral.x, vertical, lateral.y))
      vBarkHeight.assign(offset.y)
      const canopyTint = referenceAttribute('instanceColor', 'vec3') as unknown as Node<'vec3'>
      col.assign(flex.lessThan(0).select(vertexColor().rgb, col.mul(canopyTint)))
      If(flex.greaterThan(float(0)), () => { col.mulAssign(vec3(0.91, 1.09, 1.14)) })
      const reach = length(positionGeometry.xz)
      pos.y.addAssign(reach.mul(sin(uWind.mul(3.4).add(phase).add(offset.y.mul(2)))).mul(0.004).mul(breeze.w))
      If(flex.equal(float(0)), () => {
        col.mulAssign(mix(vec3(0.72, 0.83, 1.06), vec3(1), smoothstep(float(0.08), float(0.36), reach)))
      })
      If(flex.greaterThan(float(0.5)), () => {
        const flutter = sin(uWind.mul(13).add(phase).add(dot(offset, vec3(5, 9, 7)))).mul(breeze.w)
        pos.z.addAssign(flutter.mul(0.009))
        pos.y.addAssign(abs(flutter).mul(0.003))
      })
      vFade.assign(fade)
    }

    vLeaf.assign(leaf)
    vCol.assign(col)
    vUv.assign(uv())
    const world = instMat.mul(vec4(pos, 1)).xyz.toVar()
    if (!ground) world.xz.addAssign(breeze.yz.mul(offset.y).mul(positionGeometry.y).mul(sway))
    return world
  })()

  // Both faces describe one outward-facing spray of foliage. A back-facing
  // triangle must not flip the whole branch into shadow as the camera passes.
  mat.normalNode = normalViewGeometry
  const evalBranch = Fn(() => {
    const sprig = mapTex.sample(vUv)
    const col = vCol.mul(sprig.rgb).toVar()
    const alpha = float(1).toVar()
    if (ground) {
      const fadeAlpha = float(1).sub(vFade)
      If(fadeAlpha.lessThan(float(0.06)), () => { Discard() })
      alpha.assign(smoothstep(float(0.18), float(0.82), sprig.a).mul(fadeAlpha))
      discardHashedAlpha(alpha, 0.24, 0.64, fadeAlpha)
    } else {
      const fadeAlpha = float(1).sub(smoothstep(float(0.44), float(1), vFade))
      If(fadeAlpha.lessThan(float(0.03)), () => { Discard() })
      const dx = dFdx(vUv)
      const dy = dFdy(vUv)
      const area = abs(dx.x.mul(dy.y).sub(dx.y.mul(dy.x)))
      const aspect = area.div(max(float(1e-12), dot(dx, dx).add(dot(dy, dy))))
      // A card seen end-on can sample the opaque bark row next door.
      // Fade only the fragile part of its footprint, never the solid stem.
      const plane = cross(dFdx(positionView), dFdy(positionView))
      const range2 = dot(positionView, positionView)
      const facing = abs(dot(plane, positionView)).div(max(float(1e-12), dot(plane, plane).mul(range2).sqrt()))
      const edge = float(0.5).sub(abs(fract(vUv.y.mul(4)).sub(0.5)))
      const footprint = clamp(max(abs(dx.y), abs(dy.y)).mul(4), float(0.006), float(0.12))
      // A magnified, grazing card can turn individual needles into long
      // streaks at arm's length. Let the crossing fans carry that shoot.
      // Outside five metres keep the original silhouette and LOD overlap.
      const nearby = max(float(0), float(1).sub(range2.mul(1 / 25)))
      const spray = smoothstep(float(0.04), float(0.19), aspect.sub(nearby.mul(.125)))
        .mul(smoothstep(float(0.035), float(0.16), facing.sub(nearby.mul(.26))))
        .mul(smoothstep(float(0.28 ** 2), float(0.84 ** 2), range2))
        .mul(smoothstep(footprint.mul(0.42), footprint.mul(1.32), edge))
      // Local metres keep bark scales continuous through tapered segments.
      const grain = vec2(vUv.x.mul(9), vBarkHeight.mul(1.63).add(vUv.x.mul(0.67)))
      const gx = dFdx(grain).mul(0.238), gy = dFdy(grain).mul(0.238)
      const rind = vec2(vUv.x.mul(2.5), vBarkHeight.mul(0.32))
      const rx = dFdx(rind), ry = dFdy(rind)
      If(vLeaf.lessThan(0.01), () => {
        If(vUv.x.lessThan(0.25), () => {
          const warp = grain.add(vec2(sin(vBarkHeight.mul(5)).mul(0.065), 0))
          const cell = vec2(0.006, 0.506).add(abs(fract(warp.mul(0.5)).mul(2).sub(1)).mul(0.238))
          const bark = mapTex.sample(cell).grad(gx, gy).rgb
          col.assign(vCol.mul(mix(sprig.rgb, bark, float(0.73))).mul(vec3(1.05, 1.14, 1.22)))
        })
        const ash = dot(col, vec3(0.24, 0.64, 0.12))
        col.assign(mix(vec3(ash), col, float(0.56)))
        if (wx) {
          const fleck = wx.textures.field.sample(rind).grad(rx, ry).b
          const base = smoothstep(0, 0.94, vBarkHeight.add(fleck.sub(0.5).mul(0.64)))
          const moss = smoothstep(0.56, 0.74, fleck).mul(float(0.88).sub(base.mul(0.44)))
          col.assign(mix(col, col.mul(vec3(0.77, 1.06, 0.69)).add(vec3(0.028, 0.035, 0.015)), moss)
            .mul(base.mul(0.57).add(0.43)))
        }
      })
      alpha.assign(sprig.a.mul(float(1.3).sub(sprig.a.mul(0.3))).mul(mix(float(1), spray, step(float(0.01), vLeaf))).mul(fadeAlpha))
      discardHashedAlpha(alpha, 0.32, 0.62, fadeAlpha)
    }
    If(uWxSnow.greaterThan(float(0)), () => {
      col.assign(foliageSnowNode(col, uWxSnow))
    })
    return vec4(col, alpha)
  })

  const brOut = evalBranch().toVar('brOut')
  mat.colorNode = brOut.rgb
  mat.opacityNode = brOut.a

  // Backlit translucent leaf glow when looking toward sun through foliage
  mat.emissiveNode = Fn(() => {
    const sunView = normalize(mat3(cameraViewMatrix).mul(uWxSun))
    const incidence = dot(normalViewGeometry, sunView)
    const through = leafTransmissionNode(incidence, dot(positionViewDirection, sunView).negate()).mul(vLeaf)
    // Diffuse bounce from the lit shoots above an unlit branch. Follow
    // the sun and cloud cover, independent of which side faces the camera.
    const light = ground ? through : through.add(clamp(float(.34).sub(incidence).mul(.18), 0, .103))
    const day = smoothstep(float(0), float(0.12), uWxSun.y)
    const cloud = wx ? wx.cloudDirect(positionWorld) : float(1)
    return brOut.rgb.mul(uSunRad).mul(light.mul(day).mul(cloud)).mul(vec3(0.28, 0.24, 0.15))
  })()

  mat.addEventListener('dispose', () => placeholderShade.dispose())
  mat.userData.sync = () => {
    canopyWind(breeze.value, timeRef.value, timeRef.air)
    uTint.value.copy(mat.color)
  }
  return mat
}

export function forest(scene: T.Scene, obstacles: Obstacle[], surface: Surface, air: CanopyAir) {
  const time = { value: 0, air }
  const previousTime = { value: 0 }
  const wx = getSceneWeather(scene)
  const stands = populate(surface, obstacles)
  const { models, branches, crowns, detail } = treeModels()
  const cards = crownGeometry()
  const bindCrowns = crownRanges(cards)
  const far = crownsMaterial(crowns, time, previousTime, wx)
  const close = branchMaterial(detail, time, undefined, wx)

  function batch(g: T.BufferGeometry, mat: T.Material, size: number) {
    const mesh = new T.InstancedMesh(g, mat, size)
    mesh.castShadow = mat === close
    mesh.renderOrder = worldOrder.vegetation
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    if (mat === far || mat === close) mesh.layers.enable(reflectLayer)
    scene.add(mesh)
    const release = () => {
      mesh.dispose()
      g.removeEventListener('dispose', release)
    }
    g.addEventListener('dispose', release)
    return mesh
  }
  cards.addEventListener('dispose', () => shadows.texture.dispose())
  const matrix = new T.Matrix4()
  const color = new T.Color()

  const distant = stands.map((stand) => {
    stand.trees.sort((a, b) => b.h - a.h)
    const mesh = batch(cards, far, stand.trees.length)
    bindCrowns(mesh)
    stand.trees.forEach((tree, i) => {
      const { x, y, z, h, width, id, angle } = tree
      mesh.setMatrixAt(i, stemMatrix(matrix, x, y, z, h, width, id, angle, false))
      mesh.setColorAt(i, crownColor(color, tree))
    })
    mesh.computeBoundingSphere()
    return { stand, mesh }
  })

  const near = models.map((g) => batch(g, close, 512))
  // Keep one complete instance layout available for pipeline compilation
  // even on a bare apron, before the first nearby tree is streamed in.
  near[0].setColorAt(0, color.setHex(0xffffff))
  near[0].userData.precompile = 'exterior'
  const surrounding = streamStands(scene, obstacles, cards, far, near, bindCrowns)
  const nearby = treeIndex(stands)
  const shadows = shadeField(nearby, surrounding.stems)
  const ground = branchMaterial(detail, time, shadows.texture, wx)
  const { cover: plants, log: wood } = groundModels()
  const cover = plants.map((g) => batch(g, ground, capacity))
  const logs = batch(wood, ground, 121)
  const alder = batch(models[species.alder.start], ground, 121 * 6)
  const willow = batch(models[species.willow.start], ground, 121 * 6)
  const scatterFloor = groundPlots(surface, cover, logs, alder, willow)
  const floor = [...cover, logs, alder, willow]
  const dynamic = [...near, ...floor]
  const last = new T.Vector3(Infinity, 0, 0)

  return {
    tint(hex: number) {
      for (const mat of [far, close, ground]) {
        mat.color.setHex(hex)
        ;(mat.userData.sync as (() => void) | undefined)?.()
      }
    },
    pendingGroves: () => surrounding.pending() + shadows.pending(),
    shadows: shadows.texture,
    branches,
    update(seconds: number, camera: T.Vector3) {
      previousTime.value = time.value
      time.value = seconds
      ;(far.userData.sync as () => void)()
      ;(close.userData.sync as () => void)()
      ;(ground.userData.sync as () => void)()
      surrounding.update(camera)
      shadows.update(camera)
      if (last.distanceToSquared(camera) < 1) return
      last.copy(camera)
      for (const { stand, mesh } of distant) {
        const dist = Math.hypot(camera.x - stand.x, camera.z - stand.z)
        const minHeight = (dist - cellSize * Math.SQRT1_2 - farBase) / metresPerHeight
        let lo = 0
        let hi = stand.trees.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (stand.trees[mid].h >= minHeight) lo = mid + 1
          else hi = mid
        }
        mesh.count = lo
        mesh.visible = lo > 0
      }
      if (camera.y > 610) {
        for (let i = 0; i < dynamic.length; i++) {
          const mesh = dynamic[i]
          if (mesh.visible) {
            mesh.count = 0
            mesh.visible = false
          }
        }
        return
      }
      for (const mesh of dynamic) mesh.count = 0
      nearby(camera.x, camera.z, nearRadius, ({ x, y, z, h, width, id, angle, tint }) => {
        if ((x - camera.x) ** 2 + (y - camera.y) ** 2 + (z - camera.z) ** 2 > nearRadius ** 2) return
        const mesh = near[id]
        if (mesh.count >= mesh.instanceMatrix.count) return
        mesh.setColorAt(mesh.count, tint)
        mesh.setMatrixAt(mesh.count++, stemMatrix(matrix, x, y, z, h, width, id, angle, true))
      })
      surrounding.close(camera)
      scatterFloor(camera)
      for (let i = 0; i < dynamic.length; i++) {
        const mesh = dynamic[i]
        mesh.visible = mesh.count > 0
        if (!mesh.visible) continue
        const mat = mesh.instanceMatrix
        mat.clearUpdateRanges()
        mat.addUpdateRange(0, mesh.count * mat.itemSize)
        mat.needsUpdate = true
        const col = mesh.instanceColor
        if (col) {
          col.clearUpdateRanges()
          col.addUpdateRange(0, mesh.count * col.itemSize)
          col.needsUpdate = true
        }
        if (!mesh.boundingSphere) mesh.boundingSphere = new T.Sphere()
        mesh.boundingSphere.center.copy(camera)
        mesh.boundingSphere.radius = i < near.length ? nearRadius + 32 : coverReach.outer + 12
      }
    },
  }
}
