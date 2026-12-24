import { seat } from '../close/seat'
import * as T from 'three'
import { surveyAltitude as altitude, apron, bank, barren, ecology, noise, random, smooth, stripDistance, strips } from '../../land'
import { nearSupply } from '../../places/settlements'
import { plotCache } from '../../render/plots'
import { temporalSurface } from '../../render/post/surface'
import type { Atmosphere } from '../../weather/atmosphere'
import type { Season } from '../../wilderness/seasons'
import { freshwaterKind } from '../../worldsim'
import { nearPier } from '../alpine/footprint'
import { shadeSpan } from '../shade'
import { exposedLitter } from './groundGroups'
import { transmission } from './transmission'

// The short, continuous layer underneath the taller sedges. Each instance
// scatters a handful of shoots across the local terrain triangle.
const pitch = 4, step = pitch / 2, stride = 8
// Keep the sparse layer underfoot too. Its plants never have to appear,
// move or change shape as the detailed shoots thin out on a walk.
const close = { reach: 9.3, columns: 12, rows: 8, coarse: false, broad: 1, budget: Infinity }
const meadow = { reach: 21.5, columns: 6, rows: 4, coarse: true, broad: 2.18, budget: Infinity }
// Loose, wider tufts carry the meadow to the trees, so it never ends in a
// ring around the pilot. Fill it over a few frames after a descent.
const beyond = { reach: 46, columns: 3, rows: 3, coarse: true, broad: 4.1, budget: 20 }

function blades({ coarse, reach, broad }: typeof close) {
  const positions: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = []
  const sections: number[] = []
  const rng = random(82409)
  // Spend the extra joint on the recurved leaf. All twelve shoots fit
  // the original vertex budget, including a continuous taper into the ear.
  const arcs = [
    { segments: 3, sweep: .82, length: 1.5 },
    { segments: 3, sweep: 1.05, length: 1.32 },
    { segments: 4, sweep: 1.56, length: 1.34 },
    { segments: 2, sweep: .65, length: 1.02 },
  ]
  for (let i = 0; i < (coarse ? 6 : 12); i++) {
    const a = i * 2.4 + rng() * .64, x = Math.sin(a), z = Math.cos(a)
    const spread = .28 + .74 * rng(), angle = a + 2.7 * (rng() - .5)
    const fx = Math.sin(angle) * spread, fz = Math.cos(angle) * spread
    const width = (.017 + .016 * rng()) * broad
    const tint = .84 + .36 * rng(), rust = rng() ** 3
    const lean = rng(), twist = (rng() - .5) * .39, size = rng()
    let k = positions.length / 3
    function vertex(t: number, offset: number, h: number, pitch: number, edge: number, value: number) {
      const side = offset * offset * twist + width * edge
      positions.push(fx + x * offset - z * side, h, fz + z * offset + x * side)
      normals.push(-x * Math.cos(pitch), Math.sin(pitch), -z * Math.cos(pitch))
      sections.push(-z, x, width * edge, t)
      const light = value * tint
      const dry = i === 5 ? t : 0
      colors.push(light * (.93 + .48 * rust + .6 * dry), light, light * (.81 + .36 * rust + .38 * dry))
    }
    function pair(t: number, offset: number, h: number, pitch: number, w: number, value: number) {
      vertex(t, offset, h, pitch, -w, value)
      vertex(t, offset, h, pitch, w, value)
      if (t > 0) {
        indices.push(k,k+1,k+2, k+2,k+1,k+3)
        k += 2
      }
    }
    if (coarse) {
      // Two bent leaves break the silhouette above four low blades.
      // Keep the tip narrow and the lower fan broad at grazing angles.
      const h = (i < 2 ? 1.07 : .54) + .42 * size, offset = .28 + .55 * lean
      pair(0, 0, -.09, .19, .9, .49)
      if (i < 2) pair(.57, .29 * offset, h * .65, .48, .68, 1.12)
      vertex(1, offset, h, .92, 0, 1.46)
    } else if (i < arcs.length) {
      // Sample the arc at equal lengths. This keeps the change of angle
      // small through the shoulder even where the last tip curls down.
      const { segments: n, sweep, length } = arcs[i]
      const start = .12 + .22 * lean, radius = (length + .2 * size) / sweep
      for (let j = 0; j <= n; j++) {
        const t = j / n, pitch = start + sweep * t
        const offset = radius * (Math.cos(start) - Math.cos(pitch))
        const h = radius * (Math.sin(pitch) - Math.sin(start)) - .09
        const light = .52 + .93 * t
        if (j < n) pair(t, offset, h, pitch, .94 + .6 * t - 1.45 * t * t, light)
        else vertex(t, offset, h, pitch, 0, light)
      }
    } else if (i === 5) {
      const h = .74 + .58 * size, tip = .14 + .22 * lean
      pair(0, 0, -.09, .14, .68, .59)
      pair(.79, tip, h, .29, .34, 1.54)
      vertex(.87, tip * 1.13, h + .1, .36, -.61, 1.86)
      vertex(1, tip * 1.45, h + .28, .47, 0, 2.05)
      indices.push(k,k+1,k+2, k+2,k+1,k+3)
      continue
    } else {
      const offset = .27 + .42 * lean, h = (i === 4 ? .57 : .36) + .56 * size
      const pitch = Math.atan2(offset, h + .09)
      pair(0, 0, -.09, pitch, 1, .54)
      vertex(1, offset, h, pitch, 0, 1.24)
    }
    indices.push(k,k+1,k+2)
  }
  const g = new T.InstancedBufferGeometry()
  for (const [key, data] of Object.entries({ position: positions, color: colors, normal: normals }))
    g.setAttribute(key, new T.Float32BufferAttribute(data, 3))
  g.setAttribute('section', new T.Float32BufferAttribute(sections, 4))
  g.setAttribute('horizon', new T.Float32BufferAttribute(new Float32Array(positions.length / 3).fill(reach), 1))
  g.setIndex(indices)
  return g
}

