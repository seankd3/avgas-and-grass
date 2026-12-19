import * as T from 'three'
import { altitude, apron, bank, barren, ecology, noise, random, smooth, stripDistance, strips } from '../../land'
import { nearSupply } from '../../places/settlements'
import { plotCache } from '../../render/plots'
import { temporalSurface } from '../../render/post/surface'
import type { Atmosphere } from '../../weather/atmosphere'
import type { Season } from '../../wilderness/seasons'
import { freshwaterKind } from '../../worldsim'
import { nearPier } from '../alpine/footprint'
import { shadeSpan } from '../shade'
import { exposedLitter } from './groundGroups'

// The short, continuous layer underneath the taller sedges. One instance
// fans out from one root. Vary the bends and the direction of each leaf
// within the fan, then rotate and scale the whole fan at its root.
const radius = 3, pitch = 4, perCell = 96, stride = 6
const reach = 11.8, step = pitch / 2
// A root can only reach the camera if it falls within one half diagonal
// of the cell centre, plus the full shader fade. Preserve that margin on turns.
const visible2 = (reach + step * Math.SQRT1_2) ** 2
const capacity = (2 * radius + 1) ** 2 * 4 * perCell

function blades() {
  const positions: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = []
  const rng = random(82409)
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4 + rng() * .61, x = Math.sin(a), z = Math.cos(a)
    const lean = .34 + 1.12 * rng(), h = 1.24 - lean * .45 + .18 * rng()
    const width = .021 + .025 * rng(), tint = .58 + .52 * rng()
    const k = positions.length / 3
    function vertex(offset: number, height: number, side: number, value: number) {
      positions.push(x * offset - z * side, height, z * offset + x * side)
      normals.push(-x * .56, .83, -z * .56)
      colors.push(value * tint, value * tint, value * tint)
    }
    const foot = .07 + .5 * rng()
    for (const s of [-1, 1]) vertex(foot, -.21, s * width, .085)
    for (const s of [-1, 1]) vertex(foot + lean * .23, h * .6, s * width * .72, .69)
    vertex(foot + lean, h, 0, 1.54)
    indices.push(k,k+1,k+2, k+2,k+1,k+3, k+2,k+3,k+4)
  }
  const g = new T.InstancedBufferGeometry()
  for (const [key, data] of Object.entries({ position: positions, color: colors, normal: normals }))
    g.setAttribute(key, new T.Float32BufferAttribute(data, 3))
  g.setIndex(indices)
  return g
}

// Match the two triangles in each 2 m terrain cell. Sample only the four
// corners, even in a dense stand. No altitude queries per blade.
function plot(i: number, j: number) {
  const data: number[] = []
  const rng = random(Math.imul(i, 49669) ^ Math.imul(j, 1973) ^ 919)
  for (let x = i * pitch; x < (i + 1) * pitch; x += 2)
    for (let z = j * pitch; z < (j + 1) * pitch; z += 2) {
      const cx = x + 1, cz = z + 1
      if (apron(cx, cz) < 3 || bank(cx, cz) < 6 || barren(cx, cz) || freshwaterKind(cx, cz) ||
          nearSupply(cx, cz, 2) || nearPier(cx, cz, 2) ||
          strips.some(s => stripDistance(s, cx, cz) < (s.surface === 'sand' ? 55 : 2))) continue
      const a = altitude(x, z), b = altitude(x + 2, z), c = altitude(x, z + 2), d = altitude(x + 2, z + 2)
      if (Math.min(a,b,c,d) < 1.3 || Math.max(a,b,c,d) > 480 || Math.max(a,b,c,d) - Math.min(a,b,c,d) > 1.1) continue
      const site = ecology(cx, cz)
      const growth = (1 - (site?.scree ?? 0)) * (1 - .54 * (site?.canopy ?? 0))
      for (let k = 0; k < perCell; k++) {
        const u = rng(), v = rng(), px = x + 2*u, pz = z + 2*v
        const patch = noise(px / 4, pz / 4), heath = noise(px / 8 - 13, pz / 6)
        const light = noise(px / 1.7, pz / 1.7 + 16)
        const density = growth * (.26 + .74 * smooth(.12, .64, .68 * light + .32 * patch))
        if (rng() > density * (exposedLitter(patch, heath) ? .24 : 1)) continue
        const y = a + (b-a)*u + (c-a)*v + (a+d-b-c)*Math.min(u,v)
        const h = (.095 + .185 * rng()) * (.68 + .71 * density)
        data.push(px, y - .008, pz, h, rng() * Math.PI * 2, .68 * heath + .32 * rng())
      }
    }
  return new Float32Array(data)
}

