import * as T from 'three'
import { crownAtlas } from './canopy'
import { stream } from './tiles'
import { sunlight } from './weather'
export { canopy } from './canopy'

export const shadowBounds = new T.Vector4(0, -1200, 3584, 6144)

export function terrain(
  scene: T.Scene,
  field: T.Texture,
  shadows: T.Texture,
  atlas: T.Texture,
  attachWater: (tile: T.Mesh) => void,
) {
  const material = new T.MeshLambertMaterial()
  const crowns = crownAtlas()
  function release() {
    material.removeEventListener('dispose', release)
    crowns.dispose()
  }
  material.addEventListener('dispose', release)
  material.onBeforeCompile = (shader) => {
    shader.uniforms.crowns = { value: crowns }
    shader.uniforms.field = { value: field }
    shader.uniforms.shadows = { value: shadows }
    shader.uniforms.shadowBounds = { value: shadowBounds }
    shader.uniforms.sunDir = { value: sunlight }
    const varyings =
      'varying vec3 species; varying vec4 aerial; varying vec3 ground, up; varying vec4 land, strip;\n'
    shader.vertexShader =
      'uniform vec3 sunDir; attribute vec3 grove; attribute vec4 biome, airfield;\n' +
      varyings +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        species = grove;
        vec3 ray = position-cameraPosition;
        float range = max(.01,length(ray));
        ray /= range;
        // Match the sky dome's warm sunward horizon and blue upper sky.
        float mu = max(0.,dot(ray,sunDir));
        vec3 horizon = mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
        vec3 sky = mix(vec3(.036,.145,.34),vec3(.29,.54,.79),exp(-2.9*max(ray.y,0.)));
        vec3 air = mix(sky,horizon,exp(-7.2*max(ray.y,0.)))+vec3(1.,.65,.32)*.34*pow(mu,7.);
        float haze = 1.-exp(-range*.000099*exp(-max(position.y,0.)*.00042));
        aerial = vec4(mix(vec3(.157,.227,.323),air,smoothstep(4000.,13000.,range)),
                      max(haze,smoothstep(12000.,15000.,range)));
        float distant = smoothstep(830.,1650.,range);
        transformed.y += distant * biome.z * 10.;
        ground = position;
        up = normal;
        land = biome;
        strip = airfield;
      `,
      )
    shader.fragmentShader =
      varyings +
      `
      uniform sampler2D field, shadows, crowns;
      uniform vec4 shadowBounds;
    ` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
        vec2 p = ground.xz;
        float dist = length(vViewPosition);
        vec3 axis = normalize(up);
        float slope = axis.y;
        vec2 st = p + vec2(.38,-.69)*ground.y;
        vec4 broad = texture2D(field,st/1610.);
        vec4 rough = texture2D(field,st/171.);
        vec4 grain = vec4(.5), grit = vec4(.5);
        if(dist<850.) grain = mix(texture2D(field,p/12.,-.65),grain,smoothstep(410.,850.,dist));
        if(dist<260.) grit = mix(texture2D(field,p/3.3,-.7),grit,smoothstep(135.,260.,dist));
        float m = (broad.b-.5)*1.5 + rough.b-.5 + (grain.b-.5)*.52;
        float h = ground.y + 165.*m;
        float wet = 1.-smoothstep(.0,1.6,ground.y+.35*m);
        float shore = (1.-smoothstep(10.,39.,land.x+m*19.))*(1.-smoothstep(4.,15.,ground.y));
        vec3 moss = mix(vec3(.048,.071,.027),vec3(.27,.214,.071),smoothstep(-.34,.38,m));
        float heath = smoothstep(.47,.67,broad.b+.55*(rough.b-.5));
        moss = mix(moss,vec3(.245,.083,.038),heath*.52);
        // Projected branch tips rise out of dark gaps as the corresponding
        // impostors dissolve. Keep a trace of the same shade under near trees.
        if(land.z>.0 || species.y>.0){
          float cover = smoothstep(.02,.59,land.z);
          float forestLOD = smoothstep(720.,1440.,dist);
          vec4 tips = texture2D(crowns, (p+12.*(rough.rg-.5))/251.);
          vec4 clump = texture2D(crowns, (p.yx+21.*broad.rg)/739.);
          float needles = .32 + tips.r*.98+tips.b*.39 + clump.r*.45;
          float occlusion = 1.-.63*tips.g*(1.-tips.a)-.39*clump.g;
          float burn = species.y * smoothstep(.1,.38,land.z+.18);
          moss = mix(moss,vec3(.061,.041,.029),burn*.85);
          vec3 spruce = mix(vec3(.023,.044,.027),vec3(.108,.135,.069),rough.b);
          vec3 birch = vec3(.375,.217,.043) * (.48 + .78*rough.b);
          vec3 tree = mix(spruce,birch,species.x*.82)*needles*occlusion;
          float shadow = cover * mix(.64,.91,forestLOD);
          moss *= 1.-shadow*(.29+.39*clump.g);
          moss = mix(moss,tree,cover*mix(.21,.94,forestLOD)*(.73+.27*tips.a));
        }
        float seams = texture2D(field, p/vec2(155.,490.) + broad.rg*.22).b;
        vec3 stones = mix(vec3(.128,.119,.107),vec3(.38,.336,.273),rough.b+.52*(seams-.5));
        vec3 soil = mix(moss,stones,shore);
        float rock = max(1.-smoothstep(.68,.91,slope+m*.19),smoothstep(265.,600.,h));
        float snow = 0.;
        vec3 fracture = vec3(0.);
        if(rock>0.){
          // World-space facets. The field has eight principal features per
          // repeat: ~27 m blocks on the faces and ~12 m beds dipping east.
          vec3 w = axis*axis;
          w *= w;
          w /= dot(w,vec3(1.));
          vec4 yz = texture2D(field,ground.yz/216.);
          vec4 xy = texture2D(field,ground.xy/216.);
          vec4 xz = texture2D(field,p/216.);
          float blocks = dot(w,vec3(yz.b,xz.b,xy.b))-.5;
          vec2 bedding = vec2(dot(p,vec2(.74,-.57)),ground.y+.14*p.x-.05*p.y);
          vec4 beds = texture2D(field,bedding/vec2(580.,96.)+vec2(m*.09,broad.b*.38+blocks*.09));
          float ledge = smoothstep(.43,.59,beds.b+.28*blocks);
          float hollow = smoothstep(.02,.84,species.z);
          float chute = smoothstep(.49,.73,seams+.31*blocks+.14*hollow);
          float cliff = 1.-smoothstep(.59,.87,slope+.18*blocks);
          float talus = (1.-cliff)*(1.-smoothstep(.87,.99,slope));
          float weathering = smoothstep(.29,.73,broad.b+.48*blocks);
          vec3 stone = mix(vec3(.062,.072,.087),vec3(.245,.194,.143),weathering);
          stone *= (.60+.75*ledge+blocks*.88)*(1.-.34*cliff);
          stone = mix(stone,vec3(.26,.224,.182)*(.66+1.55*blocks+.48*ledge),talus*.71);
          float lichen = (1.-smoothstep(350.,775.,h))*(1.-cliff)*smoothstep(.42,.73,rough.b+blocks);
          stone = mix(stone,vec3(.147,.144,.063),lichen*.65);
          float drift = h+195.*m-165.*axis.z+138.*hollow+92.*chute-385.*(1.-slope);
          snow = smoothstep(839.,1000.,drift+140.*blocks-87.*ledge)
               * smoothstep(.53,.83,slope+.28*blocks-.08*ledge);
          vec3 icecap = vec3(.79,.859,.94)*(.93+.28*blocks+.12*ledge);
          stone = mix(stone,icecap,snow)*(1.-.47*hollow)*(1.-.32*chute*(1.-snow));
          soil = mix(soil,stone,rock);
          // Matte rock has no polished lobe. Coarse scree scatters more
          // broadly than compact rock or drifted snow.
          float roughness = .79+.15*talus+.06*weathering;
          fracture = vec3(0.,yz.rg-.5)*w.x+vec3(xz.r-.5,0.,xz.g-.5)*w.y+vec3(xy.rg-.5,0.)*w.z;
          fracture = fracture*roughness + vec3(beds.r-.5,beds.g-.5,rough.r-.5)*(.39+.45*cliff);
        }
        if(land.w>.01){
          vec2 glacial = vec2(p.x - 380.*sin((p.y+13200.)/1950.),p.y);
          float seam = texture2D(field,glacial/vec2(885.,109.)+rough.rg*.065).b;
          float cracks = smoothstep(.615,.78,seam)*smoothstep(.37,.57,rough.b);
          vec3 ice = mix(vec3(.71,.84,.91),vec3(.063,.203,.294),cracks);
          soil = mix(soil,ice,smoothstep(.21,.93,land.w));
        }
        float gravel = 1.-smoothstep(-1.,4.,land.y+6.*(grain.b-.5));
        soil = mix(soil,stones,gravel);
        if(strip.z>0.){
          float kind = floor(strip.w*.001);
          vec2 delta = abs(strip.xy);
          vec2 edge = delta - vec2(strip.z,strip.w-kind*1000.);
          float runway = 1.-smoothstep(-.5,1.65,max(edge.x,edge.y)+2.5*(grain.b-.5));
          float track = abs(delta.x-1.07+.15*(rough.b-.5));
          float wear = .23*(1.-smoothstep(.05,.28,track))+.13*(1.-smoothstep(.5,3.8,delta.x));
          vec3 surface = kind==2. ? vec3(.215,.198,.078) : kind==3. ? vec3(.39,.319,.21) :
            kind==4. ? vec3(.505,.661,.723) : kind==5. ? stones*1.34 : stones;
          soil = mix(soil,surface*(1.-wear),runway);
          gravel = max(gravel,runway);
          rock *= 1.-runway;
        }
        float detail = .98+(grain.b-.5)*.64+(grit.b-.5)*.56+(grit.a-.5)*.97+(grain.a-.5)*.73;
        detail += gravel*((rough.a-.5)*.31 + (grain.a-.5)*.33 - (grain.b-.5)*.45);
        vec2 shadowUV = (p-shadowBounds.xy)/shadowBounds.zw+.5;
        float shade = texture2D(shadows,clamp(shadowUV,0.,1.)).r;
        diffuseColor.rgb = soil * mix(max(.12,detail),1.,max(snow,land.w)*.78)
          * (1.-wet*.64) * (.12+.88*shade);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 relief = (rough.rg-.5)*.8 + (grain.rg-.5)*.54 + (grit.rg-.5)*.53;
        vec3 bump = mix(vec3(relief.x,0.,relief.y),fracture,rock);
        bump -= axis*dot(axis,bump);
        normal = normalize(normal+mat3(viewMatrix)*bump*mix(.56,1.58,rock)*(1.-.55*snow));
      `,
        )
        .replace('#include <fog_fragment>', '')
        .replace(
          '#include <opaque_fragment>',
          `
        outgoingLight = mix(outgoingLight,aerial.rgb,aerial.a);
        #include <opaque_fragment>
      `,
        )
  }
  return stream(scene, material, atlas, attachWater)
}
