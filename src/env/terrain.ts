import * as T from 'three'
import { crownAtlas } from './canopy'
import { stream } from './tiles'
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
    const varyings = 'varying vec2 species; varying vec3 ground, up; varying vec4 land, strip;\n'
    shader.vertexShader =
      'attribute vec2 grove; attribute vec4 biome, airfield;\n' +
      varyings +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        species = grove;
        float distant = smoothstep(830.,1650.,distance(position,cameraPosition));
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
        vec4 grain = texture2D(field,p/12.,-.65);
        vec4 grit = texture2D(field,p/3.3,-.7);
        float m = (broad.b-.5)*1.5 + rough.b-.5 + (grain.b-.5)*.52;
        float h = ground.y + 165.*m;
        float wet = 1.-smoothstep(.0,1.6,ground.y+.35*m);
        float shore = (1.-smoothstep(10.,39.,land.x+m*19.))*(1.-smoothstep(4.,15.,ground.y));
        vec3 moss = mix(vec3(.048,.071,.027),vec3(.27,.214,.071),smoothstep(-.34,.38,m));
        float heath = smoothstep(.47,.67,broad.b+.55*(rough.b-.5));
        moss = mix(moss,vec3(.245,.083,.038),heath*.52);
        // Projected branch tips rise out of dark gaps as the corresponding
        // impostors dissolve. Keep a trace of the same shade under near trees.
        float cover = smoothstep(.03,.68,land.z);
        float forestLOD = smoothstep(720.,1440.,dist);
        vec4 tips = texture2D(crowns, (p+12.*(rough.rg-.5))/251., -.56);
        vec4 clump = texture2D(crowns, (p.yx+21.*broad.rg)/739., -.6);
        float needles = .32 + tips.r*.98+tips.b*.39 + clump.r*.45;
        float occlusion = 1.-.63*tips.g*(1.-tips.a)-.39*clump.g;
        float burn = species.y * smoothstep(.1,.38,land.z+.18);
        moss = mix(moss,vec3(.061,.041,.029),burn*.85);
        vec3 spruce = mix(vec3(.023,.044,.027),vec3(.108,.135,.069),rough.b);
        vec3 birch = vec3(.375,.217,.043) * (.48 + .78*rough.b);
        vec3 tree = mix(spruce,birch,species.x*.82)*needles*occlusion;
        float shadow = cover * mix(.41,.91,forestLOD);
        moss *= 1.-shadow*(.29+.39*clump.g);
        moss = mix(moss,tree,cover*mix(.21,.94,forestLOD)*(.73+.27*tips.a));
        float seams = texture2D(field, p/vec2(155.,490.) + broad.rg*.22).b;
        vec3 stones = mix(vec3(.128,.119,.107),vec3(.38,.336,.273),rough.b+.52*(seams-.5));
        vec3 soil = mix(moss,stones,shore);
        float rock = max(1.-smoothstep(.64,.89,slope+m*.23),smoothstep(270.,670.,h));
        vec4 strata = texture2D(field,vec2((p.x+p.y)*.0016,ground.y*.006+m*.14+seams*.17));
        float beds = strata.b;
        float talus = smoothstep(.52,.83,slope)*(1.-smoothstep(.86,.98,slope));
        float gullies = texture2D(field,vec2(p.x-p.y,ground.y*1.3+p.x*.3)/vec2(280.,725.)+rough.rg*.07).b;
        vec3 scree = mix(vec3(.062,.068,.077),vec3(.297,.255,.207),smoothstep(-.35,.4,m+1.3*(beds-.5)));
        scree *= .78 + .33*talus + .69*(gullies-.4);
        soil = mix(soil,scree,rock);
        float snow = smoothstep(805.,1090.,h+305.*m+183.*(gullies-.5)-495.*(1.-slope)-180.*axis.z)
          * smoothstep(.43,.78,slope+m*.32);
        soil = mix(soil,vec3(.84,.901,.96),snow);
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
        vec3 bump = vec3(relief.x,0.,relief.y);
        if(slope<.97 && dist<2500.){
          vec3 weights = pow(abs(axis),vec3(4.));
          weights /= dot(weights,vec3(1.));
          vec2 yz = texture2D(field,ground.yz/22.).rg-.5;
          vec2 xy = texture2D(field,ground.xy/22.).rg-.5;
          vec3 tri = vec3(0.,yz)*weights.x+bump*weights.y+vec3(xy,0.)*weights.z;
          bump = mix(bump,tri,1.-smoothstep(1500.,2500.,dist));
        }
        vec3 fracture = vec3(strata.r-.5,strata.g-.5,rough.r-.5);
        bump = mix(bump,fracture*rock*.81,smoothstep(410.,3700.,dist));
        bump -= axis*dot(axis,bump);
        normal = normalize(normal+mat3(viewMatrix)*bump*mix(.56,1.58,rock)*(1.-.55*snow));
      `,
        )
        .replace(
          '#include <fog_fragment>',
          `
        float haze = 1.-exp(-dist*.00023*exp(-max(ground.y,0.)*.00048));
        vec3 air = mix(vec3(.50,.625,.749),vec3(.86,.817,.775),smoothstep(3900.,12100.,dist));
        gl_FragColor.rgb = mix(gl_FragColor.rgb,air,max(haze,smoothstep(12000.,15000.,dist)));
      `,
        )
  }
  return stream(scene, material, atlas, attachWater)
}
