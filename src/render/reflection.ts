import * as T from 'three'
import type { Reflector } from 'three/addons/objects/Reflector.js'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from './upscale'

// The mirror uses an oblique near plane. Its depth cannot be decoded with
// the main camera's near/far values. The last row of the inverse projection
// gives 1 / clip.w directly from normalized device coordinates.
const inverse = new T.Matrix4()
export function depthRow(projection: T.Matrix4, out: T.Vector4) {
  const e = inverse.copy(projection).invert().elements
  return out.set(e[3], e[7], e[11], e[15])
}

// Distances behind the mirror, as 1 / clip.w, averaged over a few texels and
// mipped. They average well: sky is zero, and a far silhouette is almost so.
const distances = /* glsl */ `
  uniform highp sampler2D depth;
  uniform vec4 row;
  varying vec2 vUv;
  void main(){
    ivec2 size = textureSize(depth,0), p = ivec2(gl_FragCoord.xy)*4;
    float sum = 0.;
    for(int j=0;j<2;j++) for(int i=0;i<2;i++){
      ivec2 at = min(p+ivec2(i,j)*2+1,size-1);
      float d = texelFetch(depth,at,0).r;
      vec2 uv = (vec2(at)+.5)/vec2(size);
      if(d<.999999) sum += clamp(dot(row,vec4(vec3(uv,d)*2.-1.,1.)),0.,1.);
    }
    gl_FragColor = vec4(.25*sum,0.,0.,1.);
  }`

/**
 * Where a ray off the water ends in the mirror. `flat2` is the point on the
 * still water in the mirror's clip space, and `turn` how far the picture moves
 * for something infinitely far off. What stands close to the water moves less,
 * by its distance: the foot of a rock stays on its shore.
 */
export const reflectionUV = /* glsl */ `
  vec2 mirrored(vec4 flat2, vec4 turn, float lod, out float away){
    vec2 uv = flat2.xy/max(.001,flat2.w);
    away = clamp(1.-flat2.w*textureLod(mirrorNear,clamp(uv,.002,.998),lod).r,0.,1.);
    vec4 ray = flat2+away*turn;
    uv = ray.xy/max(.001,ray.w);
    away = mix(away,clamp(1.-flat2.w*textureLod(mirrorNear,clamp(uv,.002,.998),lod).r,0.,1.),.65);
    ray = flat2+away*turn;
    return ray.xy/max(.001,ray.w);
  }
  // One look into the mirror k steps from the middle of a footprint. height is
  // how far the middle stands over the horizon and rise the step up from there.
  // Under the horizon there is only more water, which sends the ray up again.
  vec3 mirrorTap(vec2 uv, vec2 leap, float lod, float height, float rise, float k){
    if(abs(rise)>.00001){
      float at = height+k*rise;
      k = (sqrt(at*at+.2*rise*rise)-height)/rise;
    }
    return textureLod(tDiffuse,clamp(uv+k*leap,.001,.999),lod).rgb;
  }
  // The mirror averaged over a footprint: the pixel's own, widened by waves too
  // small to see. s holds its second moments xx, xy, yy in texels, and lift how
  // much higher a ray goes for a texel. Such a footprint is long and thin, so
  // look along it.
  vec3 mirrorOver(vec2 uv, vec3 s, float height, vec2 lift){
    vec2 size = vec2(textureSize(tDiffuse,0));
    float mean = .5*(s.x+s.z), apart = length(vec2(.5*(s.x-s.z),s.y));
    float wide = sqrt(mean+apart), thin = sqrt(max(.25,mean-apart));
    vec2 axis = apart<.0001 ? vec2(0.,1.) : s.x>s.z ? normalize(vec2(mean+apart-s.z,s.y)) : normalize(vec2(s.y,mean+apart-s.x));
    float lod = log2(max(1.2*thin,.75*wide));
    // Off the edge of the picture only its broad colours still hold.
    vec2 over = max(vec2(0.),abs(uv-.5)-.5);
    lod += min(4.,9.*max(over.x,over.y));
    if(wide<1.1) return textureLod(tDiffuse,clamp(uv,.001,.999),lod).rgb;
    vec2 leap = axis*wide*.85;
    float rise = dot(leap,lift);
    leap /= size;
    return .4*mirrorTap(uv,leap,lod,height,rise,0.)
      + .24*(mirrorTap(uv,leap,lod,height,rise,1.)+mirrorTap(uv,leap,lod,height,rise,-1.))
      + .06*(mirrorTap(uv,leap,lod,height,rise,2.)+mirrorTap(uv,leap,lod,height,rise,-2.));
  }`

