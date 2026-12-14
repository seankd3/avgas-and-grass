import * as T from 'three'
import { crownSampling } from './crowns'
import { scatter } from './scatter'
import { capacity, coverReach, groundPlots } from './flora/cover'
import { treeIndex } from '../render/plots'
import { reflectLayer } from '../render/reflection'
import { apron, bank, noise, random, smooth, strips } from '../land'
import { crownRange, flyway, streamStands } from './stands'
import type { Obstacle } from '../world'
import { groundModels, species, treeModels } from './boughs'
import { canopy } from './canopy'
import { shadeField, shadeSpan } from './shade'
import { sunlight } from './weather'

type Surface = (x: number, z: number) => number
type Tree = {
  x: number
  y: number
  z: number
  h: number
  width: number
  id: number
  angle: number
  tint: T.Color
}
const cellSize = 600
const farBase = 320,
  metresPerHeight = 116
// The shader fades out before the edge of the candidate ring.
const nearEnd = 47,
  nearRadius = nearEnd + 1
type Stand = { x: number; z: number; trees: Tree[] }

function protectedGround(x: number, z: number) {
  return (
    apron(x, z) < 12 ||
    strips.some((s) => Math.abs(x - s.x) < 48 && Math.abs(z - s.z) < s.length / 2 + 430)
  )
}

function populate(surface: Surface, obstacles: Obstacle[]) {
  const rng = random(235),
    stands = new Map<string, Stand>()
  function plant(kind: keyof typeof species, x: number, y: number, z: number, h: number) {
    const { start, count, width: ratio } = species[kind]
    const id = start + Math.floor(rng() * count)
    const width = h * ratio * (0.8 + rng() * 0.46)
    const tint = new T.Color().setRGB(0.84 + rng() * 0.31, 0.94 + rng() * 0.15, 0.85 + rng() * 0.36)
    if (kind === 'black') tint.multiply(new T.Color(0.64, 0.84, 0.95))
    if (kind === 'birch' || kind === 'aspen' || kind === 'poplar') {
      const autumn = noise(x / 46 + 34, z / 48) * 0.65 + rng() * 0.35
      tint.setRGB(0.64 + autumn * 1.27, 0.77 + autumn * 0.13, 0.91 - autumn * 0.58)
    }
    tint.multiplyScalar(0.65 + rng() * 0.62)
    const a = Math.floor(x / cellSize),
      b = Math.floor(z / cellSize),
      key = a + ',' + b
    if (!stands.has(key))
      stands.set(key, { x: (a + 0.5) * cellSize, z: (b + 0.5) * cellSize, trees: [] })
    stands.get(key)!.trees.push({ x, y, z, h, width, id, angle: rng() * Math.PI * 2, tint })
    // Keep a solid core for wing strikes, while leaving space to walk
    // between boughs. Flexible riverside brush is not a solid tree.
    if (kind !== 'alder' && kind !== 'willow') {
      const core = kind === 'snag' ? 0.025 * h : Math.min(width * 0.44, h * 0.15)
      obstacles.push({ x, y, z, h, w: core, d: core })
    }
  }

  // Jittered plots prevent several mature trunks occupying the same place.
  // Follow the existing ground colour field, with a wetter river corridor
  // and separate scales for treeline, burns and individual groves.
  scatter(flyway.left, flyway.top, flyway.right, flyway.bottom, 6, (x, z) => {
    const d = bank(x, z)
    if (d < 15 || protectedGround(x, z)) return
    const y = surface(x, z)
    const treeline = 245 + noise(x / 205 + 3, z / 173) * 168
    if (y > treeline || y < 1) return
    const elevation = smooth(115, treeline, y)
    const slope = Math.max(Math.abs(surface(x + 6, z) - y), Math.abs(surface(x, z + 6) - y)) / 6
    const fertile = smooth(15, 35, d) * (1 - smooth(70, 166, d))
    const woods = canopy(x, z)
    const patch = noise(x / 38 - 5, z / 42)
    const density = Math.max(woods * (0.21 + 0.81 * patch), fertile * 0.93)
    if (
      rng() >
      density *
        (1 - elevation) *
        (1 - 0.42 * smooth(78, 197, y)) *
        (1 - smooth(0.5, 1.12, slope)) *
        (1 - smooth(1360, 1590, Math.abs(x)))
    )
      return
    const burn = noise(x / 176 - 19, z / 215 + 6) * 0.77 + patch * 0.23 > 0.808 && d > 85
    if (burn && rng() < 0.56) return
    const poor =
      elevation > 0.38 || density < 0.46 || (noise(x / 95 + 6, z / 125) < 0.32 && fertile < 0.25)
    const grove = noise(x / 69 + 84, z / 77) * 0.66 + patch * 0.19 + rng() * 0.15
    const deciduous = grove > 0.706 - fertile * 0.081 && elevation < 0.45
    const kind =
      burn || rng() < 0.019
        ? 'snag'
        : deciduous
          ? fertile > 0.45
            ? 'poplar'
            : patch > 0.6
              ? 'aspen'
              : 'birch'
          : poor || rng() < 0.21
            ? 'black'
            : 'white'
    const h =
      (kind === 'black' ? 6 + rng() * 10 : kind === 'white' ? 12 + rng() * 13 : 8 + rng() * 11) *
      (1 - elevation * 0.54) *
      (0.76 + 0.26 * patch + fertile * 0.13) *
      (rng() < 0.13 ? 0.54 : 1)
    plant(kind, x, y, z, h)
  })
  return [...stands.values()]
}

