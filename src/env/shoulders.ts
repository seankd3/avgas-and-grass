import * as T from 'three'
import { altitude, apron, localPoint, noise, outposts, random, smooth, strips } from '../land'
import type { Season } from '../wilderness/seasons'
import { felling } from './felling'
import { turf } from './turf'
import { buryShader, tipSnow, trodLib, trodUniforms } from './snowCover'

/** Metres that a full channel of a tip's offset from its foot holds. */
const tall = .8
/** Metres over which the blades thin out, a tuft at a time. Beyond, the turf of the ground shader has them all. */
const near = 28, far = 120

function uprightGrass(shader: T.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, trodUniforms)
  shader.vertexShader = trodLib + 'attribute vec4 tip;\n' + shader.vertexShader.replace(
    '#include <beginnormal_vertex>',
    'vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );',
  ).replace('#include <project_vertex>', `
    float range = distance(cameraPosition,position), left = 1.-smoothstep(${near}.,${far}.,range);
    // Finer than a pixel, a blade has no light and dark ends of its own, only the tone of the stand.
    vColor.rgb = mix(vColor.rgb,vec3(.24,.21,.07)*(.85+.3*tip.w),smoothstep(15.,60.,range));
    if(tip.y>0.) {
      vec3 rise = ${tall}*tip.xyz, foot = position-rise;
      float stands = clamp(6.*(1.17*left-tip.w),0.,1.);
      transformed = foot+(transformed-foot)*stands;
      float pressed = trodFlat(trodAt(foot.xz));
      if(pressed>0.) {
        vec2 way = trodWay(foot.xz,normalize(rise.xz+vec2(.0001,0.)));
        transformed = mix(transformed,foot+vec3(way.x,0.,way.y)*length(rise)+vec3(0.,.05,0.),pressed);
      }
      ${tipSnow('1.', 'position.xz')}
    }
    #include <project_vertex>`)
  buryShader(shader, 'position')
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    `#include <normal_fragment_maps>
    // Both faces of every grass blade share the upward ground normal.
    normal *= faceDirection;`,
  )
}

// Fill a single buffer per strip in small increments on approach. Leave
// bare rock, coastal sand and the glacier free of grasses.
export function shoulders(scene: T.Scene) {
  const material = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
  })
  material.customProgramCacheKey = () => 'shoulder-grass'
  material.userData.baseCompile = uprightGrass
  material.onBeforeCompile = uprightGrass
  const tint = new T.Color(), straw = new T.Color(0xc7a866)
  let buried = false
  const meshes: T.Mesh[] = []
  const plots = [...strips, ...outposts]
    .filter((s) => !s.staked && (s.surface === 'grass' || s.surface === 'gravel'))
    .map((strip) => {
      // Group the existing 39,000 blade budget into tufts. Keep three
      // unindexed vertices per blade for the propeller wash in fx/brush.
      const bladesPerTuft = 6,
        count = 39000 / bladesPerTuft,
        floats = count * bladesPerTuft * 9,
        rng = random(strip.z + 713)
      const blades = new T.BufferGeometry()
      blades.setDrawRange(0, 0)
      const center = new T.Vector3(strip.x, strip.y, strip.z)
      blades.boundingSphere = new T.Sphere(center, strip.length / 2 + 75)
      const mesh = new T.Mesh(blades, material)
      mesh.renderOrder = 2
      mesh.receiveShadow = true
      mesh.userData.shoulderGrass = true
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      mesh.visible = false
      scene.add(mesh)
      meshes.push(mesh)
      let positions: T.BufferAttribute | undefined,
        hues: T.BufferAttribute | undefined,
        tips: T.BufferAttribute | undefined
      let i = 0,
        k = 0
      return (p: T.Vector3) => {
        mesh.visible = !buried && center.distanceToSquared(p) < (strip.length / 2 + 30 + far) ** 2
        if (!mesh.visible || i === count) return
        if (!positions || !hues || !tips) {
          positions = new T.BufferAttribute(new Float32Array(floats), 3)
          hues = new T.BufferAttribute(new Float32Array(floats), 3)
          tips = new T.BufferAttribute(new Int8Array(floats / 3 * 4), 4, true)
          blades.setAttribute('tip', tips)
          // The shader has a normal of its own, but without any here three would light the facets instead.
          blades.setAttribute('normal', tips)
          blades.setAttribute('position', positions)
          blades.setAttribute('color', hues)
        }
        const start = k,
          end = Math.min(count, i + 180)
        for (; i < end; i++) {
          // The packed gravel extends beyond the painted strip. Keep
          // its core clear, then grade from short stubble to long sedge.
          const setback = strip.surface === 'gravel' ? 1.85 : .7
          const verge = setback + rng() ** 1.42 * (27 - setback)
          const across = (strip.width / 2 + verge) * (rng() < .5 ? -1 : 1)
          const { x, z } = localPoint(strip, across, (rng() - .5) * (strip.length + 48))
          const y = altitude(x, z) - .035
          if (apron(x, z) < 2 || y < 1) continue
          const stand = noise(x / 6.1, z / 8.3)
          const height = (.17 + .32 * rng() ** 2) * (.7 + .57 * stand)
            * (.5 + .5 * smooth(setback, 6, verge))
          tint.setHex(0x93903f).lerp(straw, smooth(.14, .93, .69 * stand + .31 * rng()))
            .multiplyScalar(.75 + .48 * rng())
          const turn = rng() * Math.PI * 2, rank = i * .61803 % 1
          for (let j = 0; j < bladesPerTuft; j++) {
            const angle = turn + j * 2.4
            const c = Math.cos(angle), s = Math.sin(angle)
            const radius = .025 + .047 * rng()
            const rx = x + radius * c, rz = z + radius * s
            const breadth = .006 + .007 * rng()
            const length = height * (.61 + .45 * rng())
            const lean = length * (.23 + .55 * rng())
            positions.setXYZ(k, rx - s * breadth, y, rz + c * breadth)
            positions.setXYZ(k + 1, rx + s * breadth, y, rz - c * breadth)
            positions.setXYZ(k + 2, rx + c * lean + .12 * length, y + length, rz + s * lean)
            tips.setXYZW(k, 0, 0, 0, rank)
            tips.setXYZW(k + 1, 0, 0, 0, rank)
            tips.setXYZW(k + 2, (c * lean + .12 * length) / tall, length / tall, s * lean / tall, rank)
            hues.setXYZ(k++, tint.r * .33, tint.g * .36, tint.b * .31)
            hues.setXYZ(k++, tint.r * .54, tint.g * .6, tint.b * .57)
            hues.setXYZ(k++, tint.r * 1.24, tint.g * 1.19, tint.b * 1.13)
          }
        }
        blades.setDrawRange(0, k)
        for (const a of [positions, hues, tips]) {
          a.addUpdateRange(start * a.itemSize, (k - start) * a.itemSize)
          a.needsUpdate = true
        }
      }
    })
  const sod = turf(scene), mown = [...strips, ...outposts].filter(s => !s.staked && s.surface === 'grass'), felled = felling(scene)
  const update = (p: T.Vector3) => {
    for (const plot of plots) plot(p)
    if (buried) sod.hide()
    else sod.update(p, mown)
    felled(p)
  }
  const season = (s: Season) => {
    buried = s.frozenLakes
    material.color.setHex(s.foliageTint)
    sod.material.color.setHex(s.foliageTint)
    for (const mesh of meshes) {
      if (buried) mesh.visible = false
      if (mesh.material instanceof T.MeshLambertMaterial) mesh.material.color.setHex(s.foliageTint)
    }
  }
  return Object.assign(update, { season })
}
