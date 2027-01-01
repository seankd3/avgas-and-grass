import { seat } from '../close/seat'
import * as T from 'three'
import { surveyAltitude as altitude, approach, apron, bank, barren, ecology, noise, random, smooth, stripDistance, strips, stripsBy } from '../../land'
import { lastSoil, soilless } from '../ecology'
import { nearSupply } from '../../places/settlements'
import { temporalSurface } from '../../render/post/surface'
import type { Season } from '../../wilderness/seasons'
import { freshwaterKind, region } from '../../worldsim'
import { trailGap } from '../../wildlife/trails'
import { nearPier } from '../alpine/footprint'
import { shadeSpan } from '../shade'
import { bluejoint, exposedLitter, heathMat } from './groundGroups'
import { landPlots } from './plots'
import { scrub } from './scrub'
import { transmission } from './transmission'
import { plantMotion, type PlantWind } from './wind'
import { bury, tipSnow, trodLib, trodUniforms } from '../snowCover'

// The short, continuous layer underneath the taller sedges. Each instance
// scatters a handful of shoots across the local terrain triangle.
const pitch = 4, step = pitch / 2, stride = 10
// Each shoot stands in the soil a little below its tuft.
const sunk = .09
// Keep the sparse layer underfoot too. Its plants never have to appear,
// move or change shape as the detailed shoots thin out on a walk.
type Layer = { reach: number; inner: number; columns: number; rows: number; coarse: boolean; broad: number; budget: number; tall?: boolean; /** Metres the eye goes before it is gathered again. */ every?: number }
const close: Layer = { reach: 9.3, inner: 0, columns: 12, rows: 8, coarse: false, broad: 1, budget: Infinity }
const meadow: Layer = { reach: 21.5, inner: 0, columns: 6, rows: 4, coarse: true, broad: 2.18, budget: Infinity }
// Loose, wider tufts carry the meadow to the trees, so it never ends in a
// ring around the pilot. Fill it over a few frames after a descent.
const beyond: Layer = { reach: 46, inner: 13, columns: 3, rows: 3, coarse: true, broad: 4.1, budget: 20 }
// Bluejoint stands over all of that, thick enough to hide the ground, and is
// seen from much farther off. Its leaves are no wider for being so tall.
const stands: Layer[] = [
  { reach: 11, inner: 0, columns: 8, rows: 7, coarse: false, broad: .62, budget: 6, tall: true, every: 2 },
  { reach: 36, inner: 0, columns: 6, rows: 4, coarse: true, broad: 1.15, budget: 10, tall: true, every: 3 },
  { reach: 92, inner: 27, columns: 3, rows: 2, coarse: true, broad: 2.7, budget: 14, tall: true, every: 4 },
]

