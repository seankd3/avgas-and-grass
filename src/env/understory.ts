import * as T from 'three'
import { cardTransmission, transmission } from './flora/transmission'
import { shadeSpan } from './shade'

// Low brush, snag debris and rocks share one static batch per 128 m plot.
// The parent remains resident as the finer ground under it subdivides.
export function understory(branches: T.Texture, shadows: T.Texture) {
  const mat = new T.MeshBasicMaterial({
    map: branches,
    vertexColors: true,
    side: T.DoubleSide,
    alphaToCoverage: true,
  })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.treeShade = { value: shadows }
    shader.vertexShader =
      'uniform sampler2D treeShade; uniform vec3 wxSun; varying float coverFade; varying vec3 wPos;\n' +
      cardTransmission + transmission +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `
        #include <color_vertex>
        wPos = position;
        float d = distance(cameraPosition,position);
        coverFade = 1.-smoothstep(185.,285.,d);
        float shade = textureLod(treeShade,position.xz/${shadeSpan}.,0.).r;
        vColor.rgb *= .29+.71*shade;
        // UV zero is reserved for opaque rock and wood. Only the raised
        // ends of the crossed sprays catch the low sun.
        leafGlow = vec3(0.);
        if(uv.y>.25) {
          float sunCos = dot(position-cameraPosition,wxSun)/max(.001,d);
          float through = leafTransmission(wxSun.y,sunCos)*smoothstep(0.,.12,wxSun.y);
          leafGlow = vec3(.89,.68,.31)*through*shade;
        }
      `,
      )
    shader.fragmentShader = cardTransmission +
      `varying float coverFade; varying vec3 wPos;
      float rockGrain(vec3 p){
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        vec3 s = vec3(1., 57., 113.);
        float n = dot(i, s);
        vec4 a = fract(sin(n + vec4(0., 57., 113., 170.)) * 43758.5453);
        vec4 b = fract(sin(n + 1. + vec4(0., 57., 113., 170.)) * 43758.5453);
        vec4 m = mix(a, b, f.x);
        vec2 k = mix(m.xy, m.zw, f.y);
        return mix(k.x, k.y, f.z);
      }\n` +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec4 spray = texture2D(map,vMapUv);
        if(vMapUv.x>0.) {
          diffuseColor.rgb *= spray.rgb / max(.38,spray.a);
          // Break up the straight root edge where the card enters the soil.
          float blades = smoothstep(.015,.12, vMapUv.y + (spray.g - .13) * .32);
          diffuseColor.a *= smoothstep(.06,.69,spray.a)*mix(.23,1.,blades);
        } else {
          // Procedural granite mineral speckle and bark grain on close boulders/logs.
          float fine = rockGrain(wPos * 5.5);
          float coarse = rockGrain(wPos * 1.4 + vec3(3.1, 1.7, 5.3));
          float grain = .74 + .32 * coarse + .20 * (fine - .5);
          diffuseColor.rgb *= mix(1., grain, coverFade);
        }
        diffuseColor.a *= coverFade;
        if(diffuseColor.a < .07) discard;
      `,
      )
  }
  return mat
}
