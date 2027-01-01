import * as T from 'three'
import { fine } from './erode'
import { rings } from './rings'

const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n))
const uv = (k: number) => `(p+${glsl((fine * rings[k].scale) / 2)})/${glsl(rings[k].reach)}`

/** The rings as every material sees them, one to a layer. src/env/close/index.ts fills them. */
export const closeUniforms: Record<string, T.IUniform> = {
  closeMap: { value: null as T.Texture | null },
  closeAmount: { value: rings.map(() => 0) },
  closeEye: { value: new T.Vector3() },
}

const each = (line: (k: number) => string) => rings.map((_, k) => line(k)).join('\n')

// Each ring gives its height, its slopes and how much loose rock lies on it.
export const closeLib = /* glsl */ `
  uniform highp sampler2DArray closeMap;
  uniform float closeAmount[${rings.length}];
  float closeShare(int k, float range){
    vec2 fade = ${rings.map((r, k) => (k < rings.length - 1 ? `k==${k} ? ` : '') + `vec2(${r.fade.map(glsl)})`).join(' : ')};
    return closeAmount[k]*(1.-smoothstep(fade.x,fade.y,range));
  }
`

/** How far the ground at p stands above the survey, seen from \`range\` away. */
export const closeLift = /* glsl */ `
  float closeLift(vec2 p, float range){
    // No finer than this ring of the mesh.
    float level = log2(max(range,1.)*.2), lift = 0., share;
    ${each(k => `share = closeShare(${k},range);
    if(share>0.) lift += share*textureLod(closeMap,vec3(${uv(k)},${k}.),max(0.,level-${2 * k}.)).r;`)}
    return lift;
  }
`

/**
 * Adds up what the rings say of the ground at \`p\`: \`closeAt\` takes its slopes
 * and loose rock, \`closeHollow\` how deep it lies below its surroundings and
 * \`closeSeen\` how much of any ring there is.
 */
export const closeSample = /* glsl */ `
  ${each(k => `{
    float share = closeShare(${k},dist);
    if(share>0.){
      vec3 at = vec3(${uv(k)},${k}.);
      vec4 g = textureGrad(closeMap,at,pDx/${glsl(rings[k].reach)},pDy/${glsl(rings[k].reach)});
      closeAt = vec3(closeAt.xy+share*g.gb,max(closeAt.z,share*g.a));
      closeHollow += share*${glsl([1, 0.3, 0.1][k])}*(textureLod(closeMap,at,3.5).r-g.r);
      closeSeen = max(closeSeen,share);
    }
  }`)}
`

/**
 * Stand whatever a material draws on the ground worked out nearby. \`root\` is
 * GLSL for the world position of its foot. A shadow is drawn from the sun, so a
 * depth material measures from the pilot's eye instead of from its own camera.
 * Something broad gives half its width in `span`, and settles toward the lowest ground under it.
 */
export function seat<M extends T.Material>(material: M, root: string, span?: string) {
  const before = material.onBeforeCompile
  const key = material.customProgramCacheKey
  const eye = material instanceof T.MeshDepthMaterial ? 'closeEye' : 'cameraPosition'
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    Object.assign(shader.uniforms, closeUniforms)
    shader.vertexShader = 'uniform vec3 closeEye;\n' + closeLib + closeLift + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      vec3 foot = ${root};
      float footRange = distance(${eye},foot), footLift = closeLift(foot.xz,footRange);
      ${span ? `float footSpan = ${span};
      if(footSpan>.2 && footRange<160.) {
        float least = footLift;
        for(int k=0;k<4;k++) least = min(least,closeLift(foot.xz+footSpan*(k<2 ? vec2(float(2*k-1),0.) : vec2(0.,float(2*k-5))),footRange));
        footLift = mix(footLift,least,.85);
      }` : ''}
      mvPosition += viewMatrix*vec4(0.,footLift,0.,0.);
      gl_Position = projectionMatrix*mvPosition;
    `)
  }
  material.customProgramCacheKey = function () { return key.call(this) + '|seat' + (span ?? '') }
  return material
}
