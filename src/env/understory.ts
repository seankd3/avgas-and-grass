import * as T from 'three'
import { cardTransmission, transmission } from './flora/transmission'
import { rockDetailLib, type PbrTerrain } from './pbrTerrain'
import { shadeSpan } from './shade'

// Low brush, snag debris and rocks share one static batch per 128 m plot.
// The parent remains resident as the finer ground under it subdivides.
export function understory(branches: T.Texture, shadows: T.Texture, relief: PbrTerrain['normal']) {
  const mat = new T.MeshBasicMaterial({
    map: branches,
    vertexColors: true,
    side: T.DoubleSide,
    alphaToCoverage: true,
  })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.pbrNormal = relief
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
        vec2 light = textureLod(treeShade,position.xz/${shadeSpan}.,0.).rg;
        // These unlit clusters have no live shadow receiver. Use the
        // overhead sky fraction in a cloudy gap and the cast beam in sun.
        float shade = mix(light.g,light.r,wxSolar);
        vColor.rgb *= .32+.68*shade;
        // Nonpositive U marks opaque surfaces. Only the raised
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
        if(uv.x>0. && uv.y>.25) {
          float sunCos = dot(position-cameraPosition,wxSun)/max(.001,d);
          float through = leafTransmission(wxSun.y,sunCos)*smoothstep(0.,.12,wxSun.y);
          leafGlow = vec3(.89,.68,.31)*through*light.r;
        }
      `,
      )
    shader.fragmentShader = cardTransmission + rockDetailLib +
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
        // Use the camera-relative ray for derivatives. World coordinates
        // lose millimetres of precision near the edge of the survey.
        vec3 dx = dFdx(wxRay), dy = dFdy(wxRay);
        vec2 du = dFdx(vMapUv), dv = dFdy(vMapUv);
        vec2 footprint = (abs(du)+abs(dv)) * vec2(textureSize(map,0));
        if(vMapUv.x>0.) {
          vec4 spray = textureGrad(map,vec2(vMapUv.x,min(.49,vMapUv.y)),du,dv);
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
          // A tall spray can reach across the lens with its root two
          // metres away. Thin only the leaves passing right by the eye.
          diffuseColor.a *= smoothstep(.48,1.18,length(wxRay));
        } else {
          vec3 face = cross(dx,dy);
          face *= inversesqrt(max(1e-24,dot(face,face)));
          float coarse = rockGrain(wPos * 1.4 + vec3(3.1,1.7,5.3));
          float fine = rockGrain(wPos * 5.5);
          float grain = .74 + .32 * coarse + .20 * (fine - .5);
          if(vMapUv.x<-.5){
            float film = max(wxHaze.z,1.-smoothstep(.15,.62,wPos.y+.14*(coarse-.5)));
            float closeUp = 1.-smoothstep(25.,65.,length(wxRay));
            if(vMapUv.x > -1.5){
              // Sample the same fractured granite as the parent cliff.
              // Small rolled pebbles carry finer, less angular relief.
              float roundness = vMapUv.y<0. ? 1. : 0.;
              if(closeUp>0.){
                vec3 planes = face*face;
                planes = trimWeights(planes*planes,.04);
                float scale = clamp(abs(vMapUv.y)*1.65,.58,2.3);
                vec3 bumps;
                vec2 mineral = triDetailPbr(wPos/scale,dx/scale,dy/scale,planes,bumps);
                bumps -= face * dot(face,bumps);
                face = normalize(face + bumps * closeUp * mix(.92,.45,roundness));
                float splits = clamp(.54+.50*mineral.x+1.35*mineral.y,.48,1.6);
                grain *= mix(1.,splits,closeUp);
                float lichen = smoothstep(.66,.83,coarse+.27*(fine-.5)+.18*(mineral.x-.5));
                diffuseColor.rgb *= mix(vec3(1.),vec3(.95,1.17,.61),
                  lichen*closeUp*max(0.,face.y)*(1.-roundness)*(1.-film));
              }
            } else if(closeUp>0.){
              // Bark follows each trunk's local axis. Broken ends use the
              // cross-section instead. Filter fine checks before they alias.
              bool endGrain = vMapUv.x < -17.;
              vec2 p = vec2(-vMapUv.x-(endGrain ? 20. : 2.),vMapUv.y);
              float radius = endGrain ? length(p) : p.y;
              float pixel = endGrain ? length(abs(du)+abs(dv)) : abs(du.y)+abs(dv.y);
              float grainLine = radius+.018*(fine-.5)+.038*(coarse-.5);
              float fibre = rockGrain(vec3(p.x*3.7,grainLine*63.,coarse));
              float check = 1.-smoothstep(.18,.38,fibre);
              float rings = sin(grainLine*435.+fibre*2.);
              float detail = (fibre-.5)*.65-.35*check;
              detail += (endGrain ? .16 : .045)*rings*(1.-smoothstep(.003,.008,pixel));
              // Remnants peel away along the grain. Cross-cut splinters
              // carry radial checks instead of the dark bark patches.
              if(endGrain){
                float split = abs(dot(p,vec2(.77,.64))+.008*(fine-.5));
                detail -= .5*(1.-smoothstep(.002,.007,split))*smoothstep(.03,.14,radius);
              } else {
                float peel = rockGrain(vec3(p.x*1.8,grainLine*15.,fine*2.));
                float weathered = smoothstep(.42,.63,peel+.27*(fibre-.5));
                diffuseColor.rgb *= mix(vec3(1.),mix(vec3(.58,.49,.44),vec3(1.27,1.24,1.16),weathered),
                  closeUp*(1.-smoothstep(.014,.048,pixel)));
              }
              grain *= 1.+detail*closeUp*(1.-smoothstep(.008,.024,pixel));
            }
            // Tree shade, cloud attenuation and sky colour are applied once
            // to the whole batch by the vertex and weather passes.
            float sky = .55+.26*face.y;
            float solar = .42+.21*face.y+.69*max(0.,dot(face,wxSun));
            float light = mix(sky,solar,clamp(wxSolar,0.,1.));
            grain *= light*(1.-.28*film);
          }
          diffuseColor.rgb *= mix(1.,grain,coverFade);
        }
        diffuseColor.a *= coverFade;
        if(diffuseColor.a < .07) discard;
      `,
      )
  }
  return mat
}