export const reflectLayer = 3

export function reflection(water: Reflector, useReflectLayer = false) {
  const target = water.getRenderTarget()
  target.depthTexture = new T.DepthTexture(target.width, target.height)
  const material = water.material as T.ShaderMaterial
  const inverseRow = new T.Vector4(), eyeOffset = new T.Vector4()
  const near = new T.WebGLRenderTarget(Math.ceil(target.width / 4), Math.ceil(target.height / 4), {
    format: T.RedFormat, type: T.HalfFloatType, depthBuffer: false,
    generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter,
  })
  const measure = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: distances, depthTest: false, depthWrite: false, toneMapped: false,
    blending: T.NoBlending, uniforms: { depth: { value: target.depthTexture }, row: { value: inverseRow } },
  })
  const quad = new FullScreenQuad(measure)
  function dispose() {
    material.removeEventListener('dispose', dispose)
    near.dispose()
    measure.dispose()
    quad.dispose()
  }
  material.addEventListener('dispose', dispose)
  Object.assign(material.uniforms, {
    mirrorNear: { value: near.texture },
    eyeOffset: { value: eyeOffset },
  })
  const last = new T.Vector3(), rotation = new T.Quaternion()
  let age = Infinity, projectionScale = 0, visited = false
  function run(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.Camera,
    geometry: T.BufferGeometry,
    group: T.Group | null,
    filterLayer: boolean,
  ) {
    if (visited) return
    visited = true
    const eye = camera.position
    // Parallax error depends on the angle subtended by a translation.
    // The river is at sea level. At cruise use its minimum range to allow
    // a longer baseline, while keeping the near-shore limit on foot.
    const travel = Math.max(1.5, Math.min(12, eye.y * 0.065))
    if (
      age < (eye.y > 45 ? 7 : 3) &&
      last.distanceToSquared(eye) < travel * travel &&
      Math.abs(rotation.dot(camera.quaternion)) > 0.9995 &&
      Math.abs(projectionScale - camera.projectionMatrix.elements[5]) < 0.02
    ) {
      // Old minus new virtual camera, expressed in Reflector's XY plane.
      eyeOffset.set(last.x - eye.x, eye.z - last.z, eye.y - last.y, 0)
        .applyMatrix4(material.uniforms.textureMatrix.value)
      return
    }
    // One source image for all the river tiles. Their world transforms
    // are already current, so skip a second full walk of the scene graph.
    const update = scene.matrixWorldAutoUpdate
    scene.matrixWorldAutoUpdate = false
    material.visible = false
    try {
      const mirrorCamera = water.getReflectionCamera(camera)
      if (filterLayer) mirrorCamera.layers.set(reflectLayer)
      water.onBeforeRender(renderer, scene, camera, geometry, material, group!)
      depthRow(mirrorCamera.projectionMatrix, inverseRow)
      const world = renderer.getRenderTarget()
      renderer.setRenderTarget(near)
      quad.render(renderer)
      renderer.setRenderTarget(world)
      eyeOffset.set(0, 0, 0, 0)
      last.copy(eye)
      rotation.copy(camera.quaternion)
      projectionScale = camera.projectionMatrix.elements[5]
      age = 0
    } finally {
      material.visible = true
      scene.matrixWorldAutoUpdate = update
    }
  }
  const reflect: T.Mesh['onBeforeRender'] = (renderer, scene, camera, geometry, _, group) => {
    run(renderer, scene, camera, geometry, group, false)
  }
  function prepare(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera) {
    run(renderer, scene, camera, water.geometry, null, useReflectLayer)
  }
  return { reflect, prepare, advance() { visited = false; age++ } }
}
