import * as T from 'three'
import { fullscreen } from '../upscale'
import { bilateral, depth } from './occlusion'
import { velocity } from './velocity'

function halton(n: number, base: number) {
  let result = 0
  for (let weight = 1 / base; n; weight /= base) {
    result += weight * (n % base)
    n = Math.floor(n / base)
  }
  return result - .5
}

const resolve = depth + bilateral + /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D source, history, motionData;
  uniform vec2 texel, jitter, outputTexel;
  uniform mat4 toPrevious;
  uniform bool valid;

  vec3 yc(vec3 c) {
    return vec3(dot(c,vec3(.25,.5,.25)), .5*(c.r-c.b), .5*c.g-.25*(c.r+c.b));
  }
  vec3 rgb(vec3 c) { return vec3(c.x-c.z+c.y,c.x+c.z,c.x-c.z-c.y); }

  // Separable Catmull-Rom, merging the middle taps in hardware and
  // dropping the four tiny corner products. Keep depth point-sampled.
  vec3 reproject(vec2 uv) {
    vec2 p = uv / outputTexel - .5;
    vec2 f = fract(p), base = floor(p) + .5;
    vec2 left = -.5*f*(1.-f)*(1.-f), right = -.5*f*f*(1.-f);
    vec2 mid = 1.-left-right;
    vec2 center = (base + f*(.5+f*(2.-1.5*f))/mid)*outputTexel;
    vec2 a = (base-1.)*outputTexel, b = (base+2.)*outputTexel;
    vec3 sum = texture2D(history,center).rgb * mid.x*mid.y
      + (texture2D(history,vec2(a.x,center.y)).rgb*left.x
        +texture2D(history,vec2(b.x,center.y)).rgb*right.x)*mid.y
      + (texture2D(history,vec2(center.x,a.y)).rgb*left.y
        +texture2D(history,vec2(center.x,b.y)).rgb*right.y)*mid.x;
    return max(vec3(0.),sum/(mid.x+mid.y-mid.x*mid.y));
  }

  void main() {
    vec2 grid = (vUv-jitter)/texel;
    vec2 center = floor(grid)+.5;
    vec2 delta = center-grid;
    vec3 mean = vec3(0.), moment = vec3(0.), sum = vec3(0.);
    float total = 0.;
    for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) {
      vec2 tap = vec2(x,y), d = delta + tap;
      vec3 c = yc(texture2D(source,(center+tap)*texel).rgb);
      mean += c;
      moment += c*c;
      // Windowed sinc approximation (Lanczos-2) on the nine closest
      // samples. Compress bright outliers before applying negative lobes.
      float r = min(dot(d,d), 2.5);
      float window = 1.-.4*r;
      float w = window*window*(1.-r) / (1.+c.x);
      sum += c*w;
      total += w;
    }
    mean /= 9.;
    vec3 sigma = sqrt(max(moment/9.-mean*mean,vec3(0.)));
    vec3 current = sum / max(.0001,total);
    current = clamp(current,mean-2.85*sigma,mean+2.85*sigma);
    vec2 sampleUV = center*texel;
    float z = distanceAt(sampleUV);
    // Contact shadows depend on the jittered coverage sample. Applying
    // them after accumulation makes a static canopy flash at frame rate.
    float light = 1. - obscurance(sampleUV,z) * shaded(current.x);
    current *= light;
    mean *= light;
    sigma *= light;
    vec4 data = texture2D(motionData,sampleUV);
    // Static motion is analytic, including the sky at infinity. The
    // auxiliary target carries previous UV deltas and axial depth for
    // independently moving surfaces, or negative reactivity for blends.
    vec4 last = toPrevious * vec4((2.*vUv-1.)*z, z, z>=clipPlanes.y*.999 ? 0. : 1.);
    vec2 uv = data.z>0. ? vUv+data.xy : .5+.5*last.xy/max(last.w,.001);
    float expected = data.z>0. ? data.z : last.w;
    bool foliage = data.w<0.;
    // Along a moving edge the picture belongs partly to the nearer thing, so its history lies where
    // that thing was. Follow the nearest of the corners, and still judge what is found there by
    // this pixel's own depth. Leaves keep their own motion: following the nearest one smears them.
    if (!foliage) {
      vec2 nearUV = sampleUV;
      float nearZ = z;
      for (int i=0;i<4;i++) {
        vec2 tap = sampleUV + (vec2(i&1,i>>1)*2.-1.)*texel;
        float tapZ = distanceAt(tap);
        if (tapZ < nearZ) { nearZ = tapZ; nearUV = tap; }
      }
      if (nearZ < .98*z) {
        vec4 lead = texture2D(motionData,nearUV);
        vec4 was = toPrevious * vec4((2.*vUv-1.)*nearZ, nearZ, 1.);
        if (lead.w>=0.) uv = lead.z>0. ? vUv+lead.xy : .5+.5*was.xy/max(was.w,.001);
      }
    }
    float mask = clamp(foliage ? -data.w : data.z>0. ? data.w : -data.z,0.,1.);
    gl_FragColor = vec4(max(rgb(current),vec3(0.)),foliage ? -z : z);
    if (!valid || expected<=0. || any(greaterThanEqual(abs(uv-.5),vec2(.5)))) return;

    vec4 nearest = texelFetch(history,ivec2(uv/outputTexel),0);
    float oldZ = nearest.a;
    float speed = length((uv-vUv)/outputTexel);
    float error = abs(abs(oldZ)-expected);
    float mismatch = smoothstep(.016,.06,error/max(1.,expected));
    // A missed stochastic leaf exposes the ground for one sample, not
    // necessarily a disocclusion. Limit the exception to slow movement.
    float cover = (foliage || oldZ<0.) ? 1.-smoothstep(.75,9.,speed) : 0.;
    mismatch *= 1.-.99*cover;
    if (mismatch>=1.) return;

    // Reuse the depth tap when motion is below a hundredth of a pixel.
    vec3 old = yc(speed < .01 ? nearest.rgb : reproject(uv));
    vec3 extent = sigma * mix(1.65,1.05,smoothstep(1.,18.,speed)) + vec3(.0015,.0007,.0007);
    // The 3x3 neighbourhood can miss the same fine twig on every tap.
    // Leave room for both phases near stationary coverage edges.
    extent += cover*vec3(.04,.02,.02);
    vec3 diff = old - mean;
    vec3 bounds = abs(diff)/extent;
    old = mean + diff/max(1.,max(bounds.x,max(bounds.y,bounds.z)));
    // Prefer phases that actually sampled this output pixel. Accumulate
    // in luma-compressed space so one specular doesn't leave a long trail.
    float fresh = mix(.20,.035,smoothstep(.0,.48,dot(delta,delta)));
    fresh *= 1.-.8*cover;
    fresh = mix(fresh,1.,max(mismatch,mask));
    float a = fresh/(1.+max(0.,current.x)), b = (1.-fresh)/(1.+max(0.,old.x));
    gl_FragColor.rgb = max(vec3(0.),rgb(mix(old,current,a/(a+b))));
  }`

export const sharpen = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D frame;
  uniform vec2 texel, jitter, outputTexel;
  float luma(vec3 c) { return dot(c,vec3(.25,.625,.125)); }
  vec3 resolveImage(float strength) {
    vec4 pixel = texture2D(frame,vUv);
    vec3 c = pixel.rgb;
    if (pixel.a < 0.) strength *= .45;
    vec3 n = texture2D(frame,vUv+vec2(0.,outputTexel.y)).rgb;
    vec3 s = texture2D(frame,vUv-vec2(0.,outputTexel.y)).rgb;
    vec3 e = texture2D(frame,vUv+vec2(outputTexel.x,0.)).rgb;
    vec3 w = texture2D(frame,vUv-vec2(outputTexel.x,0.)).rgb;
    vec3 lo = min(min(n,s),min(e,w)), hi = max(max(n,s),max(e,w));
    float contrast = luma(hi-lo)/(.02+luma(hi));
    float gain = strength*mix(2.2,.5,contrast);
    vec3 range = .15*(hi-lo);
    return max(vec3(0.),clamp(c+gain*(c-.25*(n+s+e+w)),min(lo,c)-range,max(hi,c)+range));
  }`