// Complementary screen-door coverage avoids transparent sorting and depth
// artifacts where full branches give way to the projected canopy.
const fade = `smoothstep(32., ${nearEnd}., distance(cameraPosition, instanceMatrix[3].xyz))`
const dither = 'fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))'
function crownsMaterial(crowns: T.Texture, time: T.IUniform<number>) {
  const mat = new T.MeshBasicMaterial({ map: crowns, alphaToCoverage: true, side: T.DoubleSide })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wind = time
    shader.uniforms.sun = { value: sunlight }
    const vars = 'varying vec2 overheadUV; varying float blendTop, fade, visibility;\n'
    shader.vertexShader =
      vars +
      'uniform float wind; uniform vec3 sun;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      vec3 root=instanceMatrix[3].xyz;
      vec3 eye=cameraPosition-root;
      float dist=length(eye);
      vec3 right=normalize(vec3(eye.z,0.,-eye.x)+vec3(.0001,0.,0.));
      float id=instanceColor.r;
      float w=instanceMatrix[0].x, h=instanceMatrix[1].y;
      float slope=clamp(eye.y/max(dist,1.),0.,1.);
      blendTop=smoothstep(.75,.98,slope);
      float reach=min(${crownRange}.,${farBase}.+h*${metresPerHeight}.);
      fade=${fade};
      visibility=1.-smoothstep(reach-530.,reach,dist);
      vec3 up=mix(vec3(0.,1.,0.),cross(normalize(eye),right)*w/h,blendTop);
      vec3 offset=right*position.x*w+up*(uv.y-.5)*h+vec3(0.,h*mix(.49,.74,blendTop),0.);
      offset.x+=.008*h*uv.y*uv.y*sin(wind*1.9+dot(root.xz,vec2(.15,.21)));
      vec3 transformed=offset/vec3(w,h,w);
      if(fade*visibility==0.) transformed=vec3(0.);
      vMapUv=(vec2(mod(id,8.),floor(id/8.))*vec2(256.,512.)+vec2(32.,64.)+vec2(uv.x,1.-uv.y)*vec2(192.,384.))/vec2(2048.,1152.);
      overheadUV=(vec2(128.*id+16.,1040.)+uv*96.)/vec2(2048.,1152.);
      vMapUv.y=1.-vMapUv.y;
      overheadUV.y=1.-overheadUV.y;
      // Across-crown shading follows the sun as the pilot turns.
      float light=dot(right,sun)*position.x*1.8+dot(normalize(eye),sun)*.36;
      vec3 tint=vec3(instanceColor.g,instanceColor.b,instanceColor.b*.88);
      vColor.rgb=tint*(.31+.72*uv.y)*(.79+max(-.44,light)*.8);
    `,
      )
    shader.fragmentShader =
      vars +
      crownSampling +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec4 sampleColor=crown(map,vMapUv,6.);
      if(blendTop>0.) sampleColor=mix(sampleColor,crown(map,overheadUV,5.),blendTop);
      if(1.5*fade<=${dither}) discard;
      diffuseColor*=foliage(sampleColor,visibility);
    `,
      )
  }
  return mat
}

