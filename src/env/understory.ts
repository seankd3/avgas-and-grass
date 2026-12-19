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
        // ends of the sprays catch the low sun.
        leafGlow = vec3(0.);
        if (uv.x>0.) {
          // Retire the two intersecting grass planes while the smaller
          // modelled blades and tussocks are fully resolved on foot.
          if (uv.x<.5) coverFade*=smoothstep(2.4,7.2,d);
          // The base stays put. Vary the sampled tip height and autumn
          // colour at each end, independently of the batch ordering.
          float ripeness=.5+.5*sin(dot(position.xz,vec2(1.29,.71)));
          vColor.rgb*=mix(vec3(.64,.81,.73),vec3(1.05,.88,.71),ripeness);
          if (uv.y>.25) vMapUv.y*=1.13+.13*sin(dot(position.xz,vec2(-1.42,2.18)));
        }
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
        vec4 spray = texture2D(map,vec2(vMapUv.x,min(.49,vMapUv.y)));
        vec2 footprint = fwidth(vMapUv) * vec2(textureSize(map,0));
        if(vMapUv.x>0.) {
          // A minified spray averages leaf colour with transparent black.
          // Recover the lost light only when the footprint covers several
          // texels. Keep individual straight-alpha leaf edges unchanged.
          float filtered = smoothstep(1.,6.,max(footprint.x,footprint.y));
          diffuseColor.rgb *= spray.rgb / mix(1.,max(.38,spray.a),filtered);
          float edge = abs(fract(vMapUv.x*4.)-.5);
          float root = smoothstep(.018,.105,vMapUv.y + (spray.g-.1)*.28);
          float tip = 1.-smoothstep(.446,.488,vMapUv.y);
          diffuseColor.a *= smoothstep(.06,.69,spray.a)*mix(.15,1.,root)
            *tip*(1.-smoothstep(.36,.452,edge));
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
