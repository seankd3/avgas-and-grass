import * as T from 'three'
import { reflectLayer } from '../render/reflection'
import { temporalAA, temporalSurface } from '../render/post/surface'
import { lift, looks, nape, type Bird, type Fowl } from './flight'
import { wingUnit } from './behavior'

const fowls = (s: Bird): s is Fowl => s !== 'eagle' && s !== 'raven'

/** Where a point of the bird is, and which way it faces, from its flap, its bend and how far it has gone over to its other stance. */
const posing = /* glsl */ `
  attribute vec4 lay; attribute vec3 phase, other, otherNormal;
  uniform vec2 nape; uniform float hip, neck;
  vec2 turned(vec2 v, float a) { return vec2(cos(a)*v.x-sin(a)*v.y, sin(a)*v.x+cos(a)*v.y); }
  // The neck swings about its root, so that it keeps its length on the way.
  float swing(vec2 from, vec2 to) { return atan(from.x*to.y-from.y*to.x, dot(from,to)+1.e-6); }
  // On its way the neck arches: the head goes ahead of the root, and is drawn in by as much as the arch takes up.
  float ahead(vec2 from) { return (1.9*smoothstep(0.,.85*neck,length(from))-.95) * smoothstep(-.1,.02,from.x); }
  vec3 stance(float t) {
    if (t <= 0.) return position;
    if (t >= 1.) return other;
    vec2 from = position.zy-nape, to = other.zy-nape;
    float between = t*(1.-t), far = ahead(from), turn = swing(from,to), drawn = 1.-.25*between*max(0.,far)*abs(turn);
    vec2 way = turned(from, (t+between*far)*turn) * mix(1., length(to)/max(.01,length(from)), t) * drawn;
    return vec3(mix(position.x,other.x,t), nape.y+way.y, nape.x+way.x);
  }
  vec3 stanceNormal(float t) {
    if (t <= 0.) return normal;
    if (t >= 1.) return otherNormal;
    float turn = swing(position.zy-nape, other.zy-nape), gone = t+t*(1.-t)*ahead(position.zy-nape);
    vec3 a = vec3(normal.x, turned(normal.zy, gone*turn).yx), b = vec3(otherNormal.x, turned(otherNormal.zy, (gone-1.)*turn).yx), n = mix(a,b,t);
    return n*inversesqrt(max(1.e-4,dot(n,n)));
  }
  // The wrist lags the shoulder on the recovery stroke. Integrate a linear bend over the joint to avoid a hard crease.
  vec4 wing() {
    float span = max(0., abs(position.x)-.19), joint = clamp((span-1.12)/.4,0.,1.);
    return vec4(sign(position.x), span, .2*joint*joint + max(0.,span-1.52), joint);
  }
  vec3 poised(vec3 how) {
    vec3 at = stance(how.z);
    vec4 w = wing();
    if (lay.w > 1.5) {
      // A step: one foot carried back along the ground while the other is lifted forward.
      float down = clamp((hip-at.y)/hip,0.,1.);
      at.z += w.x*how.x*down;
      at.y += max(0.,w.x*how.y)*down*down;
      return at;
    }
    float beat = lay.w * (1.-how.z);
    if (beat <= 0.) return at;
    float flap = beat*how.x, bend = beat*how.y, hand = flap-bend, sweep = max(bend,0.)*.41, reach = w.z*cos(sweep);
    return at + vec3(w.x*((w.y-w.z)*cos(flap) + reach*cos(hand) - w.y), (w.y-w.z)*sin(flap) + reach*sin(hand), -w.z*sin(sweep));
  }
`
/** Small feathers in rows like shingles, each with a paler edge over the shadow it throws on the next, and vanes with a shaft. */
const feathers = /* glsl */ `
  float detail = abs(vLay.z);
  if (detail > 0.) {
    float near = 1.-smoothstep(.2,.6,max(fwidth(vLay.x),fwidth(vLay.y)));
    if (vLay.z > 0.) {
      float row = floor(vLay.x), into = vLay.x-row, across = fract(vLay.y+.5*mod(row,2.))-.5;
      float lip = 1.05*(1.-sqrt(max(0.,1.-3.2*across*across)));
      float edge = into-lip, under = 0.;
      if (edge < 0.) {
        under = smoothstep(-.34,0.,edge);
        across = fract(across+1.)-.5;
        edge = into+1.-1.05*(1.-sqrt(max(0.,1.-3.2*across*across)));
      }
      // No two are quite alike, and the pale edge is worn away here and there.
      float own = fract(sin(dot(vec2(floor(vLay.y+.5*mod(row,2.)), row+step(edge,into-1.)), vec2(12.99,78.23)))*43758.5);
      float rim = 1.-smoothstep(.03+.1*own,.42,edge), quill = 1.-smoothstep(.02,.1,abs(across));
      diffuseColor.rgb *= mix(1., (.66+.24*own+(.35+.4*own)*rim-.14*quill)*(1.-.35*under), near*detail);
      diffuseColor.rgb *= 1.-.1*under*near;
    } else {
      float side = abs(vLay.y), barb = sin((vLay.x*1.6-side)*26.);
      float fine = 1.-smoothstep(.3,1.2,fwidth(vLay.x)*42.);
      diffuseColor.rgb *= 1.+near*detail*(.62*smoothstep(.66,.95,side)-.22-.3*(1.-smoothstep(.02,.1,side))) + .045*fine*barb;
    }
  }
`
/** Light comes through an open wing, which is hardly more than one feather thick: the sun's, and the sky's from its other side. */
const vanes = T.ShaderChunk.lights_phong_pars_fragment.replace(
  'vec3 irradiance = dotNL * directLight.color;',
  `vec3 irradiance = dotNL * directLight.color;
   reflectedLight.directDiffuse += vThin*saturate(.15-.4*dot(geometryNormal,directLight.direction)) * directLight.color * BRDF_Lambert(material.diffuseColor);`,
)
const skyThrough = `#include <lights_fragment_end>
  #if NUM_HEMI_LIGHTS > 0
    reflectedLight.indirectDiffuse += vThin*.4*getHemisphereLightIrradiance(hemisphereLights[0], -normal) * BRDF_Lambert(material.diffuseColor);
  #endif`
