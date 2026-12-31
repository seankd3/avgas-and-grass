import { drawnGround } from '../../sky/haze'
import { bilateral, depth } from './occlusion'

/**
 * The picture as the camera takes it. `once` samples the world a single time a pixel, and leaves it
 * encoded for display for the upscaler (fsr.ts) to enlarge and sharpen.
 */
export const cameraImage = (temporal: boolean, once = false) => (once ? '#include <tonemapping_pars_fragment>\n' : '') + /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D frame;
  uniform vec2 texel;
  ${temporal ? 'uniform vec2 jitter, outputTexel;' : ''}
  float luma(vec3 c) { return dot(c, vec3(.25,.625,.125)); }
  float speck(vec2 p) { vec3 h = fract(p.xyx * .1031); h += dot(h, h.yzx + 33.33); return fract((h.x + h.y) * h.z); }
` + depth + (temporal ? 'uniform sampler2D contact;\n' : bilateral) + /* glsl */ `
  uniform sampler2D closeBloom, wideBloom, wxSceneCloud, wxSkyCloud;
  uniform float sharpness, wxHasSceneCloud, wxMinBound, wxSnow;
  uniform vec2 wxSlabRel;
  uniform vec3 sunUV, wxViewY;
  uniform float aspect, shadeRecovery, burning, dark;
  uniform sampler2D flames;
  // Lift deep shade before the ACES toe. The
  // shoulder remains unchanged and zero radiance still maps to black.
  float shadeGain(float y, float recovery){
    float toe = .045 / (.045 + max(0., y));
    return 1. + recovery * toe * toe;
  }
  // Eyes in the dark see by their rods, which know no colour and take most from blue and green.
  // What is lit brightly enough, a lamp or a dial, keeps its own.
  vec3 byNight(vec3 c, float dark){
    float bright = max(c.r, max(c.g, c.b));
    float rods = dark * (1. - smoothstep(.03, .18, bright));
    return mix(c, dot(c, vec3(.12,.60,.28)) * vec3(.72,.98,1.45), .68 * rods);
  }
  // Cloud that hides the land hides its edges and its distance too. There, before every ridge alike,
  // take the cloud of the sky: it is settled everywhere, also where land has only just come into view.
  vec3 behindCloud(vec3 c, vec4 cloud, vec2 skyUV) {
    vec3 seen = c * cloud.a + cloud.rgb;
    if (cloud.a >= .2) return seen;
    vec4 sky = textureLod(wxSkyCloud, skyUV, 0.);
    return mix(seen, sky.rgb + sky.a * c, 1. - smoothstep(.02, .2, max(sky.a, cloud.a)));
  }
  // Where the drawn land dissolves into the sky it takes the sky's cloud, or its edge rules a line.
  vec3 atEdge(vec3 seen, vec3 c, vec2 skyUV, float z) {
    float edge = smoothstep(${(0.85 * drawnGround).toFixed(1)}, ${(0.95 * drawnGround).toFixed(1)}, z);
    if (edge <= 0.) return seen;
    vec4 sky = textureLod(wxSkyCloud, skyUV, 0.);
    return mix(seen, sky.rgb + sky.a * c, edge);
  }
  vec3 applySceneCloud(vec3 c, vec2 uv, vec2 skyUV, float z) {
    if (wxHasSceneCloud <= .5) return c;
    float skyCut = clipPlanes.y * .97;
    // The colour of an edge is gathered over several frames, its depth is only that of the last. One
    // that counts as sky may hold some bare land, which in thick cloud stands out black. Neither the
    // sky nor that land can be darker than the lit cloud before the land beside it. Texels of the sky hold none.
    if (z >= skyCut) {
      vec4 sky = textureLod(wxSkyCloud, skyUV, 0.);
      if (sky.a > .5) return c;
      ivec2 size = textureSize(wxSceneCloud, 0), middle = ivec2(floor(uv * vec2(size)));
      vec4 lit = vec4(0., 0., 0., 1.);
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec4 there = texelFetch(wxSceneCloud, clamp(middle + ivec2(x, y), ivec2(0), size - 1), 0);
        lit = vec4(max(lit.rgb, there.rgb), min(lit.a, there.a));
      }
      if (lit.g <= 0.) return c;
      // Cloud thick enough to hide both the sky and the land hides the edge between them.
      return mix(max(c, min(lit.rgb, sky.rgb)), sky.rgb + sky.a * c, 1. - smoothstep(.02, .3, max(sky.a, lit.a)));
    }
    if (z <= wxMinBound) return c;
    float worldY = wxViewY.x * uv.x + wxViewY.y * uv.y + wxViewY.z;
    float dy = z * worldY;
    // Clouds sink towards the horizon (wxDeckRay in fog.ts), so far land meets them lower down.
    float sunk = z / ${(0.6 * drawnGround).toFixed(1)};
    if (max(0., dy) + max(0., wxSlabRel.x) * sunk * sunk <= wxSlabRel.x || min(0., dy) >= wxSlabRel.y) return c;
    float swy = abs(worldY) < 1e-6 ? 1e-6 : worldY;
    vec2 zdt = wxSlabRel / swy;
    vec2 zBound = clamp(vec2(min(zdt.x, zdt.y), max(zdt.x, zdt.y)), 0., ${drawnGround.toExponential(6)});
    // Land past the clouds takes the scene's cloud too: the sky's holds all the haze to the horizon.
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
      return atEdge(behindCloud(c, textureLod(wxSceneCloud, uv, 0.), skyUV), c, skyUV, z);
    }
    float invTol = 1. / tol;
    float reject = 3.5 * tol;
    vec4 sum = vec4(0.);
    float wSum = 0.;
    if (z00 < skyCut && abs(z00 - z) < reject) {
      float dz = (z00 - z) * invTol;
      float w = (1. - f.x) * (1. - f.y) / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c00, 0) * w; wSum += w;
    }
    if (z10 < skyCut && abs(z10 - z) < reject) {
      float dz = (z10 - z) * invTol;
      float w = f.x * (1. - f.y) / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c10, 0) * w; wSum += w;
    }
    if (z01 < skyCut && abs(z01 - z) < reject) {
      float dz = (z01 - z) * invTol;
      float w = (1. - f.x) * f.y / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c01, 0) * w; wSum += w;
    }
    if (z11 < skyCut && abs(z11 - z) < reject) {
      float dz = (z11 - z) * invTol;
      float w = f.x * f.y / (1. + dz * dz);
      sum += texelFetch(wxSceneCloud, c11, 0) * w; wSum += w;
    }
    // A tip far nearer or further than all four still stands in the same air as the land about it.
    // Take that land's cloud for as much of the way through the slab as the tip stands at.
    if (wSum <= 1e-4) {
      for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
        ivec2 q = clamp(cell + ivec2(x, y), ivec2(0), qMax);
        float zq = textureLod(contact, (vec2(q) + .5) * stepQ, 0.).g;
        if (zq >= skyCut || zq <= zBound.x + 1.) continue;
        vec4 there = texelFetch(wxSceneCloud, q, 0);
        float share = clamp((z - zBound.x) / (zq - zBound.x), 0., 4.), left = pow(max(there.a, 1e-4), share);
        // Trust the same ridge first, or a cloud between two ridges is spread along the whole way.
        vec2 off = vec2(x, y) - f;
        float dz = (zq - z) * invTol, w = 1. / ((1. + dot(off, off)) * (1. + min(dz * dz, 99.)));
        sum += vec4(there.rgb * (there.a < .999 ? (1. - left) / (1. - there.a) : share), left) * w; wSum += w;
      }
    }
    // Thin 1-3 px peak tips whose half-res taps all miss fall back smoothly
    // to the sky cloud integral scaled by slab penetration instead of bare c.
    if (wSum <= 1e-4) {
      vec4 sky = textureLod(wxSkyCloud, skyUV, 0.);
      float frac = smoothstep(zBound.x, min(zBound.y, zBound.x + 1200.), z);
      return c * mix(1., sky.a, frac) + sky.rgb * frac;
    }
    return atEdge(behindCloud(c, sum / wSum, skyUV), c, skyUV, z);
  }
  // At an opaque snow horizon the reconstruction filter can mix sky
  // and terrain before the bilateral pass rejects all four depth taps.
  // Resolve both sides from the same unoccluded cloud integral instead.
  float whiteout(float snow, float z, float trans){
    return smoothstep(.7,1.,snow)*smoothstep(450.,900.,z)*(1.-smoothstep(.012,.035,trans));
  }
  vec3 atmosphere(vec3 c, vec2 uv, vec2 skyUV, float z){
    if(wxHasSceneCloud>.5 && wxSnow>.7 && z>450.){
      vec4 sky=textureLod(wxSkyCloud,skyUV,0.);
      float weight=whiteout(wxSnow,z,sky.a);
      // Close the small residual left by the stratus early exit.
      vec3 opaque=sky.rgb/max(.001,1.-sky.a);
      if(weight>=1.) return opaque;
      return mix(applySceneCloud(c,uv,skyUV,z),opaque,weight);
    }
    return applySceneCloud(c,uv,skyUV,z);
  }
  ${temporal ? /* glsl */ `
  vec3 sampleClouded(vec2 uv) {
    vec4 p = texture2D(frame, uv);
    return atmosphere(p.rgb, uv - jitter, uv, abs(p.a));
  }
  vec3 resolveImage(float strength) {
    vec4 pixel = texture2D(frame, vUv);
    vec3 c = atmosphere(pixel.rgb, vUv - jitter, vUv, abs(pixel.a));
    if (pixel.a < 0.) strength *= .45;
    vec3 n = sampleClouded(vUv + vec2(0., outputTexel.y));
    vec3 s = sampleClouded(vUv - vec2(0., outputTexel.y));
    vec3 e = sampleClouded(vUv + vec2(outputTexel.x, 0.));
    vec3 w = sampleClouded(vUv - vec2(outputTexel.x, 0.));
    vec3 lo = min(min(n, s), min(e, w)), hi = max(max(n, s), max(e, w));
    float contrast = luma(hi - lo) / (.02 + luma(hi));
    float gain = strength * mix(2.2, .5, contrast);
    vec3 range = .15 * (hi - lo);
    return max(vec3(0.), clamp(c + gain * (c - .25 * (n + s + e + w)), min(lo, c) - range, max(hi, c) + range));
  }
  ` : /* glsl */ `
  vec3 sampleClouded(vec2 uv) {
    vec3 c = textureLod(frame, uv, 0.).rgb;
    float z = distanceAt(uv);
    c *= 1. - obscurance(uv, z) * shaded(luma(c));
    return atmosphere(c, uv, uv, z);
  }
  ${once ? 'vec3 resolveImage(float sharpness) { return sampleClouded(vUv); }' : /* glsl */ `
  vec3 tap(vec2 offset) { return sampleClouded(vUv + offset * texel); }
  vec3 resolveImage(float sharpness) {
    vec3 c = tap(vec2(0.));
    vec3 n = tap(vec2(0.,1.)), s = tap(vec2(0.,-1.));
    vec3 e = tap(vec2(1.,0.)), w = tap(vec2(-1.,0.));
    vec3 lo = min(min(n,s),min(e,w)), hi = max(max(n,s),max(e,w));
    vec2 edge = vec2(luma(n-s), luma(w-e));
    #ifdef CAMERA_HDR
      edge /= .15 + luma(hi);
    #endif
    float power = dot(edge,edge);
    vec3 detail = c - .25 * (n+s+e+w);
    vec3 result;
    if (power > .0025) {
      vec2 along = edge * (.64 * inversesqrt(power + .0004));
      vec3 line = .5 * (tap(along) + tap(-along));
      float strong = smoothstep(.0025,.045,power);
      result = mix(c,line,.55*strong) + detail * (sharpness-.30*strong);
    } else {
      result = c + detail * sharpness;
    }
    #ifdef CAMERA_HDR
      // Fractional radial red/blue displacement from the same four taps.
      vec2 p = vUv * 2. - 1.;
      float r2 = dot(p,p);
      if (r2 > .45) {
        vec3 gradient = (e-w)*p.x + (n-s)*p.y;
        result += gradient * vec3(.055,0.,-.055) * smoothstep(.45,1.8,r2);
      }
    #endif
    return clamp(result,min(c,lo),max(c,hi));
  }`}
  `}
  #ifdef MOTION
    uniform mat4 previousClip;
    vec3 expose(vec3 c) {
      float d = texture2D(sceneDepth, ${temporal ? 'vUv-jitter' : 'vUv'}).r;
      vec4 last = previousClip * vec4(2. * vec3(vUv, d) - 1., 1.);
      vec2 velocity = (last.xy / max(.001,last.w) - (vUv*2.-1.)) * .5;
      // 72 degree shutter, limited to four source pixels either side.
      vec2 stepUV = velocity * min(.05, 2. / max(.001, length(velocity / texel)));
      return .2 * (c + sampleClouded(vUv+stepUV) + sampleClouded(vUv-stepUV)
                     + sampleClouded(vUv+2.*stepUV) + sampleClouded(vUv-2.*stepUV));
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
  // Four reads, each between two texels, that smooth a small map into round shapes. A plain read
  // shows the squares it is made of.
  vec3 smoothRead(sampler2D map, vec2 uv) {
    vec2 size = vec2(textureSize(map, 0)), p = uv * size - .5, f = fract(p), k = 1. - f;
    p -= f;
    vec2 w0 = k * k * k, w1 = 4. - 3. * f * f * (2. - f), w3 = f * f * f, w2 = 6. - w0 - w1 - w3;
    vec2 g0 = w0 + w1, g1 = w2 + w3, a = (p - .5 + w1 / g0) / size, b = (p + 1.5 + w3 / g1) / size;
    return (g0.y * (g0.x * textureLod(map, a, 0.).rgb + g1.x * textureLod(map, vec2(b.x, a.y), 0.).rgb)
          + g1.y * (g0.x * textureLod(map, vec2(a.x, b.y), 0.).rgb + g1.x * textureLod(map, b, 0.).rgb)) / 36.;
  }
  // Sunlight that scatters in the eye and on the pane, in the colour of the sun as it shows. It
  // washes over whatever stands beside the sun.
  vec3 glare() {
    if (sunUV.z <= 0.) return vec3(0.);
    vec2 p = vec2(aspect,1.) * (vUv-sunUV.xy);
    vec3 sun = texture2D(closeBloom,sunUV.xy).rgb;
    float energy = smoothstep(.09,.7,luma(sun));
    sun /= max(.001, max(sun.r, max(sun.g, sun.b)));
    vec2 pane = vec2(aspect,1.) * (vUv-.5);
    float veil = .023 + .055*dust(pane*39.) + .026*dust(pane*13.);
    float r2 = dot(p,p);
    return mix(sun, vec3(1.,.78,.48), .5) * (sunUV.z * energy * (veil / (1. + 14.*r2) + .16 / (1. + 260.*r2) + .05 / (1. + 40.*r2)));
  }
  void main() {
    vec3 c = resolveImage(sharpness);
    #ifdef MOTION
      c = expose(c);
    #endif
    if (burning > .5) {
      vec4 fire = texture2D(flames, vUv);
      c = c * (1. - fire.a) + fire.rgb;
    }
    vec2 sourceUV = ${temporal ? 'vUv-jitter' : 'vUv'};
    vec3 spill = mix(smoothRead(closeBloom,sourceUV), texture2D(wideBloom,sourceUV).rgb,.64);
    c += .095 * spill + glare();
    // Cool skylight in the shade, straw-coloured sun on the gravel. Retain
    // neutral whites and keep the grade out of the instrument paint.
    float y = luma(c);
    c = mix(vec3(y),c,mix(.98,1.09,smoothstep(.018,.24,y)));
    if (dark > 0.) c = byNight(c, dark);
    c *= shadeGain(y,shadeRecovery);
    // Falling snow has neither sun nor shade.
    c *= mix(mix(vec3(.93,.955,.99),vec3(1.075,1.02,.945),smoothstep(.05,.6,y)),vec3(1.),.85*wxSnow);
    vec2 r = vUv-.5;
    c *= 1. - .5 * dot(r,r) * dot(r,r);
    gl_FragColor = vec4(c,1.);
    ${once ? 'gl_FragColor = sRGBTransferOETF(vec4(ACESFilmicToneMapping(c), 1.));' : `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>`}
    // Smooth cloud changes by less than one step of the screen in many pixels. Hide the steps.
    gl_FragColor.rgb += (speck(gl_FragCoord.xy) + speck(gl_FragCoord.yx + 57.) - 1.) / 255.;
  }`