function blades({ coarse, reach, inner, broad, tall }: Layer) {
  const positions: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = []
  const sections: number[] = [], blade: number[] = [], habit: number[] = []
  const shoots = coarse ? 6 : 12
  const rng = random(82409)
  // Spend the extra joint on the recurved leaf. All twelve shoots fit
  // the original vertex budget, including a continuous taper into the ear.
  const arcs = [
    { segments: 3, sweep: .82, length: 1.5 },
    { segments: 3, sweep: 1.05, length: 1.32 },
    { segments: 4, sweep: 1.56, length: 1.34 },
    { segments: 2, sweep: .65, length: 1.02 },
  ]
  for (let i = 0; i < shoots; i++) {
    // Tall leaves are combed one way by the wind, short ones fan out all round.
    const a = tall ? 1.9 * (rng() - .5) : i * 2.4 + rng() * .64, x = Math.sin(a), z = Math.cos(a)
    const spread = .28 + .74 * rng(), angle = tall ? i * 2.4 : a + 2.7 * (rng() - .5)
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
      blade.push(fx, fz, width)
      // Rank within the tuft, in even steps, then its lean once the tip is known.
      habit.push((i * 7 + .5) % shoots / shoots, 0)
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
      pair(0, 0, -sunk, .19, .9, .49)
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
        const h = radius * (Math.sin(pitch) - Math.sin(start)) - sunk
        const light = .52 + .93 * t
        if (j < n) pair(t, offset, h, pitch, .94 + .6 * t - 1.45 * t * t, light)
        else vertex(t, offset, h, pitch, 0, light)
      }
    } else if (i === 5) {
      const h = .74 + .58 * size, tip = .14 + .22 * lean
      pair(0, 0, -sunk, .14, .68, .59)
      pair(.79, tip, h, .29, .34, 1.54)
      vertex(.87, tip * 1.13, h + .1, .36, -.61, 1.86)
      vertex(1, tip * 1.45, h + .28, .47, 0, 2.05)
      indices.push(k,k+1,k+2, k+2,k+1,k+3)
      continue
    } else {
      const offset = .27 + .42 * lean, h = (i === 4 ? .57 : .36) + .56 * size
      const pitch = Math.atan2(offset, h + sunk)
      pair(0, 0, -sunk, pitch, 1, .54)
      vertex(1, offset, h, pitch, 0, 1.24)
    }
    indices.push(k,k+1,k+2)
  }
  for (let i = blade.length / 3 - 1, tilt = 0; i >= 0; i--) {
    if (sections[4 * i + 3] === 1) {
      const out = (positions[3 * i] - blade[3 * i]) * sections[4 * i + 1] - (positions[3 * i + 2] - blade[3 * i + 1]) * sections[4 * i]
      tilt = Math.atan2(out, positions[3 * i + 1] + sunk)
    }
    habit[2 * i + 1] = tilt
  }
  const g = new T.InstancedBufferGeometry()
  for (const [key, data] of Object.entries({ position: positions, color: colors, normal: normals, blade }))
    g.setAttribute(key, new T.Float32BufferAttribute(data, 3))
  g.setAttribute('section', new T.Float32BufferAttribute(sections, 4))
  g.setAttribute('habit', new T.Float32BufferAttribute(habit, 2))
  g.setAttribute('horizon', new T.Float32BufferAttribute(Float32Array.from({ length: positions.length / 3 * 2 }, (_, i) => i % 2 ? inner : reach), 2))
  g.setIndex(indices)
  return g
}

// Grass grows in tussocks about a stride apart. One tussock shares its lean,
// its colour and its vigour across all three rings.
const tussock = .9
export function clump(x: number, z: number) {
  let best = Infinity, cx = 0, cz = 0, kind = 0
  const u = Math.floor(x / tussock), v = Math.floor(z / tussock)
  for (let i = u - 1; i <= u + 1; i++) for (let j = v - 1; j <= v + 1; j++) {
    let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263)
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    n ^= n >>> 16
    const a = (i + (n & 0xffff) / 65536) * tussock, b = (j + (n >>> 16) / 65536) * tussock
    const d = (a - x) ** 2 + (b - z) ** 2
    if (d < best) best = d, cx = a, cz = b, kind = n
  }
  const own = Math.imul(kind, 0x68bc21eb)
  const bearing = (own & 0xff) / 256 * Math.PI * 2, lean = .1 + .3 * (own >>> 8 & 0xff) / 255
  return {
    x: cx, z: cz, leanX: lean * Math.cos(bearing), leanZ: lean * Math.sin(bearing),
    tint: (own >>> 16 & 0xff) / 255, vigour: (own >>> 24) / 255,
  }
}