// The shadow map is too coarse to tell the lit face of a feather from the other. An open wing asks for its shade
// from a little nearer the sun, clear of itself.
const row = [0, 1, 2].map((k) => `directionalShadowMatrix[ i ][ ${k} ].z`).join(', '), seat = 'directionalLightShadows[ i ].shadowNormalBias'
const clearOfItself = T.ShaderChunk.shadowmap_vertex.replace(seat, `${seat} - normalize(vec3(${row})) * vThin * aside`)
function plume(s: Bird, history: boolean) {
  const [z, y] = fowls(s) ? nape(s) : [0, 0], uniforms = { nape: { value: new T.Vector2(z, y) }, hip: { value: fowls(s) ? lift(s) - 0.2 : 1 }, neck: { value: looks[s].neck } }
  const material = new T.MeshPhongMaterial({ vertexColors: true, ...(s === 'raven' ? { specular: 0x2e343f, shininess: 20 } : { specular: 0x1c1f24, shininess: 22 }) })
  if (history) temporalSurface(material, { previousPosition: '(priorPose * vec4(priorVertex,1.)).xyz' })
  material.customProgramCacheKey = () => 'wing'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = `varying vec3 vLay; varying float vThin;\nconst float aside = ${(2.6 * wingUnit[s]).toFixed(3)};\n${history ? 'attribute mat4 priorPose; attribute vec3 priorPhase;\n' : ''}${posing}` + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal = stanceNormal(phase.z);
        // Rotate the shading frame too, so highlights travel across the primary vanes.
        vec4 vane = wing();
        float tilt = lay.w > 1.5 ? 0. : lay.w * (1.-phase.z) * vane.x * (phase.x - phase.y*vane.w);
        objectNormal.xy = mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt)) * objectNormal.xy;
      `)
      .replace('#include <begin_vertex>', `
        vec3 transformed = poised(phase);
        vLay = lay.xyz;
        vThin = lay.w == 1. ? (1.-phase.z)*(lay.z < 0. ? 1. : .6) : 0.;
        ${history ? 'vec3 priorVertex = poised(priorPhase);' : ''}
      `)
      .replace('#include <shadowmap_vertex>', clearOfItself)
    shader.fragmentShader = 'varying vec3 vLay; varying float vThin;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>\n${feathers}`)
      .replace('#include <lights_phong_pars_fragment>', vanes)
      .replace('#include <lights_fragment_end>', skyThrough)
  }
  const shadow = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide })
  shadow.customProgramCacheKey = () => 'wing-shadow'
  shadow.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = posing + shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = poised(phase);
      // A leg is finer than the shadow map can show. It casts as one just wide enough to join the shadow to the foot.
      if (lay.w > 1.5) transformed.xz += sign(normal.xz)*min(vec2(1.),abs(normal.xz)*2.)*${(0.022 / wingUnit[s]).toFixed(3)};`)
  }
  return { material, shadow }
}

/**
 * One draw for every bird of a kind that is seen the same way. Near enough to `close`, they cast
 * shadows, and those that swim show in the water.
 */
export function batch(parent: T.Object3D, s: Bird, limit: number, geometry: T.BufferGeometry, close = false) {
  const phase = new T.InstancedBufferAttribute(new Float32Array(limit * 3), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('phase', phase)
  // Visibility compacts these batches every frame. A slot is not an animal ID.
  const history = temporalAA ? previousPoses(geometry, limit) : undefined
  const { material, shadow } = plume(s, !!history)
  const mesh = new T.InstancedMesh(geometry, material, limit)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.count = 0
  mesh.frustumCulled = false // Individual animals have already passed the camera frustum.
  mesh.receiveShadow = true
  mesh.castShadow = close
  mesh.customDepthMaterial = shadow
  if (close && (s === 'duck' || s === 'hen' || s === 'swan')) mesh.layers.enable(reflectLayer)
  parent.add(mesh)
  const pose = new T.Object3D()
  return {
    mesh,
    /** `cycle` and `bend` are the wing's, or a step's reach and lift. `over` is how far the bird has gone over to its other stance. */
    add(position: T.Vector3, yaw: number, size: number, cycle: number, dead: boolean, bend = 0, identity: object = position, bank = 0, pitch = 0, over = 0) {
      const i = mesh.count++
      pose.position.copy(position)
      pose.scale.setScalar(wingUnit[s] * size)
      pose.rotation.set(dead ? 0 : pitch, yaw, dead ? 1.54 : bank, 'YXZ')
      if (dead) pose.position.y += pose.scale.x * 0.28
      pose.updateMatrix()
      mesh.setMatrixAt(i, pose.matrix)
      phase.setXYZ(i, cycle, bend, over)
      history?.record(i, identity, pose.matrix, cycle, bend, over)
    },
    finish() {
      history?.finish(mesh.count)
      mesh.visible = mesh.count > 0
      if (!mesh.visible) return
      // A distant eagle should only upload one transform and one phase,
      // even if the batch was culled by the previous render pass.
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      phase.clearUpdateRanges()
      phase.addUpdateRange(0, mesh.count * 3)
      mesh.instanceMatrix.needsUpdate = phase.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      shadow.dispose()
      mesh.dispose()
    },
  }
}

// Store by identity so that culling a neighbour never transfers its velocity.
export function previousPoses(geometry: T.BufferGeometry, limit: number) {
  const matrices = new T.InstancedBufferAttribute(new Float32Array(limit * 16), 16).setUsage(T.DynamicDrawUsage)
  const phases = new T.InstancedBufferAttribute(new Float32Array(limit * 3), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('priorPose', matrices)
  geometry.setAttribute('priorPhase', phases)
  const records = new WeakMap<object, { frame: number; pose: T.Matrix4; cycle: number; bend: number; over: number }>()
  let frame = 0
  return {
    record(i: number, id: object, pose: T.Matrix4, cycle: number, bend: number, over = 0) {
      const last = records.get(id)
      const valid = last && last.frame === frame - 1
      matrices.set((valid ? last.pose : pose).elements, i * 16)
      phases.setXYZ(i, valid ? last.cycle : cycle, valid ? last.bend : bend, valid ? last.over : over)
      if (last) {
        last.frame = frame
        last.pose.copy(pose)
        last.cycle = cycle
        last.bend = bend
        last.over = over
      } else records.set(id, { frame, pose: pose.clone(), cycle, bend, over })
    },
    finish(count: number) {
      frame++
      if (!count) return
      for (const attribute of [matrices, phases]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    },
  }
}
