// Edge-adaptive upscaling and contrast-adaptive sharpening of the finished picture, ported to GLSL
// ES 3.00 from AMD FidelityFX Super Resolution 1.0 (EASU and RCAS, ffx_fsr1.h). Changes from the
// original: taps are texel fetches, since WebGL2 has no gather, and the constants are plain uniforms.
//
// Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

/**
 * The usual way to finish the picture. It reads the world once a pixel where the older way read it
 * five to seven times and smoothed every edge a second time after multisampling. ?up=plain compares.
 */
export const fsrUpscale = typeof location === 'undefined' || new URLSearchParams(location.search).get('up') !== 'plain'

/** RCAS strength, exp2(−0.2 stops). */
export const SHARPNESS = 0.87
/** The same for a picture that was never enlarged. It has lost nothing, and more makes leaves sparkle. */
export const NATIVE_SHARPNESS = 0.45

/** GLSL of floats, tested as it stands. */
export const fsrMaths = /* glsl */ `
  // The windowed kernel at a squared distance: 1 in the middle, a negative lobe, nothing past clp.
  float easuWeight(float d2, float lob, float clp) {
    float d = min(d2, clp);
    float wB = .4 * d - 1.;
    float wA = lob * d - 1.;
    return (1.5625 * wB * wB - .5625) * wA * wA;
  }
  // How far the ring may be subtracted before one channel would leave 0 to 1, as a negative lobe.
  float rcasLobe(float low, float high) {
    float hitMin = low / max(4. * high, .00001);
    float hitMax = (1. - high) / min(4. * low - 4., -.00001);
    return max(-hitMin, hitMax);
  }`

/** `frame`, encoded for display and 0 to 1, to any larger size. Twelve taps. */
export const easu = /* glsl */ `
  uniform sampler2D frame;
  varying vec2 vUv;
  ${fsrMaths}
  float luma(vec3 c) { return .5 * (c.r + c.b) + c.g; }
  void turn(inout vec2 dir, inout float len, float w, float a, float b, float c, float d, float e) {
    float dc = d - c, cb = c - b, dx = d - b;
    dir.x += dx * w;
    float lx = clamp(abs(dx) / max(max(abs(dc), abs(cb)), 1e-5), 0., 1.);
    float ec = e - c, ca = c - a, dy = e - a;
    dir.y += dy * w;
    float ly = clamp(abs(dy) / max(max(abs(ec), abs(ca)), 1e-5), 0., 1.);
    len += (lx * lx + ly * ly) * w;
  }
  void tap(inout vec4 sum, vec2 off, vec2 dir, vec2 stretch, float lob, float clp, vec3 c) {
    vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * stretch;
    float w = easuWeight(dot(v, v), lob, clp);
    sum += vec4(c, 1.) * w;
  }
  void main() {
    ivec2 size = textureSize(frame, 0), last = size - 1;
    vec2 pp = vUv * vec2(size) - .5, fp = floor(pp);
    ivec2 o = ivec2(fp);
    pp -= fp;
    #define TAP(x, y) texelFetch(frame, clamp(o + ivec2(x, y), ivec2(0), last), 0).rgb
    vec3 b = TAP(0,-1), c = TAP(1,-1), e = TAP(-1,0), f = TAP(0,0), g = TAP(1,0), h = TAP(2,0);
    vec3 i = TAP(-1,1), j = TAP(0,1), k = TAP(1,1), l = TAP(2,1), n = TAP(0,2), q = TAP(1,2);
    float bL = luma(b), cL = luma(c), eL = luma(e), fL = luma(f), gL = luma(g), hL = luma(h);
    float iL = luma(i), jL = luma(j), kL = luma(k), lL = luma(l), nL = luma(n), qL = luma(q);
    vec2 dir = vec2(0.);
    float len = 0.;
    turn(dir, len, (1.-pp.x)*(1.-pp.y), bL, eL, fL, gL, jL);
    turn(dir, len, pp.x*(1.-pp.y), cL, fL, gL, hL, kL);
    turn(dir, len, (1.-pp.x)*pp.y, fL, iL, jL, kL, nL);
    turn(dir, len, pp.x*pp.y, gL, jL, kL, lL, qL);
    float r2 = dot(dir, dir);
    dir = r2 < 1./32768. ? vec2(1., 0.) : dir * inversesqrt(r2);
    len *= .5;
    len *= len;
    // Stretch the kernel along the edge, more the longer it is, and narrow it across.
    float reach = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
    vec2 stretch = vec2(1. + (reach - 1.) * len, 1. - .5 * len);
    float lob = .5 - .29 * len, clp = 1. / lob;
    vec3 lo = min(min(f, g), min(j, k)), hi = max(max(f, g), max(j, k));
    vec4 sum = vec4(0.);
    tap(sum, vec2(0.,-1.)-pp, dir, stretch, lob, clp, b);
    tap(sum, vec2(1.,-1.)-pp, dir, stretch, lob, clp, c);
    tap(sum, vec2(-1.,1.)-pp, dir, stretch, lob, clp, i);
    tap(sum, vec2(0.,1.)-pp, dir, stretch, lob, clp, j);
    tap(sum, -pp, dir, stretch, lob, clp, f);
    tap(sum, vec2(-1.,0.)-pp, dir, stretch, lob, clp, e);
    tap(sum, vec2(1.,1.)-pp, dir, stretch, lob, clp, k);
    tap(sum, vec2(2.,1.)-pp, dir, stretch, lob, clp, l);
    tap(sum, vec2(2.,0.)-pp, dir, stretch, lob, clp, h);
    tap(sum, vec2(1.,0.)-pp, dir, stretch, lob, clp, g);
    tap(sum, vec2(1.,2.)-pp, dir, stretch, lob, clp, q);
    tap(sum, vec2(0.,2.)-pp, dir, stretch, lob, clp, n);
    gl_FragColor = vec4(clamp(sum.rgb / sum.a, lo, hi), 1.);
  }`

/** Sharpen a picture already at its final size. Five taps. */
export const rcas = /* glsl */ `
  uniform sampler2D frame;
  uniform float sharpness;
  varying vec2 vUv;
  ${fsrMaths}
  void main() {
    ivec2 last = textureSize(frame, 0) - 1, o = clamp(ivec2(vUv * vec2(last + 1)), ivec2(0), last);
    #define TAP(x, y) texelFetch(frame, clamp(o + ivec2(x, y), ivec2(0), last), 0).rgb
    vec3 b = TAP(0,-1), d = TAP(-1,0), e = TAP(0,0), f = TAP(1,0), h = TAP(0,1);
    vec3 lo = min(min(b, d), min(f, h)), hi = max(max(b, d), max(f, h));
    float lobe = max(rcasLobe(lo.r, hi.r), max(rcasLobe(lo.g, hi.g), rcasLobe(lo.b, hi.b)));
    lobe = max(-.1875, min(lobe, 0.)) * sharpness;
    // A lone bright or dark speck is what makes far trees and grass sparkle. Lift those half as much.
    vec3 lumaOf = vec3(.5, 1., .5);
    float eL = dot(e, lumaOf), ringLow = dot(lo, lumaOf), ringHigh = dot(hi, lumaOf);
    float speck = abs(dot(b + d + f + h, .25 * lumaOf) - eL) / max(max(ringHigh, eL) - min(ringLow, eL), 1e-4);
    lobe *= 1. - .5 * min(speck, 1.);
    gl_FragColor = vec4((lobe * (b + d + f + h) + e) / (4. * lobe + 1.), 1.);
  }`