// Match the two triangles in each 2 m terrain cell. Sample only the four
// corners, even in a dense stand. No altitude queries per blade.
function plot(i: number, j: number, { coarse, columns, rows, broad, tall }: Layer) {
  const data: number[] = []
  const rng = random(Math.imul(i, 49669) ^ Math.imul(j, 1973) ^ (tall ? 60013 * columns : broad > 3 ? 27103 : coarse ? 5839 : 919))
  for (let x = i * pitch; x < (i + 1) * pitch; x += 2)
    for (let z = j * pitch; z < (j + 1) * pitch; z += 2) {
      const cx = x + 1, cz = z + 1
      if (apron(cx, cz) < 3 || bank(cx, cz) < 6 || barren(cx, cz) || freshwaterKind(cx, cz) ||
          nearSupply(cx, cz, 2) || nearPier(cx, cz, 2) ||
          stripsBy(cx, cz).some(s => stripDistance(s, cx, cz) < (s.surface === 'sand' ? 55 : 2))) continue
      const a = altitude(x, z), b = altitude(x + 2, z), c = altitude(x, z + 2), d = altitude(x + 2, z + 2)
      if (Math.min(a,b,c,d) < .75 || Math.max(a,b,c,d) - Math.min(a,b,c,d) > 1.1) continue
      const site = ecology(cx, cz)
      if (soilless(Math.max(a,b,c,d), site?.scree, 480)) continue
      const lush = bluejoint(site, approach(cx, cz))
      if (tall) {
        // Mown beside a field, and trodden down along a trail.
        const room = Math.min(smooth(8, 26, Math.min(200, ...stripsBy(cx, cz).map(s => stripDistance(s, cx, cz)))), smooth(1.5, 6, trailGap(cx, cz)), smooth(3, 14, apron(cx, cz)))
        const share = lush * room
        if (share < .08) continue
        for (let k = 0; k < columns * rows; k++) {
          const u = (k % columns + rng()) / columns, v = (Math.floor(k / columns) + rng()) / rows
          const px = x + 2 * u, pz = z + 2 * v, group = clump(px, pz)
          // It spreads by its roots in broad stands with ragged edges, each stand of one height and hue.
          const stand = noise(px / 19 + 3, pz / 23), edge = noise(px / 5.3, pz / 4.7 - 11)
          if (rng() > smooth(.12, .5, share * (.55 + .9 * stand) + .35 * (edge - .5))) continue
          const dx = u > v ? b - a : d - c, dz = d - a - dx, y = a + dx * u + dz * v
          const h = (.5 + .34 * stand + .16 * edge) * (.78 + .34 * group.vigour) * (.82 + .3 * rng()) * (.6 + .4 * share)
          // The wind has combed each stand its own way, and each tussock a little off that.
          const way = 9 * noise(px / 44 + 17, pz / 41) + 1.1 * (group.tint - .5) + .7 * (rng() - .5)
          data.push(px, y - .008, pz, h, way, Math.min(1, .62 * noise(px / 31 - 7, pz / 27) + .2 * group.tint + .14 * rng()), dx * .5, dz * .5,
            -.3 * Math.sin(way) + .5 * group.leanX, .3 * Math.cos(way) + .5 * group.leanZ)
        }
        continue
      }
      // Little light comes down through it to whatever is short.
      const growth = (1 - .75 * smooth(.3, .8, lush)) * (1 - (site?.scree ?? 0)) * (1 - .54 * (site?.canopy ?? 0))
      const trodden = trailGap(cx, cz) < 2
      // On tundra the sedge stays ankle high and pale among the shrubs.
      const mat = heathMat(site)
      for (let k = 0; k < columns * rows; k++) {
        // Jitter a candidate in each slot, then thin the whole stand
        // with the same dappled light and litter gaps as the taller cover.
        let u = (k % columns + rng()) / columns, v = (Math.floor(k / columns) + rng()) / rows
        // Draw it in towards its tussock, but never off the ground it stands on.
        const group = clump(x + 2*u, z + 2*v)
        const a2 = u + .32 * ((group.x - x) / 2 - u), b2 = v + .32 * ((group.z - z) / 2 - v)
        if (a2 >= 0 && a2 < 1 && b2 >= 0 && b2 < 1) u = a2, v = b2
        const px = x + 2*u, pz = z + 2*v
        const patch = noise(px / 4, pz / 4), heath = noise(px / 8 - 13, pz / 6)
        const light = noise(px / 1.7, pz / 1.7 + 16)
        const density = growth * (1 - .3 * mat) * (.48 + .45 * smooth(.12, .64, .68 * light + .32 * patch))
        // None on a game trail, and little that is whole beside it.
        const left = trodden ? smooth(0, .55, trailGap(px, pz)) : 1
        if (rng() > density * left * (exposedLitter(patch, heath) ? .6 : 1)) continue
        const dx = u > v ? b - a : d - c, dz = d - a - dx
        const y = a + dx * u + dz * v
        // Low cover still has long, fine leaves in the gaps between
        // tussocks. Avoid reducing their height and count in equal measure.
        // Broad drifts of taller seed grass rise through low litter.
        const h = (.88 + .24 * group.vigour) * (1 - .42 * mat) * (coarse
          ? (.23 + .15 * rng()) * (.72 + .54 * light + .24 * patch)
          : (.19 + .17 * rng()) * (.86 + .32 * density))
        data.push(px, y - .008, pz, h, rng() * Math.PI * 2, Math.min(1, .6 * heath + .22 * mat + .22 * group.tint + .18 * rng()), dx * .5, dz * .5,
          group.leanX, group.leanZ)
      }
    }
  return new Float32Array(data)
}

