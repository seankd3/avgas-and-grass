import { sharpen } from './temporal'
import { reconstruct } from '../upscale'
import { bilateral, depth } from './occlusion'

export const cameraImage = (temporal: boolean) => (temporal ? sharpen : reconstruct) + depth + (temporal ? '' : bilateral) + /* glsl */ `
  uniform sampler2D closeBloom, wideBloom;
  uniform float sharpness;
  uniform vec3 sunUV;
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
  void main() {
    vec3 c = resolveImage(sharpness);
    #ifdef MOTION
      c = expose(c);
    #endif
    vec2 sourceUV = ${temporal ? 'vUv-jitter' : 'vUv'};
    ${temporal ? '' : 'c *= 1. - obscurance(sourceUV, distanceAt(sourceUV));'}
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