function branchMaterial(
  detail: ReturnType<typeof treeModels>['detail'],
  time: T.IUniform<number>,
  shade?: T.Texture,
) {
  const ground = !!shade
  const mat = new T.MeshLambertMaterial({
    // Tangent frames derived after alpha discard produce bright HDR
    // outliers on NVIDIA OpenGL. The low cards already have tuft normals.
    map: detail.map,
    normalMap: ground ? null : detail.normalMap,
    normalScale: new T.Vector2(0.68, 0.68),
    alphaToCoverage: true,
    alphaTest: ground ? 0 : 0.21,
    vertexColors: true,
    side: T.DoubleSide,
  })
  mat.customProgramCacheKey = () => (ground ? 'undergrowth' : 'branches')
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wind = time
    if (shade) shader.uniforms.treeShade = { value: shade }
    const vars = 'varying float fade, leaf;\n'
    shader.vertexShader =
      vars +
      'uniform sampler2D treeShade; attribute float flex; uniform float wind;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec3 root = instanceMatrix[3].xyz;
      vec3 offset = mat3(instanceMatrix)*position;
      float phase = dot(root.xz,vec2(.15,.21));
      float gust = sin(wind*1.9+phase) + .32*sin(.81*wind+phase*.34);
      leaf = step(0.,flex);
      ${
        ground
          ? `
      float dist = distance(cameraPosition,root);
      // Small tufts and cushions in the inner plots never exceed 37 cm.
      bool fine = instanceMatrix[1].y < .38;
      fade = fine ? smoothstep(9.,${coverReach.inner}.,dist) : smoothstep(21.,${coverReach.outer}.,dist);
      float shade = textureLod(treeShade,root.xz/${shadeSpan}.,0.).r;
      float variation = fract(phase*81.74);
      vColor.rgb *= mix(vec3(.72,.86,.91),vec3(1.39,1.12,.83),variation)
        * (.37+.63*shade)*(.18+.78*max(0.,position.y));
      transformed.x += position.y*position.y*(.061*gust+.028*sin(4.1*wind+phase*7.+offset.z*5.));
      if (fade >= 1.) transformed = vec3(0.);
      `
          : `
      fade=${fade};
      // Stiff lower bole, coherent gusts through a whole stand and faster
      // movement toward branch ends. Local motion is continuous at joins.
      float reach = length(position.xz);
      transformed.x += .026*position.y*position.y*gust;
      transformed.y += .004*reach*sin(3.4*wind+phase+offset.y*2.);
      if(flex<0.) vColor.rgb = color.rgb;
      if(flex>0.5) {
        float flutter = sin(13.*wind + phase + dot(offset,vec3(5.,9.,7.)));
        transformed.z += flutter*.009;
        transformed.y += abs(flutter)*.003;
      }
      `
      }
    `,
      )
    shader.fragmentShader =
      vars +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          ground
            ? `
          // Let trilinear mip coverage drive MSAA. Thin details fade
          // without a sharpening bias or amplifying low-alpha colour.
          vec4 sprig = texture2D(map,vMapUv);
          diffuseColor.a *= smoothstep(.06,.78,sprig.a)*(1.-fade);
          if(diffuseColor.a < .06) discard;
          diffuseColor.rgb *= sprig.rgb;
        `
            : `
          vec4 sprig = texture2D(map,vMapUv,-.38);
          diffuseColor *= sprig;
          diffuseColor.rgb /= max(.45,sprig.a);
        `,
        )
        .replace(
          '#include <alphatest_fragment>',
          ground ? '' : `#include <alphatest_fragment>
          if(1.5*fade-.5>${dither}) discard;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          #include <normal_fragment_maps>
          // Cards share an outward canopy normal on both faces.
          normal *= faceDirection;
        `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
          #include <emissivemap_fragment>
          #if NUM_DIR_LIGHTS > 0
            vec3 sunward = directionalLights[0].direction;
            float backlit = max(0., dot(-normalize(vViewPosition),sunward));
            float through = max(0.,-dot(normal,sunward)) + .42*backlit*backlit;
            totalEmissiveRadiance += leaf * diffuseColor.rgb * directionalLights[0].color
              * through * vec3(.13,.14,.085);
          #endif
        `,
        )
  }
  return mat
}