export function sward(scene: T.Scene, shade: T.Texture, air: Atmosphere) {
  const geometry = blades()
  const instances = new T.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride)
  instances.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('root', new T.InterleavedBufferAttribute(instances, 4, 0))
  geometry.setAttribute('turnTint', new T.InterleavedBufferAttribute(instances, 2, 4))
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
  const time = { value: 0 }
  temporalSurface(material, { reactive: .18 })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { treeShade: { value: shade }, breeze: { value: air.wind }, seconds: time })
    shader.vertexShader = /* glsl */ `
      attribute vec4 root;
      attribute vec2 turnTint;
      uniform vec3 breeze;
      uniform float seconds;
      uniform sampler2D treeShade;
    ` + shader.vertexShader.replace('#include <beginnormal_vertex>', `
      float a=turnTint.x;
      mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
      vec3 objectNormal=normal;
      objectNormal.xz=turn*objectNormal.xz;
    `).replace('#include <begin_vertex>', `
      float reach=1.-smoothstep(6.,${reach},distance(root.xyz,cameraPosition));
      vec3 transformed=position;
      transformed.xz=turn*position.xz;
      float gust=.65+.32*sin(dot(root.xz,vec2(.79,-.63))-seconds*2.7);
      transformed.xz+=position.y*position.y*gust*(vec2(.05,.03)+clamp(breeze.xz*.04,-.5,.5));
      transformed=root.xyz+root.w*reach*transformed;
      float light=textureLod(treeShade,root.xz/${shadeSpan}.,0.).r;
      vec3 leaf=mix(vec3(.10,.127,.038),vec3(.43,.277,.084),smoothstep(.24,.82,turnTint.y));
      vColor.rgb*=leaf*(.62+.38*light);
    `)
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', 'normal *= faceDirection;')
  }
  const mesh = new T.Mesh(geometry, material)
  mesh.receiveShadow = true
  mesh.frustumCulled = mesh.visible = mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
  mesh.renderOrder = 2
  scene.add(mesh)
  let plots = plotCache(radius, plot)
  let runways = strips.slice()
  let lastX = NaN, lastZ = NaN
  return (eye: T.Vector3, season: Season) => {
    mesh.visible = false
    if (season.frozenLakes || eye.y > 500 || eye.y - altitude(eye.x, eye.z) > 19) return
    material.color.setHex(season.foliageTint)
    time.value = air.time
    // A pilot can stake or move a grass strip without leaving this plot.
    if (runways.length !== strips.length || runways.some((s, k) => s !== strips[k])) {
      runways = strips.slice()
      plots = plotCache(radius, plot)
      lastX = NaN
    }
    const i = Math.floor(eye.x / step), j = Math.floor(eye.z / step)
    if (i !== lastX || j !== lastZ) {
      lastX = i
      lastZ = j
      let n = 0
      const cx = (i + .5) * step, cz = (j + .5) * step
      const buffer = instances.array
      plots(Math.floor(cx / pitch), Math.floor(cz / pitch), data => {
        for (let k = 0; k < data.length; k += stride) {
          const dx = data[k] - cx, dz = data[k + 2] - cz
          if (dx * dx + dz * dz > visible2) continue
          for (let c = 0; c < stride; c++) buffer[n++] = data[k + c]
        }
      })
      geometry.instanceCount = n / stride
      if (n) {
        instances.clearUpdateRanges()
        instances.addUpdateRange(0, n)
        instances.needsUpdate = true
      }
    }
    mesh.visible = geometry.instanceCount > 0
  }
}
