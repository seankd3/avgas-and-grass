import { sharpen } from './temporal'
import { reconstruct } from '../upscale'
import { bilateral, depth } from './occlusion'

export const cameraImage = (temporal: boolean) => (temporal ? sharpen : reconstruct) + depth + (temporal ? 'uniform sampler2D contact;\n' : bilateral) + /* glsl */ `
  uniform sampler2D closeBloom, wideBloom, wxSceneCloud, wxSkyCloud;
  uniform float sharpness, cockpitMask, wxHasSceneCloud, wxMinBound, wxSnow;
  uniform vec2 wxSlabRel;
  uniform vec3 sunUV, wxViewY;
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
    float skyCut = clipPlanes.y * .97;
    if (wxHasSceneCloud <= .5 || z >= skyCut || z <= wxMinBound) return c;
    float dy = z * (wxViewY.x * uv.x + wxViewY.y * uv.y + wxViewY.z);
    if (max(0., dy) <= wxSlabRel.x || min(0., dy) >= wxSlabRel.y) return c;
    ivec2 qSizeI = textureSize(wxSceneCloud, 0);
    vec2 qSize = vec2(qSizeI);
    vec2 px = uv * qSize - .5, f = fract(px);
    ivec2 cell = ivec2(floor(px));
    ivec2 qMax = qSizeI - 1;
    ivec2 c00 = clamp(cell, ivec2(0), qMax);
    ivec2 c10 = clamp(cell + ivec2(1, 0), ivec2(0), qMax);
    ivec2 c01 = clamp(cell + ivec2(0, 1), ivec2(0), qMax);
    ivec2 c11 = clamp(cell + ivec2(1, 1), ivec2(0), qMax);
    vec2 stepQ = 1. / qSize;
    float z00 = textureLod(contact, (vec2(c00) + .5) * stepQ, 0.).g;
    float z10 = textureLod(contact, (vec2(c10) + .5) * stepQ, 0.).g;
    float z01 = textureLod(contact, (vec2(c01) + .5) * stepQ, 0.).g;
    float z11 = textureLod(contact, (vec2(c11) + .5) * stepQ, 0.).g;
    float tol = .08 * z + 12.;
    float zMax = max(max(z00, z10), max(z01, z11));
    float dMax = max(max(abs(z00 - z), abs(z10 - z)), max(abs(z01 - z), abs(z11 - z)));
    // On smooth terrain interiors all four bilateral weights are ~1, so one
    // hardware bilinear tap replaces four RGBA16F fetches.
    if (zMax < skyCut && dMax < .25 * tol) {
      vec4 sc = textureLod(wxSceneCloud, uv, 0.);
      return c * sc.a + sc.rgb;
    }
    float invTol = 1. / tol;
    vec4 sum = vec4(0.);
    float wSum = 0.;
    if (z00 < skyCut) {
      float dz = (z00 - z) * invTol;
      float w = (1. - f.x) * (1. - f.y) / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c00, 0) * w; wSum += w;
    }
    if (z10 < skyCut) {
      float dz = (z10 - z) * invTol;
      float w = f.x * (1. - f.y) / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c10, 0) * w; wSum += w;
    }
    if (z01 < skyCut) {
      float dz = (z01 - z) * invTol;
      float w = (1. - f.x) * f.y / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c01, 0) * w; wSum += w;
    }
    if (z11 < skyCut) {
      float dz = (z11 - z) * invTol;
      float w = f.x * f.y / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c11, 0) * w; wSum += w;
    }
    if (wSum <= 1e-4) return c;
    vec4 sc = sum / wSum;
    return c * sc.a + sc.rgb;
  }
  // At an opaque snow horizon the reconstruction filter can mix sky
  // and terrain before the bilateral pass rejects all four depth taps.
  // Resolve both sides from the same unoccluded cloud integral instead.
  float whiteout(float snow, float z, float trans){
    return smoothstep(.7,1.,snow)*smoothstep(450.,900.,z)*(1.-smoothstep(.012,.035,trans));
  }
  vec3 atmosphere(vec3 c, vec2 uv, float z){
    if(wxHasSceneCloud>.5 && wxSnow>.7 && z>450.){
      vec4 sky=textureLod(wxSkyCloud,uv,0.);
      float weight=whiteout(wxSnow,z,sky.a);
      // Close the small residual left by the stratus early exit.
      vec3 opaque=sky.rgb/max(.001,1.-sky.a);
      if(weight>=1.) return opaque;
      return mix(applySceneCloud(c,uv,z),opaque,weight);
    }
    return applySceneCloud(c,uv,z);
  }
  void main() {
    vec2 sourceUV = ${temporal ? 'vUv-jitter' : 'vUv'};
    ${temporal
      ? 'float z = distanceAt(sourceUV);'
      : `ivec2 depthMax = textureSize(sceneDepth, 0) - 1;
    ivec2 depthPx = clamp(ivec2(gl_FragCoord.xy), ivec2(0), depthMax);
    float rawDepth = texelFetch(sceneDepth, depthPx, 0).r;
    if (cockpitMask > .5 && rawDepth <= .0001) discard;
    float z = clipPlanes.x / mix(1., clipPlanes.x / clipPlanes.y, rawDepth);`}
    vec3 c = resolveImage(sharpness);
    #ifdef MOTION
      c = expose(c);
    #endif
    ${temporal ? '' : 'c *= 1. - obscurance(sourceUV, z);'}
    c = atmosphere(c, sourceUV, z);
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