export function forest(scene: T.Scene, obstacles: Obstacle[], surface: Surface) {
  const time = { value: 0 }
  const stands = populate(surface, obstacles)
  const { models, branches, crowns, detail } = treeModels()
  const cards = new T.PlaneGeometry()
  const far = crownsMaterial(crowns, time)
  const close = branchMaterial(detail, time)
  function batch(g: T.BufferGeometry, mat: T.Material, size: number) {
    const mesh = new T.InstancedMesh(g, mat, size)
    mesh.castShadow = mat === close
    mesh.renderOrder = 2
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    if (mat === far || mat === close) mesh.layers.enable(reflectLayer)
    scene.add(mesh)
    // On live reload main disposes geometries and materials, but instance
    // buffers are owned by the InstancedMesh itself.
    const release = () => {
      mesh.dispose()
      g.removeEventListener('dispose', release)
    }
    g.addEventListener('dispose', release)
    return mesh
  }
  cards.addEventListener('dispose', () => shadows.texture.dispose())
  const matrix = new T.Matrix4(),
    color = new T.Color()
  // Sort once. The prefix of taller stems keeps distant ridgelines
  // populated without submitting every sapling in the valley.
  const distant = stands.map((stand) => {
    stand.trees.sort((a, b) => b.h - a.h)
    const mesh = batch(cards, far, stand.trees.length)
    stand.trees.forEach(({ x, y, z, h, width, id, tint }, i) => {
      mesh.setMatrixAt(i, matrix.makeScale(width, h, width).setPosition(x, y, z))
      mesh.setColorAt(i, color.setRGB(id, tint.r, tint.g))
    })
    mesh.computeBoundingSphere()
    return { stand, mesh }
  })
  // Allow for displaced plots around the edge of the near ring.
  const near = models.map((g) => batch(g, close, 512))
  const surrounding = streamStands(scene, obstacles, cards, far, near)
  const nearby = treeIndex(stands)
  const shadows = shadeField(nearby, surrounding.stems)
  const ground = branchMaterial(detail, time, shadows.texture)
  const { cover: plants, log: wood } = groundModels()
  const cover = plants.map((g) => batch(g, ground, capacity))
  const logs = batch(wood, ground, 121)
  const alder = batch(models[species.alder.start], ground, 121 * 6)
  const willow = batch(models[species.willow.start], ground, 121 * 6)
  const scatter = groundPlots(surface, cover, logs, alder, willow)
  const floor = [...cover, logs, alder, willow]
  const dynamic = [...near, ...floor]
  const last = new T.Vector3(Infinity, 0, 0)
  const obj = new T.Object3D()
  return {
    shadows: shadows.texture,
    crowns: { atlas: crowns, branches },
    update(seconds: number, camera: T.Vector3) {
      time.value = seconds
      surrounding.update(camera)
      shadows.update(camera)
      // All candidate rings extend at least one metre past their shader
      // fades. Reuse instance buffers between steps, including in a turn.
      if (last.distanceToSquared(camera) < 1) return
      last.copy(camera)
      for (const mesh of dynamic) mesh.count = 0
      for (const { stand, mesh } of distant) {
        const distance = Math.hypot(camera.x - stand.x, camera.z - stand.z)
        const minHeight = (distance - cellSize * Math.SQRT1_2 - farBase) / metresPerHeight
        let lo = 0,
          hi = stand.trees.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (stand.trees[mid].h >= minHeight) lo = mid + 1
          else hi = mid
        }
        mesh.count = lo
        mesh.visible = lo > 0
      }
      nearby(camera.x, camera.z, nearRadius, ({ x, y, z, h, width, id, angle, tint }) => {
        if ((x - camera.x) ** 2 + (y - camera.y) ** 2 + (z - camera.z) ** 2 > nearRadius ** 2)
          return
        const mesh = near[id]
        obj.position.set(x, y, z)
        obj.rotation.set(0, angle, 0)
        obj.scale.set(width, h, width)
        obj.updateMatrix()
        mesh.setColorAt(mesh.count, tint)
        mesh.setMatrixAt(mesh.count++, obj.matrix)
      })
      surrounding.close(camera)
      scatter(camera)
      for (const mesh of dynamic) {
        mesh.visible = mesh.count > 0
        if (!mesh.visible) continue
        for (const attribute of [mesh.instanceMatrix, mesh.instanceColor]) {
          if (!attribute) continue
          attribute.clearUpdateRanges()
          attribute.addUpdateRange(0, mesh.count * attribute.itemSize)
          attribute.needsUpdate = true
        }
        mesh.computeBoundingSphere()
      }
    },
  }
}