// Match the two triangles in each 2 m terrain cell. Sample only the four
// corners, even in a dense stand. No altitude queries per blade.
function plot(i: number, j: number, { coarse, columns, rows, broad }: typeof close) {
  const data: number[] = []
  const rng = random(Math.imul(i, 49669) ^ Math.imul(j, 1973) ^ (broad > 3 ? 27103 : coarse ? 5839 : 919))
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
      for (let k = 0; k < columns * rows; k++) {
        // Jitter a candidate in each slot, then thin the whole stand
        // with the same dappled light and litter gaps as the taller cover.
        const u = (k % columns + rng()) / columns, v = (Math.floor(k / columns) + rng()) / rows
        const px = x + 2*u, pz = z + 2*v
        const patch = noise(px / 4, pz / 4), heath = noise(px / 8 - 13, pz / 6)
        const light = noise(px / 1.7, pz / 1.7 + 16)
        const density = growth * (.48 + .45 * smooth(.12, .64, .68 * light + .32 * patch))
        if (rng() > density * (exposedLitter(patch, heath) ? .6 : 1)) continue
        const dx = u > v ? b - a : d - c, dz = d - a - dx
        const y = a + dx * u + dz * v
        // Low cover still has long, fine leaves in the gaps between
        // tussocks. Avoid reducing their height and count in equal measure.
        // Broad drifts of taller seed grass rise through low litter.
        const h = coarse
          ? (.23 + .15 * rng()) * (.72 + .54 * light + .24 * patch)
          : (.19 + .17 * rng()) * (.86 + .32 * density)
        data.push(px, y - .008, pz, h, rng() * Math.PI * 2, .68 * heath + .32 * rng(), dx * .5, dz * .5)
      }
    }
  return new Float32Array(data)
}

