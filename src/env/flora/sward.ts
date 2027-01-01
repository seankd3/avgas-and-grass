import { seat } from '../close/seat'
import * as T from 'three'
import { surveyAltitude as altitude, random, strips } from '../../land'
import { lastSoil } from '../ecology'
import { temporalSurface } from '../../render/post/surface'
import type { Season } from '../../wilderness/seasons'
import { region } from '../../worldsim'
import { leafLambert, shadeAt, standBeam } from './leaves'
import { landPlots } from './plots'
import { nursery } from './nursery'
import { scrub } from './scrub'
import { grassLayers, grassPlot, pitch, step, stride, sunk, type Layer } from './swardPlots'
import { transmission } from './transmission'
import { plantMotion, type PlantWind } from './wind'
import { bury, tipSnow, trodLib, trodUniforms } from '../snowCover'

function blades({ coarse, reach, inner, broad, tall }: Layer) {
  const positions: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = []
  const sections: number[] = [], blade: number[] = [], habit: number[] = []
  // Underfoot the bent leaves of the sparse layer need more joints, and get them from a low one.
  const bent = coarse && !tall && !inner, shoots = bent ? 5 : coarse ? 6 : 12
  const rng = random(82409)
  // Enough joints that none shows as an elbow to somebody kneeling, and most on the recurved leaf.
  // No joint may turn by much more than a tenth of a right angle. A leaf with fewer of them is straighter.
  const turn = .065
  const arcs = [
    { segments: 4, sweep: .82, length: 1.5 },
    { segments: 5, sweep: 1.05, length: 1.32 },
    { segments: 9, sweep: 1.56, length: 1.34 },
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
      if (i < 2 || bent) {
        // An even arc from the foot to the tip, so that no joint shows as an elbow.
        const n = !bent ? 2 : i < 2 ? 5 : 2, chord = Math.atan2(offset, h + sunk)
        const start = Math.max(.06, chord - n * turn), end = 2 * chord - start
        for (let j = 0; j <= n; j++) {
          const t = j / n, pitch = start + (end - start) * t
          const out = offset * (Math.cos(start) - Math.cos(pitch)) / (Math.cos(start) - Math.cos(end))
          const y = (h + sunk) * (Math.sin(pitch) - Math.sin(start)) / (Math.sin(end) - Math.sin(start)) - sunk
          if (j < n) pair(t, out, y, pitch, 1 - .2 * t - .6 * t * t, .49 + 1.05 * t)
          else vertex(t, out, y, pitch, 0, 1.46)
        }
      } else {
        pair(0, 0, -sunk, .19, .9, .49)
        vertex(1, offset, h, .92, 0, 1.46)
      }
    } else if (i < arcs.length || (tall && i !== 5)) {
      // Sample the arc at equal lengths. This keeps the change of angle
      // small through the shoulder even where the last tip curls down.
      const { sweep: whole, length } = arcs[i % arcs.length], n = tall ? i < 5 ? 4 : i < 8 ? 3 : 2 : arcs[i].segments
      const sweep = Math.min(whole, n * 2.6 * turn), start = .12 + .22 * lean, radius = (length + .2 * size) / sweep
      for (let j = 0; j <= n; j++) {
        const t = j / n, pitch = start + sweep * t
        const offset = radius * (Math.cos(start) - Math.cos(pitch))
        const h = radius * (Math.sin(pitch) - Math.sin(start)) - sunk
        const light = .52 + .93 * t
        if (j < n) pair(t, offset, h, pitch, 1 - .15 * t - .62 * t * t, light)
        else vertex(t, offset, h, pitch, 0, light)
      }
    } else if (i === 5) {
      const h = .74 + .58 * size, tip = .14 + .22 * lean
      pair(0, 0, -sunk, .14, .68, .59)
      if (!tall) pair(.42, tip * .34, h * .5, .2, .5, 1.05)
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
  // The plainer tall leaves would show their joints at arm's length. The full ones have that ground to themselves.
  const from = tall && coarse && !inner ? 3 : inner
  const g = new T.InstancedBufferGeometry()
  for (const [key, data] of Object.entries({ position: positions, color: colors, normal: normals, blade }))
    g.setAttribute(key, new T.Float32BufferAttribute(data, 3))
  g.setAttribute('section', new T.Float32BufferAttribute(sections, 4))
  g.setAttribute('habit', new T.Float32BufferAttribute(habit, 2))
  g.setAttribute('horizon', new T.Float32BufferAttribute(Float32Array.from({ length: positions.length / 3 * 2 }, (_, i) => i % 2 ? from : reach), 2))
  g.setIndex(indices)
  return g
}

// From above, grass gives way to its colour on the ground a layer at a time. Past
// `level` metres up, every metre more counts as this many metres further off.
const level = 9, climb = 2.4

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
      varying float ridge, beamLeft;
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
        float range=distance(root.xyz,cameraPosition), high=${climb}*max(0.,cameraPosition.y-root.y-${level}.);
        float cover=1.-smoothstep(.73*end,end,range+high);
        // The broad outer tufts would read as leeks beside the fine shoots.
        if(horizon.y>0.) cover*=smoothstep(.7*horizon.y,1.3*horizon.y,range);
        if(cover<=0.) return vec2(0.);
        vec2 eye=cameraPosition.xz-root.xz;
        float facing=dot(vec2(-eye.y,eye.x)*inversesqrt(.0001+dot(eye,eye)),shootTurn()*section.xy);
        // At the boot a leaf is as fine as it grows, 3 to 9 mm. Further off each stands for its neighbours.
        float full=2.*blade.z*root.w, leaf=min(full,.003+.22*full);
        float drawn=mix(leaf,full,smoothstep(1.5,min(17.,.8*horizon.x),range)), stout=drawn/full;
        float width=drawn*cover*sqrt(.13+.87*facing*facing);
        float pixel=2.*range/(projectionMatrix[1][1]*plantLines);
        float keep=min(1.,width/(.75*pixel));
        float rank=fract(habit.x+turnTint.x*43.758);
        return vec2(stout*cover/keep,clamp((keep-rank)/max(.0001,2.*keep*(1.-keep))+.5,0.,1.));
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
      vec3 objectNormal=pose[1].xyz+vec3(0.,1.12,0.)+edge*(.45*sign(section.z));
    `).replace('#include <begin_vertex>', `
      vec2 share=shootShare();
      if(share.y<=0.) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
      }
      ridge=sign(section.z);
      vec3 transformed=pose[0].xyz+edge*(root.w*share.x*section.z*sqrt(.13+.87*facing*facing));
      vec2 shadeHere=${shadeAt('root.xz')};
      vec3 leaf=mix(vec3(.118,.16,.05),vec3(.315,.244,.088),smoothstep(.24,.82,turnTint.y));
      // Roots lie inside the live shadow map. Retain broad canopy
      // occlusion of skylight without suppressing the solar beam twice.
      // The wind turns up the paler backs of the leaves.
      vColor.rgb*=leaf*(.72+.28*shadeHere.g)*mix(vec3(1.),vec3(1.34,1.3,1.5),pose[0].w);
      // Down among tall stems it is dark, and only the tops stand in the sun.
      vColor.rgb*=mix(1.,mix(.34,1.12,smoothstep(0.,.8,section.w)),smoothstep(.36,.6,root.w));
      ${tipSnow('section.w*section.w', 'root.xz')}
    `).replace('#include <shadowmap_vertex>', standBeam('root.xyz'))
    shader.fragmentShader = 'varying float ridge, beamLeft;\n' + transmission + shader.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>', leafLambert)
      .replace('#include <normal_fragment_maps>', `
        normal *= faceDirection;
        // Fine veins run its length on both sides of the rib.
        float across=abs(ridge), vein=1.-smoothstep(.1,.45,fwidth(ridge));
        diffuseColor.rgb *= 1.12-.22*smoothstep(.02,.72,across)+vein*(.09*cos(ridge*22.)+.2*(1.-smoothstep(.03,.12,across)));
      `)
  }
  bury(seat(material, 'root.xyz'), 'root')
  const beds = nursery('grass', (i, j, k) => grassPlot(i, j, grassLayers[k]), () => ({ data: new Float32Array() }), {
    pitch: () => pitch, reach: k => grassLayers[k].reach,
    lost: () => { for (const l of layers) l.reset = true },
  })
  material.addEventListener('dispose', () => beds.close())
  function layer(spec: Layer, id: number) {
    const geometry = blades(spec)
    // One more plot all round, so that there is time to lay it out before it can be seen.
    const radius = Math.ceil(spec.reach / pitch) + +beds.remote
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
    const every = spec.every ?? step
    // Include one half diagonal for movement between buffer refreshes.
    const visible2 = (spec.reach + every * Math.SQRT1_2) ** 2
    const l = {
      mesh, reach: spec.reach, reset: true, i: NaN, j: NaN, whole: true, waited: 0,
      /** Whether it has to be gathered again for an eye at this place. */
      due(eye: T.Vector3) {
        if (l.reset || !l.whole || l.i !== Math.floor(eye.x / every) || l.j !== Math.floor(eye.z / every)) return true
        // Gather a few plots that have come back before taking them in.
        return beds.fresh.has(id) && (!beds.busy || ++l.waited > 5)
      },
      gather(eye: T.Vector3) {
        if (l.reset) plots = landPlots(pitch, radius, (i, j) => beds.lay(i, j, id), beds.remote ? Infinity : spec.budget, beds.stale)
        l.reset = false
        l.i = Math.floor(eye.x / every)
        l.j = Math.floor(eye.z / every)
        l.waited = 0
        beds.fresh.delete(id)
        const cx = (l.i + .5) * every, cz = (l.j + .5) * every, buffer = instances.array
        let n = 0
        l.whole = plots(Math.floor(cx / pitch), Math.floor(cz / pitch), ({ data }, i, j) => {
          if (!data.length) return
          const west = i * pitch - cx, north = j * pitch - cz, east = west + pitch, south = north + pitch
          if (Math.max(west, -east, 0) ** 2 + Math.max(north, -south, 0) ** 2 > visible2) return
          // Most plots lie wholly in sight.
          if (Math.max(east, -west) ** 2 + Math.max(south, -north) ** 2 < visible2) {
            buffer.set(data, n)
            n += data.length
            return
          }
          for (let k = 0; k < data.length; k += stride) {
            const dx = data[k] - cx, dz = data[k + 2] - cz
            if (dx * dx + dz * dz > visible2) continue
            for (let c = 0; c < stride; c++) buffer[n++] = data[k + c]
          }
        })
        geometry.instanceCount = n / stride
        if (!n) return
        instances.clearUpdateRanges()
        instances.addUpdateRange(0, n)
        instances.needsUpdate = true
      },
      /** Too far below to show any of it. */
      clear() {
        geometry.instanceCount = 0
        l.i = NaN
      },
    }
    let plots: ReturnType<typeof landPlots<{ data: Float32Array }>>
    return l
  }
  const layers = grassLayers.map(layer), [fine, ...others] = layers, low = layers.slice(0, 3), high = layers.slice(3)
  const turns = [0, 0]
  fine.mesh.add(...others.map(l => l.mesh))
  fine.mesh.visible = false
  scene.add(fine.mesh)
  const brush = scrub(scene, shade, wind)
  let runways = strips.slice(), land = region
  return (eye: T.Vector3, season: Season) => {
    fine.mesh.visible = false
    // A pilot can stake or move a grass strip without leaving this plot.
    const moved = runways.length !== strips.length || runways.some((s, k) => s !== strips[k])
    if (moved) {
      runways = strips.slice()
      beds.forget()
      for (const l of layers) l.reset = true
    }
    // The shrubs show from much higher up than the grass does.
    brush(eye, season.foliageTint, season.frozenLakes, moved)
    // How far the nearest shoot counts as being (shootShare), with a little to spare for a descent.
    const above = eye.y - altitude(eye.x, eye.z), range = above + climb * Math.max(0, above - level) - 5
    if (season.frozenLakes || eye.y > lastSoil + 60 || range > 92) return
    material.color.setHex(season.foliageTint)
    if (land !== region) for (const l of layers) l.i = NaN
    land = region
    for (const l of layers) if (range > l.reach) l.clear()
    // One layer of the short grass and one of the tall a frame. A walk would stumble over all of them at once.
    for (const [q, some] of [low, high].entries()) for (let k = 0; k < some.length; k++) {
      const l = some[(turns[q] + k) % some.length]
      if (range > l.reach || !l.due(eye)) continue
      l.gather(eye)
      if (!q && !beds.remote) continue
      turns[q] = (turns[q] + k + 1) % some.length
      break
    }
    beds.send(eye)
    let any = false
    for (const { mesh } of others) if (mesh.visible = (mesh.geometry as T.InstancedBufferGeometry).instanceCount > 0) any = true
    fine.mesh.visible = fine.mesh.geometry.instanceCount > 0 || any
  }
}