// Cross section of a leaf, from -1 to 1 across its actual taper.
// Return the tilt away from the spine and diffuse reflectance. Let the
// narrow veins disappear first, then the fold, as the blade gets thinner.
export const bladeRelief = /* glsl */ `
  vec2 bladeRelief(float side, float pixel) {
    if(pixel>=.86) return vec2(0.,.97);
    float fold=1.-smoothstep(.26,.86,pixel);
    float veins=1.-smoothstep(.07,.24,pixel);
    float u=abs(side);
    float spine=1.-smoothstep(.02,.17,u);
    float margin=smoothstep(.8,1.,u);
    float rib=cos(19.*u)*veins;
    float tilt=sign(side)*(.28*(1.-spine)-.14*margin+.035*rib*(1.-spine));
    float tint=1.+.19*spine-.11*u+.08*margin+.045*rib;
    return vec2(tilt*fold,mix(.97,tint,fold));
  }
`

export function sward(scene: T.Scene, shade: T.Texture, wind: PlantWind) {
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
  temporalSurface(material, { reactive: .18, previousPosition: 'transformed+shoot(plantAirBefore,laid)[0].xyz-pose[0].xyz' })
  material.onBeforeRender = wind.measure
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { treeShade: { value: shade } }, wind.uniforms, trodUniforms)
    shader.vertexShader = plantMotion + trodLib + /* glsl */ `
      attribute vec4 root, section;
      // How far off its layer ends, and where it starts.
      attribute vec2 horizon;
      varying vec2 leafWidth;
      varying vec3 leafAcross;
      attribute vec2 turnTint, grade, lean, habit;
      attribute vec3 blade;
      uniform sampler2D treeShade;
      mat2 shootTurn() {
        float a=turnTint.x;
        return mat2(cos(a),sin(a),-sin(a),cos(a));
      }
      // How much wider to draw this shoot, and how much of it to draw. Below
      // three quarters of a pixel a blade flickers, so hold it at that width
      // and draw fewer. Width times number stays the same, and so does the
      // light of the meadow. The next shoot to go shortens first.
      vec2 shootShare() {
        // Offset the end of each clump's fade to avoid a moving ring.
        float end=horizon.x*(.87+.13*turnTint.y);
        float range=distance(root.xyz,cameraPosition);
        float cover=1.-smoothstep(.73*end,end,range);
        // The broad outer tufts would read as leeks beside the fine shoots.
        if(horizon.y>0.) cover*=smoothstep(.7*horizon.y,1.3*horizon.y,range);
        if(cover<=0.) return vec2(0.);
        vec2 eye=cameraPosition.xz-root.xz;
        float facing=dot(vec2(-eye.y,eye.x)*inversesqrt(.0001+dot(eye,eye)),shootTurn()*section.xy);
        float width=2.*blade.z*root.w*cover*sqrt(.13+.87*facing*facing);
        float pixel=2.*range/(projectionMatrix[1][1]*plantLines);
        float keep=min(1.,width/(.75*pixel));
        float rank=fract(habit.x+turnTint.x*43.758);
        return vec2(cover/keep,clamp((keep-rank)/max(.0001,2.*keep*(1.-keep))+.5,0.,1.));
      }
      // Where the centre line of a shoot is, and how pale it shows; its face;
      // and the way it grows.
      // How a track lays this shoot: the way it falls, how far it is pressed, and the rut under it.
      // The same for this frame and the last, so the marks are read once for both.
      vec4 shootLaid() {
        mat2 turn=shootTurn();
        vec2 lateral=turn*section.xy, spot=root.xz+root.w*(turn*blade.xy);
        float pressed=trodFlat(trodAt(spot));
        if(pressed<=0.) return vec4(0.);
        return vec4(trodWay(spot,vec2(lateral.y,-lateral.x)),pressed,trenchLift(spot,distance(cameraPosition,root.xyz)));
      }
      mat4 shoot(mat4 air, vec4 laid) {
        mat2 turn=shootTurn();
        vec2 lateral=turn*section.xy, ahead=vec2(lateral.y,-lateral.x), foot=turn*blade.xy;
        vec3 plane=normal;
        plane.xz=turn*plane.xz;
        vec3 r=position+vec3(-blade.x,${sunk},-blade.y);
        r.xz=turn*r.xz-lateral*section.z;
        // Vary the lift and twist of neighbouring tips independently.
        float variation=dot(turn[0],section.xy);
        r.y*=1.+.2*variation;
        r.xz+=lateral*(.16*section.w*section.w*variation);
        r.y+=dot(grade,r.xz);
        r*=shootShare().y;
        vec3 tangent=cross(plane,vec3(lateral.x,0.,lateral.y));
        // Each blade answers a gust in its own time and springs back at its
        // own rate. Taller ones catch more wind.
        float own=fract(habit.x*7.31+turnTint.x*1.7);
        vec2 flow=plantWind(air,root.xyz,.5*own);
        float speed=length(flow);
        vec2 way=speed>0. ? flow/speed : vec2(1.,0.);
        float load=air[0].w*plantLoad(speed,34./(.4+2.*root.w));
        float push=load*(.86+.14*plantBeat(air,1.1+1.3*own,own*50.))
          +air[0].w*.014*min(speed,3.)*plantBeat(air,2.3+own,own*31.);
        // A gale lays it nearly along the slope, wherever it leant before.
        float room=max(.2,1.3-atan(dot(grade,way))-habit.y*dot(ahead,way));
        vec2 over=way*(room*push)+lean*(1.-load);
        // Wheels and boots lay each shoot over at its foot, along the track
        // and a little its own way.
        float pressed=laid.z;
        if(pressed>0.) {
          vec2 lay=laid.xy;
          lay=normalize(lay+.7*(own-.5)*vec2(-lay.y,lay.x));
          over=mix(over,lay*max(.2,1.5-atan(dot(grade,lay))-habit.y*dot(ahead,lay)),pressed);
        }
        float angle=length(over);
        if(angle>.0001) {
          // Most shoots arch already. More curl than this would stretch them.
          float bow=min(.1,.08*angle), curl=bow*section.w;
          over/=angle;
          r=plantBend(r,over,angle-bow,curl);
          plane=plantBend(plane,over,angle-bow+2.*curl,0.);
          tangent=plantBend(tangent,over,angle-bow+2.*curl,0.);
        }
        // Curled tips come to rest on the ground, down in the rut if there is one.
        if(pressed>0.) r.y=mix(r.y,max(r.y,dot(grade,r.xz)+${sunk + .04}*min(1.,3.*section.w)),pressed);
        vec3 at=root.xyz+root.w*(vec3(foot.x,dot(grade,foot)-${sunk},foot.y)+r);
        at.y+=laid.w;
        return mat4(vec4(at,load*section.w),vec4(plane,0.),vec4(tangent,0.),vec4(0.));
      }
    ` + shader.vertexShader.replace('#include <beginnormal_vertex>', `
      // No shoot is twice as tall as its tuft is wide. Buried ones cost no more than this.
      if(snowDepth(root.xz)>2.*root.w) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      vec2 lateral=shootTurn()*section.xy;
      vec4 laid=shootLaid();
      mat4 pose=shoot(plantAir,laid);
      vec3 across=vec3(lateral.x,0.,lateral.y);
      // Project the cross section perpendicular to the stalk. Its narrow
      // fold still has thickness when seen edge-on. Leave the spine fixed.
      vec3 edge=cross(cameraPosition-root.xyz,pose[2].xyz);
      edge*=inversesqrt(.0001+dot(edge,edge));
      float facing=dot(edge,across);
      vec3 objectNormal=pose[1].xyz+vec3(0.,1.12,0.);
    `).replace('#include <begin_vertex>', `
      vec2 share=shootShare();
      if(share.y<=0.) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      // The drawn strip faces the eye. Keep its crease attached to the
      // bent leaf as it turns, easing through zero when seen edge-on.
      vec3 side=cross(pose[2].xyz,pose[1].xyz);
      leafAcross=normalMatrix*side*dot(edge,side);
      leafWidth=vec2(section.z,abs(section.z));
      vec3 transformed=pose[0].xyz+edge*(root.w*share.x*section.z*sqrt(.13+.87*facing*facing));
      float light=textureLod(treeShade,root.xz/${shadeSpan}.,0.).g;
      vec3 leaf=mix(vec3(.118,.16,.05),vec3(.315,.244,.088),smoothstep(.24,.82,turnTint.y));
      // Roots lie inside the live shadow map. Retain broad canopy
      // occlusion of skylight without suppressing the solar beam twice.
      // The wind turns up the paler backs of the leaves.
      vColor.rgb*=leaf*(.72+.28*light)*mix(vec3(1.),vec3(1.34,1.3,1.5),pose[0].w);
      // Down among tall stems it is dark, and only the tops stand in the sun.
      vColor.rgb*=mix(1.,mix(.34,1.12,smoothstep(0.,.8,section.w)),smoothstep(.36,.6,root.w));
      ${tipSnow('section.w*section.w', 'root.xz')}
    `)
    // Use the attenuated beam inside the Lambert light loop so clouds
    // and cast shadows dim both reflected and transmitted sunlight.
    const lambert = T.ShaderChunk.lights_lambert_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `float through = leafTransmission(dot(geometryNormal,directLight.direction),
                                        -dot(geometryViewDir,directLight.direction));
       vec3 irradiance = (dotNL + through * vec3(.77,.88,.42)) * directLight.color;`,
    )
    shader.fragmentShader = 'varying vec2 leafWidth; varying vec3 leafAcross;\n' + bladeRelief + transmission + shader.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>', lambert)
      .replace('#include <normal_fragment_maps>', `
        float halfWidth=max(leafWidth.y,.00001);
        vec2 relief=bladeRelief(leafWidth.x/halfWidth,fwidth(leafWidth.x)/halfWidth);
        normal=normalize(normal*faceDirection+leafAcross*relief.x);
        diffuseColor.rgb*=relief.y;
      `)
  }
  bury(seat(material, 'root.xyz'), 'root')
  function layer(spec: Layer) {
    const geometry = blades(spec)
    const radius = Math.ceil(spec.reach / pitch)
    const capacity = (2 * radius + 1) ** 2 * 4 * spec.columns * spec.rows
    const instances = new T.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride)
    instances.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('root', new T.InterleavedBufferAttribute(instances, 4, 0))
    geometry.setAttribute('turnTint', new T.InterleavedBufferAttribute(instances, 2, 4))
    geometry.setAttribute('grade', new T.InterleavedBufferAttribute(instances, 2, 6))
    geometry.setAttribute('lean', new T.InterleavedBufferAttribute(instances, 2, 8))
    const mesh = new T.Mesh(geometry, material)
    mesh.receiveShadow = true
    mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
    mesh.renderOrder = 2
    const build = (x: number, z: number) => plot(x, z, spec)
    let plots = landPlots(pitch, radius, build, spec.budget)
    // Include one half diagonal for movement between buffer refreshes.
    const visible2 = (spec.reach + (spec.every ?? step) * Math.SQRT1_2) ** 2
    function populate(cx: number, cz: number, reset: boolean) {
      if (reset) plots = landPlots(pitch, radius, build, spec.budget)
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
  const high = stands.map(spec => ({ ...layer(spec), every: spec.every!, i: NaN, j: NaN, whole: true, reset: false }))
  let turn = 0
  fine.mesh.add(field.mesh, rest.mesh, ...high.map(l => l.mesh))
  fine.mesh.visible = false
  scene.add(fine.mesh)
  const brush = scrub(scene, shade, wind)
  let runways = strips.slice()
  let lastX = NaN, lastZ = NaN, settled = true, stale = false, land = region
  return (eye: T.Vector3, season: Season) => {
    fine.mesh.visible = false
    // A pilot can stake or move a grass strip without leaving this plot.
    const moved = runways.length !== strips.length || runways.some((s, k) => s !== strips[k])
    if (moved) runways = strips.slice(), stale = true
    // The shrubs show from much higher up than the grass does.
    brush(eye, season.foliageTint, season.frozenLakes, moved)
    if (season.frozenLakes || eye.y > lastSoil + 25 || eye.y - altitude(eye.x, eye.z) > 29) return
    material.color.setHex(season.foliageTint)
    const reset = stale
    stale = false
    const i = Math.floor(eye.x / step), j = Math.floor(eye.z / step)
    if (land !== region) for (const l of high) l.i = NaN
    if (reset || i !== lastX || j !== lastZ || land !== region) {
      land = region
      lastX = i
      lastZ = j
      const cx = (i + .5) * step, cz = (j + .5) * step
      fine.populate(cx, cz, reset)
      field.populate(cx, cz, reset)
      settled = rest.populate(cx, cz, reset)
      if (reset) for (const l of high) l.reset = true
    } else if (!settled) settled = rest.populate((i + .5) * step, (j + .5) * step, false)
    // One layer of the tall grass a frame. A walk would stumble over all of them at once.
    for (let k = 0; k < high.length; k++) {
      const l = high[(turn + k) % high.length], a = Math.floor(eye.x / l.every), b = Math.floor(eye.z / l.every)
      if (l.whole && !l.reset && l.i === a && l.j === b) continue
      l.whole = l.populate((a + .5) * l.every, (b + .5) * l.every, l.reset)
      l.reset = false
      l.i = a
      l.j = b
      turn = (turn + k + 1) % high.length
      break
    }
    let any = false
    for (const { mesh } of high) if (mesh.visible = mesh.geometry.instanceCount > 0) any = true
    rest.mesh.visible = rest.mesh.geometry.instanceCount > 0
    field.mesh.visible = field.mesh.geometry.instanceCount > 0
    fine.mesh.visible = fine.mesh.geometry.instanceCount > 0 || field.mesh.visible || rest.mesh.visible || any
  }
}