export function sward(scene: T.Scene, shade: T.Texture, air: Atmosphere) {
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
  const time = { value: 0 }
  temporalSurface(material, { reactive: .18 })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { treeShade: { value: shade }, breeze: { value: air.wind }, seconds: time })
    shader.vertexShader = /* glsl */ `
      attribute vec4 root, section;
      attribute float horizon;
      varying float ridge;
      attribute vec2 turnTint, grade;
      uniform vec3 breeze;
      uniform float seconds;
      uniform sampler2D treeShade;
    ` + shader.vertexShader.replace('#include <beginnormal_vertex>', `
      float a=turnTint.x;
      mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
      vec3 plane=normal;
      plane.xz=turn*plane.xz;
      vec2 lateral=turn*section.xy;
      vec3 across=vec3(lateral.x,0.,lateral.y);
      vec3 tangent=cross(plane,across);
      // Project the cross section perpendicular to the stalk. Its narrow
      // fold still has thickness when seen edge-on. Leave the spine fixed.
      vec3 edge=cross(cameraPosition-root.xyz,tangent);
      edge*=inversesqrt(.0001+dot(edge,edge));
      float facing=dot(edge,across);
      vec3 objectNormal=plane+vec3(0.,1.12,0.)+edge*section.z*8.;
    `).replace('#include <begin_vertex>', `
      // Fade across the leaf, keeping the crown and its roots fixed.
      // Offset the end of each clump's fade to avoid a moving ring.
      float end=horizon*(.87+.13*turnTint.y);
      float range=distance(root.xyz,cameraPosition);
      float cover=1.-smoothstep(.73*end,end,range);
      // The broad outer tufts would read as leeks beside the fine shoots.
      if(horizon>40.) cover*=smoothstep(9.,17.,range);
      if(cover<=0.) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      vec3 transformed=position;
      transformed.xz=turn*position.xz-lateral*section.z;
      transformed+=edge*(cover*section.z*sqrt(.13+.87*facing*facing));
      // Vary the lift and twist of neighbouring tips independently. Wind
      // follows distance along the blade, including its drooping tip.
      float variation=dot(turn[0],section.xy);
      float bend=section.w*section.w;
      transformed.y*=1.+.2*variation;
      transformed.xz+=lateral*(.16*bend*variation);
      transformed.y+=dot(grade,transformed.xz);
      float gust=.65+.32*sin(dot(root.xz,vec2(.79,-.63))-seconds*2.7);
      transformed.xz+=bend*(.24+.66*position.y)*gust*(vec2(.05,.03)+clamp(breeze.xz*.04,-.5,.5));
      ridge=sign(section.z);
      transformed=root.xyz+root.w*transformed;
      float light=textureLod(treeShade,root.xz/${shadeSpan}.,0.).g;
      vec3 leaf=mix(vec3(.118,.16,.05),vec3(.315,.244,.088),smoothstep(.24,.82,turnTint.y));
      // Roots lie inside the live shadow map. Retain broad canopy
      // occlusion of skylight without suppressing the solar beam twice.
      vColor.rgb*=leaf*(.72+.28*light);
    `)
    // Use the attenuated beam inside the Lambert light loop so clouds
    // and cast shadows dim both reflected and transmitted sunlight.
    const lambert = T.ShaderChunk.lights_lambert_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `float through = leafTransmission(dot(geometryNormal,directLight.direction),
                                        -dot(geometryViewDir,directLight.direction));
       vec3 irradiance = (dotNL + through * vec3(.77,.88,.42)) * directLight.color;`,
    )
    shader.fragmentShader = 'varying float ridge;\n' + transmission + shader.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>', lambert)
      .replace('#include <normal_fragment_maps>', `
        normal *= faceDirection;
        diffuseColor.rgb *= 1.12-.22*smoothstep(.02,.72,abs(ridge));
      `)
  }
  seat(material, 'root.xyz')
  function layer(spec: typeof close) {
    const geometry = blades(spec)
    const radius = Math.ceil(spec.reach / pitch)
    const capacity = (2 * radius + 1) ** 2 * 4 * spec.columns * spec.rows
    const instances = new T.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride)
    instances.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('root', new T.InterleavedBufferAttribute(instances, 4, 0))
    geometry.setAttribute('turnTint', new T.InterleavedBufferAttribute(instances, 2, 4))
    geometry.setAttribute('grade', new T.InterleavedBufferAttribute(instances, 2, 6))
    const mesh = new T.Mesh(geometry, material)
    mesh.receiveShadow = true
    mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
    mesh.renderOrder = 2
    const build = (x: number, z: number) => plot(x, z, spec)
    let plots = plotCache(radius, build, spec.budget)
    // Include one half diagonal for movement between buffer refreshes.
    const visible2 = (spec.reach + step * Math.SQRT1_2) ** 2
    function populate(cx: number, cz: number, reset: boolean) {
      if (reset) plots = plotCache(radius, build, spec.budget)
      let n = 0
      const buffer = instances.array
      const complete = plots(Math.floor(cx / pitch), Math.floor(cz / pitch), data => {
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
      return complete
    }
    return { mesh, populate }
  }
  const fine = layer(close), field = layer(meadow), rest = layer(beyond)
  fine.mesh.add(field.mesh, rest.mesh)
  fine.mesh.visible = false
  scene.add(fine.mesh)
  let runways = strips.slice()
  let lastX = NaN, lastZ = NaN, settled = true
  return (eye: T.Vector3, season: Season) => {
    fine.mesh.visible = false
    if (season.frozenLakes || eye.y > 505 || eye.y - altitude(eye.x, eye.z) > 29) return
    material.color.setHex(season.foliageTint)
    time.value = air.time
    // A pilot can stake or move a grass strip without leaving this plot.
    const reset = runways.length !== strips.length || runways.some((s, k) => s !== strips[k])
    if (reset) runways = strips.slice()
    const i = Math.floor(eye.x / step), j = Math.floor(eye.z / step)
    if (reset || i !== lastX || j !== lastZ) {
      lastX = i
      lastZ = j
      const cx = (i + .5) * step, cz = (j + .5) * step
      fine.populate(cx, cz, reset)
      field.populate(cx, cz, reset)
      settled = rest.populate(cx, cz, reset)
    } else if (!settled) settled = rest.populate((i + .5) * step, (j + .5) * step, false)
    rest.mesh.visible = rest.mesh.geometry.instanceCount > 0
    field.mesh.visible = field.mesh.geometry.instanceCount > 0
    fine.mesh.visible = fine.mesh.geometry.instanceCount > 0 || field.mesh.visible || rest.mesh.visible
  }
}
