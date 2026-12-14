import { sharpen } from './temporal'
import { reconstruct } from '../upscale'
import { bilateral, depth } from './occlusion'

export const cameraImage = (temporal: boolean) => (temporal ? sharpen : reconstruct) + depth + (temporal ? 'uniform sampler2D contact;\n' : bilateral) + /* glsl */ `
  uniform sampler2D closeBloom, wideBloom, wxSceneCloud;
  uniform float sharpness, wxHasSceneCloud, wxMinBound;
  uniform vec2 wxSlabRel;
  uniform vec3 sunUV, wxViewY;
  uniform vec4 frustum;
  uniform float aspect;
  #ifdef MOTION
    uniform mat4 previousClip;
    vec3 expose(vec3 c) {
      float d = texture2D(sceneDepth, ${temporal ? 'vUv-jitter' : 'vUv'}).r;
      vec4 last = previousClip * vec4(2. * vec3(vUv, d) - 1., 1.);
      vec2 velocity = (last.xy / max(.001,last.w) - (vUv*2.-1.)) * .5;
      // 72 degree shutter, limited to four source pixels either side.
      vec2 stepUV = velocity * min(.05, 2. / max(.001, length(velocity / texel)));
      return .2 * (c + texture2D(frame,vUv+stepUV).rgb + texture2D(frame,vUv-stepUV).rgb
                     + texture2D(frame,vUv+2.*stepUV).rgb + texture2D(frame,vUv-2.*stepUV).rgb);
    }
  #endif

  // Soft dust circles fixed on the pane. Use the radiance actually visible at
  // the solar disc so terrain and heavy cloud can extinguish the glare.
  float dust(vec2 p) {
    vec2 cell = floor(p);
    vec3 h = fract(cell.xyx * vec3(.1031,.1030,.0973));
    h += dot(h,h.yzx + 33.33);
    h = fract((h.xxy+h.yzz)*h.zyx);
    vec2 r = fract(p) - (.25 + .5*h.xy);
    return h.z * h.z * (1. - smoothstep(.001,.045,dot(r,r)));
  }
  vec3 glare() {
    if (sunUV.z <= 0.) return vec3(0.);
    vec2 p = vec2(aspect,1.) * (vUv-sunUV.xy);
    float energy = smoothstep(.09,.7,luma(texture2D(closeBloom,sunUV.xy).rgb));
    vec2 pane = vec2(aspect,1.) * (vUv-.5);
    float veil = .023 + .055*dust(pane*39.) + .026*dust(pane*13.);
    return vec3(1.,.78,.48) * (sunUV.z * energy * veil / (1. + 14.*dot(p,p)));
  }
  vec3 applySceneCloud(vec3 c, vec2 uv, float z) {
    if (wxHasSceneCloud <= .5 || z >= 16500. || z <= wxMinBound) return c;
    vec3 viewRay = vec3(uv * frustum.xy + frustum.zw, -1.);
    float rayLen = length(viewRay);
    float dy = (wxViewY.x * uv.x + wxViewY.y * uv.y + wxViewY.z) / rayLen;
    float limit = z * rayLen;
    float sdy = abs(dy) < 1e-6 ? 1e-6 : dy;
    vec2 dt = wxSlabRel / sdy;
    vec2 bound = clamp(vec2(min(dt.x, dt.y), max(dt.x, dt.y)), 0., 17000.);
    if (min(limit, bound.y) <= bound.x) return c;
    vec2 qSize = vec2(textureSize(wxSceneCloud, 0));
    vec2 px = uv * qSize - .5, f = fract(px);
    vec2 b = (floor(px) + .5) / qSize;
    vec2 stepQ = 1. / qSize;
    vec4 sum = vec4(0.);
    float wSum = 0.;
    vec2 offs[4] = vec2[4](vec2(0., 0.), vec2(stepQ.x, 0.), vec2(0., stepQ.y), stepQ);
    float bw[4] = float[4]((1. - f.x) * (1. - f.y), f.x * (1. - f.y), (1. - f.x) * f.y, f.x * f.y);
    for (int i = 0; i < 4; i++) {
      vec2 qUv = clamp(b + offs[i], .5 * stepQ, 1. - .5 * stepQ);
      float qz = texture2D(contact, qUv).g;
      if (qz < 16500.) {
        float dz = (qz - z) / (.08 * z + 12.);
        float w = bw[i] / (1. + dz * dz);
        sum += texture2D(wxSceneCloud, qUv) * w;
        wSum += w;
      }
    }
    if (wSum <= 1e-4) return c;
    vec4 sc = sum / wSum;
    return c * sc.a + sc.rgb;
  }
  void main() {
    vec3 c = resolveImage(sharpness);
    #ifdef MOTION
      c = expose(c);
    #endif
    vec2 sourceUV = ${temporal ? 'vUv-jitter' : 'vUv'};
    float z = distanceAt(sourceUV);
    ${temporal ? '' : 'c *= 1. - obscurance(sourceUV, z);'}
    c = applySceneCloud(c, sourceUV, z);
    vec3 spill = mix(texture2D(closeBloom,sourceUV).rgb, texture2D(wideBloom,sourceUV).rgb,.64);
    c += .095 * spill + glare();
    // Cool skylight in the shade, straw-coloured sun on the gravel. Retain
    // neutral whites and keep the grade out of the instrument paint.
    float y = luma(c);
    c = mix(vec3(y),c,1.025);
    c *= mix(vec3(.904,.942,.997),vec3(1.055,1.017,.975),smoothstep(.06,.54,y));
    vec2 r = vUv-.5;
    c *= 1. - .62 * dot(r,r) * dot(r,r);
    gl_FragColor = vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`