export function temporal(renderer: T.WebGLRenderer, world: T.WebGLRenderTarget, texel: T.Vector2,
  clipPlanes: T.Vector2, contact: T.Texture, contactRange: T.IUniform<number>, sunlit: T.IUniform<number>) {
  const motion = world.textures[1]
  motion.format = T.RGBAFormat
  motion.type = T.HalfFloatType
  motion.minFilter = motion.magFilter = T.NearestFilter
  const options = { type: T.HalfFloatType, depthBuffer: false }
  let read = new T.WebGLRenderTarget(1, 1, options), write = read.clone()
  const outputTexel = new T.Vector2(), jitter = new T.Vector2()
  const previous = new T.Matrix4(), projection = new T.Matrix4(), inverse = new T.Matrix4()
  const toPrevious = new T.Matrix4(), view = new T.Matrix4()
  const eye = new T.Vector3(), rotation = new T.Quaternion()
  const track = velocity(renderer, texel, jitter, eye)
  const shared = { jitter: { value: jitter }, outputTexel: { value: outputTexel } }
  const shader = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: resolve, depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: {
      ...shared, texel: { value: texel }, clipPlanes: { value: clipPlanes },
      contact: { value: contact }, contactRange, sunlit,
      sceneDepth: { value: world.depthTexture }, source: { value: world.texture }, motionData: { value: motion },
      toPrevious: { value: toPrevious }, valid: { value: false }, history: { value: read.texture },
    },
  })
  let lastCockpit: boolean | undefined, fov = 0, phase = 0
  let active: T.PerspectiveCamera | undefined
  function resize() {
    renderer.getDrawingBufferSize(outputTexel)
    read.setSize(outputTexel.x, outputTexel.y)
    write.setSize(outputTexel.x, outputTexel.y)
    outputTexel.set(1/outputTexel.x, 1/outputTexel.y)
    lastCockpit = undefined
    phase = 0
  }
  function begin(camera: T.PerspectiveCamera, cockpit: boolean) {
    active = camera
    camera.updateMatrixWorld()
    projection.copy(camera.projectionMatrix)
    inverse.copy(camera.projectionMatrixInverse)
    shader.uniforms.valid.value = lastCockpit === cockpit && eye.distanceToSquared(camera.position) < 100 &&
      Math.abs(rotation.dot(camera.quaternion)) > .995 && Math.abs(camera.fov - fov) < 4
    lastCockpit = undefined
    // Reconstruct a view-space ray from unjittered UV and positive depth.
    // Combine the two poses in double precision before uploading to the GPU.
    const p = projection.elements
    view.set(1/p[0],0,p[8]/p[0],0, 0,1/p[5],p[9]/p[5],0, 0,0,-1,0, 0,0,0,1)
    toPrevious.multiplyMatrices(previous, camera.matrixWorld).multiply(view)
    track.begin(camera, previous)
    phase = phase % 32 + 1
    jitter.set(halton(phase, 2), halton(phase, 3)).multiply(texel)
    camera.projectionMatrix.elements[8] += 2*jitter.x
    camera.projectionMatrix.elements[9] += 2*jitter.y
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }
  function end() {
    if (!active) return
    active.projectionMatrix.copy(projection)
    active.projectionMatrixInverse.copy(inverse)
    active = undefined
    track.end()
  }
  function accumulate(camera: T.PerspectiveCamera, cockpit: boolean,
    pass: (m: T.ShaderMaterial, target: T.WebGLRenderTarget) => void) {
    shader.uniforms.history.value = read.texture
    pass(shader, write)
    const swap = read
    read = write
    write = swap
    previous.multiplyMatrices(projection, camera.matrixWorldInverse)
    eye.copy(camera.position)
    rotation.copy(camera.quaternion)
    lastCockpit = cockpit
    fov = camera.fov
    return read.texture
  }
  function dispose() {
    end()
    track.dispose()
    read.dispose()
    write.dispose()
    shader.dispose()
  }
  return { resize, begin, end, accumulate, dispose, shared }
}
