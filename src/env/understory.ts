import { seat } from './close/seat'
import { bury, sunkSolid, sunkStone, trodLib, trodUniforms } from './snowCover'
import * as T from 'three'
import { cardTransmission, transmission } from './flora/transmission'
import { rockDetailLib, type PbrTerrain } from './pbrTerrain'
import { shadeSpan } from './shade'

/** How far each piece of the batch goes down into the snow, for its shadow too. Nonpositive U is solid, and near -1 stone by its span. */
export const brushDrop = `uv.x>0. ? depth : uv.x<-.5 && uv.x>-1.5 ? ${sunkStone('abs(uv.y)')} : ${sunkSolid()}`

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
    Object.assign(shader.uniforms, trodUniforms, { treeShade: { value: shadows } })
    shader.vertexShader =
      'uniform sampler2D treeShade; uniform vec3 wxSun; varying float coverFade, standShade; varying vec3 wPos; varying vec3 vNrm;\n' +
      cardTransmission + transmission + trodLib +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `
        #include <color_vertex>
        wPos = position;
        vNrm = normal;
        float d = distance(cameraPosition,position);
        coverFade = 1.-smoothstep(185.,285.,d);
        vec2 light = textureLod(treeShade,position.xz/${shadeSpan}.,0.).rg;
        // These unlit clusters have no live shadow receiver. Use the
        // overhead sky fraction in a cloudy gap and the cast beam in sun.
        float shade = mix(light.g,light.r,wxSolar);
        standShade = .32+.68*shade;
        vColor.rgb *= standShade;
        // Nonpositive U marks opaque surfaces. Only the raised
        // ends of the sprays catch the low sun.
        leafGlow = vec3(0.);
        if (uv.x>0.) {
          // Retire the two intersecting grass planes while the smaller
          // modelled blades and tussocks are fully resolved on foot.
          // Mid-range forest-floor tussocks (normal.y < 0.9) hand off from
          // sward at 14..24 m and fade smoothly out across 75..120 m.
          if (uv.x<.5) {
            if (normal.y<.9) coverFade = smoothstep(14.,24.,d)*(1.-smoothstep(75.,120.,d));
            else coverFade*=smoothstep(2.4,7.2,d);
          }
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
      ).replace('#include <begin_vertex>', `
        #include <begin_vertex>
        // The tip of a spray holds its height in the X of its normal.
        if(uv.x>0. && uv.y>.25) {
          float pressed = trodNear(position.xz,.3);
          if(pressed>0.) {
            vec2 way = trodWay(position.xz,vec2(1.,0.));
            transformed += pressed*normal.x*vec3(.6*way.x,-.88,.6*way.y);
          }
        }
      `)
    shader.fragmentShader = cardTransmission + rockDetailLib +
      `varying float coverFade, standShade; varying vec3 wPos; varying vec3 vNrm;
      vec3 solidFace = vec3(0.,1.,0.);
      float solidLight = .81;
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
          // Grass thins out at its foot. The stems of a bush go into the ground whole.
          float root = vMapUv.x>.5 ? 1. : smoothstep(.018,.105,vMapUv.y + (spray.g-.1)*.28);
          float tip = 1.-smoothstep(.446,.488,vMapUv.y);
          diffuseColor.a *= smoothstep(.06,.69,spray.a)*mix(.15,1.,root)
            *tip*(1.-smoothstep(.36,.452,edge));
          // A tall spray can reach across the lens with its root two
          // metres away. Thin only the leaves passing right by the eye.
          diffuseColor.a *= smoothstep(.48,1.18,length(wxRay));
        } else {
          vec3 geoFace = cross(dx,dy);
          geoFace *= inversesqrt(max(1e-24,dot(geoFace,geoFace)));
          float nLen = dot(vNrm,vNrm);
          vec3 face = nLen > 1e-4 ? vNrm * inversesqrt(nLen) : geoFace;
          if(!gl_FrontFacing) face = -face;
          float coarse = rockGrain(wPos * 1.4 + vec3(3.1,1.7,5.3));
          float fine = rockGrain(wPos * 5.5);
          float grain = .74 + .32 * coarse + .20 * (fine - .5);
          float wetFilm = 0., wetGloss = 28.;
          if(vMapUv.x<-.5){
            float film = max(wxHaze.z,1.-smoothstep(.15,.62,wPos.y+.14*(coarse-.5)));
            wetFilm = film;
            float dist = length(wxRay);
            float closeUp = 1.-smoothstep(25.,65.,dist);
            if(vMapUv.x > -1.5){
              // Sample the same fractured granite as the parent cliff.
              // Scale detail fade by stone span so large alpine ribs keep
              // rock relief out to 240 m instead of reverting to flat polygons.
              float roundness = vMapUv.y<0. ? 1. : 0.;
              wetGloss = mix(36., 72., roundness);
              float spanM = abs(vMapUv.y);
              float rockNear = 1.-smoothstep(25.+spanM*5., 65.+spanM*18., dist);
              if(rockNear>0.){
                vec3 planes = face*face;
                planes = trimWeights(planes*planes,.04);
                float scale = clamp(spanM*1.65,.58,3.2);
                vec3 bumps;
                vec2 mineral = triDetailPbr(wPos/scale,dx/scale,dy/scale,planes,bumps);
                bumps -= face * dot(face,bumps);
                face = normalize(face + bumps * rockNear * mix(.85,.38,roundness));
                float splits = clamp(.56+.48*mineral.x+1.25*mineral.y,.5,1.55);
                grain *= mix(1.,splits,rockNear);
                float lichen = smoothstep(.64,.82,coarse+.27*(fine-.5)+.18*(mineral.x-.5));
                diffuseColor.rgb *= mix(vec3(1.),vec3(.95,1.17,.61),
                  lichen*rockNear*max(0.,face.y)*(1.-roundness)*(1.-film));
                // Subtle damp dark-green moss/algae on cool shaded bank boulders.
                float dampMoss = smoothstep(1.35,.35,wPos.y)
                  * smoothstep(.52,.78,coarse+.22*(fine-.5))
                  * max(0.,face.y) * (1.-.4*roundness) * rockNear;
                diffuseColor.rgb = mix(
                  diffuseColor.rgb,
                  diffuseColor.rgb * vec3(.52,.78,.42) + vec3(.006,.014,.004),
                  dampMoss * (.35 + .35*film)
                );
              }
            } else if(closeUp>0.){
              // Multi-octave elongated longitudinal wood grain along trunk axis
              // (p.x) and circumferential arc length (p.y). Broken ends use the
              // 2D cross-section instead. Filter fine checks before they alias.
              wetGloss = 24.;
              bool endGrain = vMapUv.x < -17.;
              vec2 p = vec2(-vMapUv.x-(endGrain ? 20. : 2.),vMapUv.y);
              float radius = endGrain ? length(p) : p.y;
              float pixel = endGrain ? length(abs(du)+abs(dv)) : abs(du.y)+abs(dv.y);
              float grainLine = radius + .024*(coarse-.5) + .011*(fine-.5);
              if(endGrain){
                float fibre = rockGrain(vec3(p.x*18.,p.y*18.,coarse));
                float rings = sin(grainLine*420.+fibre*2.2);
                float detail = (fibre-.5)*.48 + .18*rings*(1.-smoothstep(.003,.009,pixel));
                float split = abs(dot(p,vec2(.77,.64))+.008*(fine-.5));
                detail -= .48*(1.-smoothstep(.002,.008,split))*smoothstep(.03,.14,radius);
                grain *= 1.+detail*closeUp*(1.-smoothstep(.008,.026,pixel));
              } else {
                float f1 = rockGrain(vec3(p.x*.9, grainLine*16., wPos.y*.65));
                float f2 = rockGrain(vec3(p.x*3.1, grainLine*48. + f1*1.1, 2.3));
                float f3 = rockGrain(vec3(p.x*8.5, grainLine*150. + f2*1.5, 5.7));
                float filterFine = 1.-smoothstep(.009,.028,pixel);
                float filterMed = 1.-smoothstep(.028,.085,pixel);
                // Threads of the wood itself, a millimetre or two across.
                float thread = rockGrain(vec3(p.x*21., grainLine*560. + f3*2., 9.1)) - .5;
                float filterThread = 1.-smoothstep(.0012,.004,pixel);
                // Drying splits it along the grain: long narrow cracks that start and stop.
                float seam = abs(rockGrain(vec3(p.x*1.6, grainLine*64. + f2*.5, 14.2)) - .5);
                float gape = smoothstep(.42,.75, rockGrain(vec3(p.x*2.3, grainLine*9., 21.7)));
                float crack = gape*(1.-smoothstep(.02,.11,seam)) * filterFine;
                float check = max((1.-smoothstep(.12,.30,f3)) * filterFine*.7, crack*1.1);
                float furrow = (1.-smoothstep(.18,.38,f2)) * filterMed;
                float fiber = ((f1-.5)*.54 + (f2-.5)*.46*filterMed + (f3-.5)*.30*filterFine + thread*.34*filterThread) - .48*check - .24*furrow;
                float barkPatch = smoothstep(.58,.82, f1*.62 + f2*.38 + .16*(coarse-.5));
                float bleached = smoothstep(.18,.78, f1*.7 + .42*max(0.,face.y));
                vec3 silver = vec3(1.18,1.16,1.14);
                vec3 cedar = vec3(1.04,.86,.68);
                vec3 barkTint = vec3(.52,.44,.38);
                vec3 woodTone = mix(mix(cedar,silver,bleached),barkTint,barkPatch*.64);
                diffuseColor.rgb *= mix(vec3(1.),woodTone,closeUp*filterMed);
                // Moss creeps along the back of a log in cushions.
                float tuft = rockGrain(vec3(p*46.,7.3)), frond = mix(.5,rockGrain(vec3(p*170.,4.1)),filterFine);
                float moss = smoothstep(.56,.62, .5*coarse+.3*fine+.3*(tuft-.5)+.14*(frond-.5)+.09) * smoothstep(.3,.8,face.y+.4*(tuft-.5)) * closeUp;
                diffuseColor.rgb = mix(diffuseColor.rgb, dot(diffuseColor.rgb,vec3(.4))*vec3(.62,.68,.26)*(.25+.7*tuft+.7*frond), moss);
                fiber *= 1.-.9*moss;
                grain *= max(.3, 1. + fiber * closeUp);
                // Fibrous circumferential normal perturbation along trunk grain.
                vec3 along = dx * du.x + dy * dv.x;
                vec3 circ = cross(face, along);
                float cl = dot(circ, circ);
                if(cl > 1e-10){
                  float bump = ((f2-.5)*.72 + (f3-.5)*.52*filterFine + thread*.5*filterThread - .80*check - .45*furrow) * closeUp * filterMed;
                  face = normalize(face + circ * (inversesqrt(cl) * bump * .58));
                }
              }
            }
            // Tree shade, cloud attenuation and sky colour are applied once
            // to the whole batch by the vertex and weather passes.
            float sky = .55+.26*face.y;
            float solar = .42+.21*face.y+.69*max(0.,dot(face,wxSun));
            float light = mix(sky,solar,clamp(wxSolar,0.,1.));
            grain *= light*(1.-.22*film);
            solidLight = light;
          }
          solidFace = face;
          diffuseColor.rgb *= mix(1.,grain,coverFade);
          // Dielectric wet-film sky Fresnel reflection + sun specular glint.
          if(wetFilm > .01 && coverFade > .01){
            vec3 viewDir = -wxRay * inversesqrt(max(1e-6,dot(wxRay,wxRay)));
            float nv = clamp(dot(face,viewDir),0.,1.);
            float g1 = 1.-nv;
            float g2 = g1*g1;
            float fres = (.022 + .42*g2*g2) * wetFilm * coverFade;
            vec3 skyRefl = mix(vec3(.24,.30,.38), vec3(.52,.60,.70), clamp(face.y*.5+.5,0.,1.));
            vec3 halfDir = wxSun + viewDir;
            halfDir *= inversesqrt(max(1e-6,dot(halfDir,halfDir)));
            float nh = max(1e-4,dot(face,halfDir));
            float sunHit = max(0.,dot(face,wxSun)) * smoothstep(0.,.12,wxSun.y);
            float spec = pow(nh, wetGloss) * (.18 + .55*clamp(wxSolar,0.,1.)) * sunHit * wetFilm * coverFade;
            diffuseColor.rgb = mix(diffuseColor.rgb, skyRefl, fres * .58) + vec3(1.05,1.0,.92) * spec;
          }
        }
        diffuseColor.a *= coverFade;
        if(diffuseColor.a < .07) discard;
      `,
      ).replace('#include <color_fragment>', `
        #include <color_fragment>
        if((wxLying.x>0. || wxSnow>0.) && vMapUv.x<=0.) {
          vec4 cap = wxCap(wPos,solidFace.y);
          // The weather pass has just shaded the wood and stone by this cloud.
          float lit = solidLight*standShade*mix(.45,1.,mix(cloud,1.,wxDeck.w));
          diffuseColor.rgb = mix(diffuseColor.rgb,cap.rgb*lit,cap.a);
        }
      `)
  }
  mat.userData.snowCap = 'vMapUv.x<=0.'
  return bury(seat(mat, 'transformed'), 'transformed', brushDrop)
}
