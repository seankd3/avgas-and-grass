import * as T from 'three'
import { setSurfaceMaterial } from '../weather/sky'
import { crownAtlas } from './canopy'
import { stream } from './tiles'
import { sunlight } from './weather'
import { shadeSpan } from './shade'
import { understory } from './understory'
import { jointMap } from './alpine/joints'
import { ridgeLighting, ridgeMap } from './alpine/horizon'
import { slabs } from './alpine/material'
import { groundRelief } from './tundra'
import { createPbrTerrain, highCountry, pbrTerrainLib, terrainLighting } from './pbrTerrain'
import { baseline } from '../wilderness/seasons'
import type { WaterPool } from './river'
import { barFrame, barShore } from './water/barSurface'
import { succession } from './flora/succession'
import { muskegBog, muskegFloor, muskegPool } from './flora/muskeg'
export { canopy } from './canopy'

// Standalone terrain builds have no regional data module. Vite resolves
// this optional provider at build time, without a network request.
type Fields = {
  hydro: T.DataTexture
  surface: T.DataTexture
  relief: T.DataTexture
  hasGlacier?: (minX: number, minZ: number, maxX: number, maxZ: number) => boolean
  dispose(): void
}
const providers = import.meta.glob<{ createTerrainFields(): Fields | undefined }>('./fields.ts', {
  eager: true,
})

export function terrain(
  scene: T.Scene,
  field: T.Texture,
  shadows: T.Texture,
  branches: T.Texture,
  waterPool: WaterPool,
  season = () => baseline,
) {
  const devAov = import.meta.env.DEV ? { value: 0 } : undefined
  // Use the small Lambert shader template for Three's light, weather and
  // shadow plumbing. Both render equations are replaced with terrainLighting.
  const crowns = crownAtlas()
  const bed = groundRelief()
  const joints = jointMap()
  const ridges = ridgeMap()
  const pbr = createPbrTerrain()
  const fields = providers['./fields.ts']?.createTerrainFields()
  const baseDefines: Record<string, number> = fields ? { TERRAIN_FIELDS: 1 } : {}
  const compileTerrain: T.Material['onBeforeCompile'] = (shader) => {
    shader.uniforms.snowlineShiftM = { get value() { return season().snowlineShiftM } }
    shader.uniforms.riverStageM = { get value() { return season().riverStageM } }
    shader.uniforms.ridges = { value: ridges.map }
    if (fields) {
      shader.uniforms.hydro = { value: fields.hydro }
      shader.uniforms.surface = { value: fields.surface }
      shader.uniforms.worldRelief = { value: fields.relief }
    }
    shader.uniforms.crowns = { value: crowns }
    shader.uniforms.field = { value: field }
    shader.uniforms.shadows = { value: shadows }
    shader.uniforms.joints = { value: joints }
    shader.uniforms.bed = { value: bed }
    shader.uniforms.pbrAlbedo = pbr.albedo
    shader.uniforms.pbrNormal = pbr.normal
    shader.uniforms.sunDir = { value: sunlight }
    if (devAov) shader.uniforms.uAov = devAov
    const varyings =
      'varying vec4 species; varying vec2 lightResponse; varying vec3 ground, up, toEye; varying vec4 land;\n' +
      '#ifdef TERRAIN_AIRFIELD\n  varying vec4 strip;\n#endif\n' +
      '#ifdef TERRAIN_SHORE\n  varying vec4 braid;\n#endif\n'
    shader.vertexShader =
      'uniform sampler2D ridges; uniform vec3 sunDir; attribute vec4 grove; attribute vec4 biome, airfield;\n' +
      varyings +
      '#ifdef TERRAIN_SHORE\n' +
      barFrame +
      '\n#endif\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        species = grove;
        // A near-vertical lip can have tens of metres of curvature per
        // metre. Limit the signal before interpolation across a whole face.
        species.z = clamp(grove.z,-1.,1.);
        toEye = cameraPosition-position;
        float range = length(toEye);
        ${ridgeLighting}
        float distant = smoothstep(350.,980.,range);
        transformed.y += distant * biome.z * (11. + 8.*min(0.,grove.x));
        ground = position;
        up = normal;
        land = biome;
        #ifdef TERRAIN_AIRFIELD
          strip = airfield;
        #endif
        #ifdef TERRAIN_SHORE
          braid = barFrame(position.xz);
        #endif
      `,
      )
    shader.fragmentShader =
      varyings +
      `
      #ifndef TERRAIN_AIRFIELD
        const vec4 strip = vec4(0.);
      #endif
      uniform sampler2D field, shadows, crowns;
      #ifdef TERRAIN_FIELDS
        uniform sampler2D hydro, surface, worldRelief;
      #endif
      uniform highp sampler2DArray bed;
      uniform vec3 sunDir;
      uniform float snowlineShiftM, riverStageM;
      ${devAov ? 'uniform float uAov;' : ''}
      ${pbrTerrainLib}
      ${slabs}
      #ifdef TERRAIN_SHORE
      ${barShore}
      #endif
    ` +
      shader.fragmentShader
        .replace('#include <lights_lambert_pars_fragment>', terrainLighting)
        .replace(
          '#include <color_fragment>',
          `
        // Partial sample coverage at grazing angles can expose the bed.
        // Skip its land layers, but keep terrain lighting and weather output.
        bool submerged = false;
        #ifdef TERRAIN_SHORE
          submerged = ground.y + 10.*land.z < -.24+min(riverStageM,0.);
          float heightPixel = min(1.,fwidth(ground.y));
        #endif
        vec2 p = ground.xz;
        float dist = length(vViewPosition);
        vec3 axis = normalize(up);
        float worldCurv = species.z;
        #ifdef TERRAIN_AIRFIELD
          float kind = floor(strip.w*.001);
          vec2 delta = abs(strip.xy);
          vec2 edge = delta - vec2(strip.z,strip.w-kind*1000.);
          float boundary = kind==1. ? min(land.y,max(edge.x,edge.y)) : land.y;
        #else
          const float kind = 0.;
          const vec2 delta = vec2(0.), edge = vec2(0.);
          const float boundary = 100.;
        #endif
        // A 1.6 km drainage field shifts the shorter repeat. Its low
        // frequencies move entire outcrops together without UV seams.
        float upland = smoothstep(48.,250.,ground.y);
        vec2 st = p + mix(vec2(.38,-.69),vec2(.16,-.11),upland)*ground.y;
        // Take terrain coordinate gradients before fragment-dependent branches.
        vec2 stDx = dFdx(st), stDy = dFdy(st);
        vec2 pDx = dFdx(p), pDy = dFdy(p);
        float yDx = dFdx(ground.y), yDy = dFdy(ground.y);
        float pLog = .5 * log2(max(1e-12, max(dot(pDx, pDx), dot(pDy, pDy))));
        float stLog = .5 * log2(max(1e-12, max(dot(stDx, stDx), dot(stDy, stDy))));
        #ifdef TERRAIN_FIELDS
          vec2 regionUV = (p+22020.)/44040.;
          float region = 1.-smoothstep(21920.,22000.,max(abs(p.x),abs(p.y)));
          float surveyLod = pLog - 5.3219;
          #ifndef TERRAIN_NEAR
            if(!submerged && region>0. && dist>180.){
              vec4 wRel = textureLod(worldRelief,regionUV,surveyLod);
              vec2 wNxz = wRel.rg*2.-1.;
              float wNy = sqrt(max(.01,1.-dot(wNxz,wNxz)));
              vec3 wAxis = normalize(vec3(wNxz.x,wNy,wNxz.y));
              float flatStrip = kind>.5 ? (1.-smoothstep(-2.,18.,max(edge.x,edge.y))) : 0.;
              float reliefBlend = region*smoothstep(180.,640.,dist)*(1.-flatStrip);
              axis = normalize(mix(axis,wAxis,reliefBlend));
              float c20 = wRel.b*2.-1.;
              float c80 = wRel.a*2.-1.;
              worldCurv = mix(worldCurv,clamp(c20*.65+c80*.75,-1.,1.),reliefBlend);
            }
          #endif
        #endif
        float slope = axis.y;
        vec4 broad = vec4(.5);
        if(!submerged && boundary> -4.) broad = textureLod(field,st/1610.,stLog - 1.6528);
        vec2 drift = vec2(51.,-65.)*(broad.b-.5)*upland;
        vec4 rough = submerged ? vec4(.5) : textureLod(field,(st+drift)/171.,stLog + 1.5821);
        // Two unrelated scales of distortion break up both the drainage
        // pattern and the 2 m detail without discontinuities in the UVs.
        vec4 grain = vec4(.5), grit = vec4(.5);
        #ifdef TERRAIN_MID
        if(!submerged && dist<1100.){
          vec2 habitat = p+vec2(7.9,-5.6)*(rough.b-.5);
          grain = mix(textureLod(field,habitat/vec2(24.7,38.9),texLod(pDx/vec2(24.7,38.9),pDy/vec2(24.7,38.9),512.)),grain,smoothstep(220.,1100.,dist));
        }
        #endif
        #ifdef TERRAIN_AIRFIELD
          float gravel = submerged ? 0. : 1.-smoothstep(-1.1,3.8,boundary+5.*(grain.b-.5)+.71*(grain.a-.5));
        #else
          const float gravel = 0.;
        #endif
        float nearGround = 0., microShade = 1.;
        #ifdef TERRAIN_NEAR
        if(!submerged && dist<86.){
          vec2 scatter = vec2(2.4,-1.3)*(rough.b-.5)+vec2(.18,.44)*(grain.b-.5);
          mat2 turn = mat2(.8,.6,-.6,.8);
          vec2 uv = turn*(p+scatter)*.5;
          bool bare = land.x<9. || ground.y>265. || (kind>=3. && max(edge.x,edge.y)<1.);
          float mineral = bare ? 1. : gravel;
          vec2 dx = (turn*pDx)*.5, dy = (turn*pDy)*.5;
          // Array layers round at .5. Fade the fine texture through that
          // crossover while the metre-scale colours blend across the shoulder.
          float contrast = smoothstep(.0,.22,abs(mineral-.5))*(1.-smoothstep(38.,86.,dist));
          float reliefFade = 0.;
          #ifdef TERRAIN_PARALLAX
          if(dist<28.){
            nearGround = 1.-smoothstep(16.,28.,dist);
            reliefFade = nearGround*contrast*smoothstep(.62,.9,slope);
            #ifdef WX_CLOUD_LIGHT
              // The weather pass already interpolates this world-space ray.
              vec3 viewDir = -wxRay/max(dist,.001);
            #else
              vec3 viewDir = toEye/max(dist,.001);
            #endif
            // Keep millimetre offsets in one repeat, even 22 km from origin.
            uv = fract(uv);
            if(reliefFade>0. && dot(viewDir.xz,viewDir.xz)>.0001){
              vec2 ray = turn*viewDir.xz*(.0045*reliefFade/max(abs(viewDir.y),.25));
              float foot2 = max(1./1048576., max(dot(dx, dx), dot(dy, dy)));
              if(dot(ray, ray) > .1225 * foot2) uv = bedHit(uv,dx,dy,mineral,ray);
            }
          }
          #endif
          float bedLod = texLod(dx, dy, 1024.);
          grit = textureLod(bed,vec3(uv,mineral),bedLod);
          #ifdef TERRAIN_PARALLAX
          if(dist<24. && reliefFade>0. && sunDir.y>0. && sunDir.y<.55 && species.w<1.){
            // One blocker 6 mm sunward, measured against the same 9 mm slab.
            float blocker = textureLod(bed,vec3(uv+turn*sunDir.xz*.003,mineral),bedLod).b;
            float shadow = smoothstep(.035,.24,blocker-grit.b-.667*sunDir.y);
            microShade -= .55*shadow*reliefFade*(1.-smoothstep(16.,24.,dist))*(1.-smoothstep(.28,.55,sunDir.y));
          }
          #endif
          grit.rg = (grit.rg-.5)*turn+.5;
          grit = mix(vec4(.5),grit,contrast);
          #if defined(TERRAIN_PARALLAX) && defined(TERRAIN_AIRFIELD)
          if(dist<28.) gravel = heightSplat(gravel,grit.b-.5+.42*(grain.a-.5),nearGround);
          #endif
        }
        #endif
        float pool = 0., bog = 0., hummock = 0., shore = 0., wet = 0.;
        float rock = 0., snow = 0., glint = 0.;
        float surfaceRoughness = .94;
        float cavity = 0.;
        float groundHeight = .5, rutDepth = 0., iceCover = land.w;
        vec3 fracture = vec3(0.), soil = vec3(0.);
        float canopy = 0., crownWeight = 0.;
        vec3 crown = vec3(0.);
        vec2 crownNormal = vec2(0.);
        vec2 groundPbrNorm = vec2(0.);
        // The graded interior needs neither the forest nor alpine layers.
        #ifdef TERRAIN_SHORE
        if(submerged){
          soil = vec3(.10,.084,.065);
          wet = 1.;
        }else
        #endif
        if(gravel<1.){
          float m = (broad.b-.5)*1.5 + rough.b-.5 + (grain.b-.5)*.52;
          float h = ground.y + 165.*m;
          float toe = land.x+8.*(rough.b-.5)+3.*(grain.b-.38);
          #ifdef TERRAIN_SHORE
            float strandWidth = mix(.55,1.85,smoothstep(.86,1.,slope))*(.8+.4*rough.b);
            wet = 1.-smoothstep(-.5*heightPixel,strandWidth+.5*heightPixel,ground.y+.35*m);
            shore = barBand(1.-smoothstep(2.,9.+32.*smoothstep(.33,.68,broad.b+.55*(rough.b-.5)),toe),braid,land,p,dist,rough)
                  * (1.-smoothstep(3.,9.,ground.y)) * smoothstep(.76,.93,slope);
          #endif
          float hollowGround = clamp(worldCurv*1.4,0.,1.);
          float south = clamp(.5+axis.z*1.9,0.,1.);
          float drainage = .54*rough.b+.46*broad.b+.26*hollowGround-.22*south+.22*shore;
          #ifdef TERRAIN_FIELDS
            // 40 m texels, north at v=0. Preserve local relief between
            // samples and fade to the procedural material at the map edge.
            vec4 water = textureLod(hydro,regionUV,surveyLod);
            vec4 coverMap = textureLod(surface,regionUV,surveyLod);
            drainage = mix(drainage,.72*water.g+.28*water.r+.49*(rough.b-.5),.67*region);
          #endif
          float glacier = land.w;
          rock = max(1.-smoothstep(.75,.93,slope+m*.12),smoothstep(230.,520.,h));
          #ifdef TERRAIN_FIELDS
            float outcrop = coverMap.b*(1.-.56*water.b);
            rock = max(rock,region*max(outcrop,coverMap.r)*upland);
            glacier = max(glacier,region*coverMap.g);
          #endif
          // Retain the riverbank bars. Above the valley use the warped
          // ridge field for both talus and snow accumulation.
          float seams = .68*rough.b+.32*broad.b;
          if(shore>0. || glacier>0. || kind>=3.)
            seams = textureLod(field, p/vec2(155.,490.) + broad.rg*.22, texLod(pDx/vec2(155.,490.), pDy/vec2(155.,490.), 512.)).b;
          vec3 stones = mix(vec3(.128,.119,.107),vec3(.38,.336,.273),rough.b+.52*(seams-.5));
          float dampSlope = clamp(1.9*drainage-.28,0.,1.);
          float extent = 0.;
          #ifdef TERRAIN_GLACIER
            extent = smoothstep(.22,.88,glacier+.22*(rough.b-.5))*smoothstep(.29,.79,slope+.22*(rough.b-.5));
          #endif
          // Fully exposed stone or solid glacier ice replaces the entire organic layer.
          if(rock<1. && extent<1.){
            ${muskegBog}
            // Warm, open benches carry crimson dwarf birch and bearberry.
            // Sedge follows level ground. Convex ribs drain to pale lichen,
            // leaving the concave spruce draws cool and dark.
            float openings = 1.-smoothstep(.24,.78,land.z);
            float mosaic = .62*(broad.b-.5)+.84*(rough.b-.5)+.22*(grain.b-.5);
            float draw = smoothstep(.42,.84,dampSlope+.48*hollowGround-.24*mosaic);
            float heath = smoothstep(.08,.38,mosaic+.21*south+.16*upland-.18*dampSlope)*smoothstep(.78,.92,slope);
            float sedge = smoothstep(.88,.99,slope)*smoothstep(-.19,.08,mosaic+.12*dampSlope);
            float lichen = smoothstep(.10,.39,-worldCurv+.28*mosaic+.12*upland-.22*dampSlope);
            vec3 moss = mix(vec3(.064,.095,.037),vec3(.246,.155,.046),sedge*openings);
            moss = mix(moss,vec3(.132,.058,.031),heath*(.24+.42*openings));
            moss = mix(moss,vec3(.227,.246,.181),lichen*(.54+.46*openings));
            moss = mix(moss,vec3(.032,.058,.035),draw);
            moss *= (.86+.27*south+.56*mosaic)*(1.-.28*hollowGround);
            surfaceRoughness -= .04*draw;
            // Stochastic hex-tiled CC0 photogrammetry gives open clearings, meadows,
            // and low hills real organic detail while skipping dense overhead canopy.
            #ifdef TERRAIN_MACRO
            float macroVis = 1.-smoothstep(1800.,3200.,dist);
            if(macroVis>0.){
              vec2 mUv = (p+drift*.5)/165.;
              float macroLod = pLog + 1.6337;
              vec4 mPhoto = textureLod(pbrAlbedo,vec3(mUv,3.),macroLod);
              vec4 mNormS = textureLod(pbrNormal,vec3(mUv,3.),macroLod);
              vec3 mRel = clamp(mPhoto.rgb/vec3(.219,.147,.106),vec3(.45),vec3(1.75));
              vec3 groundMod = mRel*(.78+.44*mPhoto.a);
              // Remove the measured mean normal of the packed outwash layer.
              vec2 mN = vec2(mNormS.r-.461,.477-mNormS.g)*2.8;
              #ifdef TERRAIN_MID
              float openGround = 1.-smoothstep(.52,.82,land.z)*smoothstep(65.,150.,dist);
              float nearVis = (1.-smoothstep(950.,1950.,dist))*openGround;
              if(nearVis>0.){
                vec2 gNorm = vec2(0.);
                vec4 gPhoto = hexPbr(p/52.,pDx/52.,pDy/52.,2.,gNorm);
                vec3 gRel = clamp(gPhoto.rgb/vec3(.290,.248,.116),vec3(.42),vec3(1.75));
                float dryMix = clamp(.28+.48*upland+.28*(1.-dampSlope),0.,1.);
                #ifdef TERRAIN_PARALLAX
                if(dist<28.){
                  // Outwash averages .61, moss .51 in the packed height strip.
                  float outwash = mPhoto.a-.10;
                  dryMix = heightSplat(dryMix,outwash-gPhoto.a+grit.b-.5,nearGround);
                  groundHeight = mix(gPhoto.a,outwash,dryMix);
                }
                #endif
                groundMod = mix(groundMod,mix(gRel*(.76+.48*gPhoto.a),groundMod,dryMix),nearVis);
                mN = mix(mN,mix(gNorm,mN,dryMix*.55),nearVis);
              }
              #endif
              moss *= mix(vec3(1.),groundMod,.72*macroVis);
              groundPbrNorm = mN*macroVis;
            }
            #endif
            #ifdef TERRAIN_MID
            if(dist<175.){
              // Moss spreads around the high points in the litter.
              // The warm end of the packed tint marks dry litter.
              float growth = clamp(3.*(grain.b-.32)+.5*(.5-grit.a),0.,1.);
              #ifdef TERRAIN_PARALLAX
              if(dist<28.) growth = heightSplat(growth,.5-grit.b+.5*(.5-groundHeight),nearGround);
              #endif
              vec3 carpet = mix(vec3(.036,.018,.009),vec3(.173,.207,.068),growth);
              carpet += vec3(.137,.163,.226)*max(0.,.5-grit.a);
              carpet = mix(carpet,vec3(.225,.11,.032),clamp((grit.a-.6)*2.8,0.,1.));
              moss = mix(moss,carpet,.77*(1.-smoothstep(26.,175.,dist)));
            }
            #endif
            // Drainage separates dark peat seams from the dry, raised
            // lichen before tree colours enter the composite.
            float peat = smoothstep(.34,.83,dampSlope+.31*hollowGround-.38*mosaic);
            #ifdef TERRAIN_PARALLAX
            if(dist<28.) peat = heightSplat(peat,.5-grit.b+.5*(.5-groundHeight),nearGround);
            #endif
            moss *= mix(vec3(1.09,1.06,1.),vec3(.73,.80,.87),peat);
            ${muskegFloor}
            // Low spruce and riparian brush fill the gaps between the upright
            // cards. Rise into the sunlit crown layer as their coverage recedes.
            if(land.z>0. || species.y>0.){
              float cover = smoothstep(.04,.75,land.z+.22*(rough.b-.5));
              if(cover>0.){
                float brush = max(0.,-species.x);
                float forestLOD = smoothstep(85.,720.,dist);
                // Smooth height fields keep the crown pattern from stretching into bands.
                // Rotate the large stands off the crown grid, then undo the rotation
                // on their normals. Both projections stay fixed to the world.
                mat2 turn = mat2(.8,.6,-.6,.8);
                vec2 drift = vec2(broad.b-.5,rough.b-.5);
                vec2 standUV = turn*p + vec2(-.27,.36)*ground.y + vec2(71.,43.)*drift.x;
                vec4 clump = textureLod(crowns,standUV/577.,texLod(turn*pDx+vec2(-.27,.36)*yDx,turn*pDy+vec2(-.27,.36)*yDy,512./577.));
                moss *= 1.-cover*(.35+.32*clump.a);
                canopy = cover * smoothstep(20.,94.,dist) * (.7+.29*forestLOD);
                if(canopy>0.){
                  vec2 tipsUV = p + vec2(36.,-7.)*drift + vec2(.19,-.13)*ground.y;
                  vec4 tips = textureLod(crowns,tipsUV/215.,texLod(pDx+vec2(.19,-.13)*yDx,pDy+vec2(.19,-.13)*yDy,512./215.));
                  float height = tips.b+.42*clump.b;
                  crownNormal = (tips.rg-.5)*1.86 + ((clump.rg-.5)*turn)*.74;
                  float occlusion = 1.-.50*tips.a*(1.-tips.b)-.30*clump.a;
                  vec3 spruce = mix(vec3(.024,.044,.029),vec3(.076,.112,.054),rough.b);
                  vec3 gold = vec3(.255,.156,.038)*(.56+.68*rough.b);
                  float leaf = smoothstep(.24,.94,species.x+.34*(clump.b-.29));
                  vec3 tree = mix(spruce,gold,leaf*.72);
                  vec3 scrub = mix(vec3(.144,.145,.038),vec3(.091,.095,.032),smoothstep(15.,36.,toe));
                  tree = mix(tree,scrub,brush);
                  tree *= (.39+1.49*height)*occlusion;
                  crown = tree;
                  crownWeight = canopy;
                  moss = mix(moss,tree,canopy);
                }
              }
            }
            float burnCover = 0.;
            ${succession}
            crownWeight *= 1.-burnCover;
            #ifdef TERRAIN_MID
            if(dist<420.){
              // Thin paths follow the dry bench above the cut, disappearing in bogs.
              float path = abs(land.x-36.-41.*broad.b-5.*rough.b);
              float trail = (1.-smoothstep(.16,.62+dist*.001,path))*(1.-smoothstep(120.,420.,dist));
              float pathCover = trail*(1.-bog)*smoothstep(.88,.99,slope);
              moss = mix(moss,stones*.69,pathCover);
              crownWeight *= 1.-pathCover;
            }
            #endif
            soil = moss;
            #ifdef TERRAIN_SHORE
            if(shore>0.){
              float bar = smoothstep(.34,.69,seams+.24*(grain.b-.4));
              #ifdef TERRAIN_PARALLAX
              if(dist<28.){
                shore = heightSplat(shore,grit.b-groundHeight,nearGround);
                bar = heightSplat(bar,grit.b-.5,nearGround);
              }
              #endif
              float cut = smoothstep(2.,6.,toe)*(1.-smoothstep(7.,14.,toe))*smoothstep(.4,.64,broad.b);
              vec3 silt = mix(vec3(.133,.092,.059),vec3(.411,.328,.222),bar);
              #ifdef TERRAIN_FIELDS
                silt *= 1.+.42*region*(water.a-.5);
              #endif
              vec3 strand = mix(silt,stones,bar)*(1.-.56*cut);
              float barMoss = 0.;
              soil = mix(moss,barShore(braid,land,dist,strand,moss,stones,rough,ground.y,grain,grit,wet,barMoss),shore);
              crownWeight *= mix(1.,barMoss,shore);
            }
            #endif
            ${muskegPool}
            crownWeight *= 1.-pool;
          }
          float rockBase = rock;
          ${highCountry}
          iceCover = max(iceCover,extent);
          crownWeight *= (1.-rockBase)*(1.-extent);
          glint = iceLight;
          #ifdef TERRAIN_AIRFIELD
          if(kind>=2.){
            float runway = 1.-smoothstep(-.5,1.65,max(edge.x,edge.y)+2.5*(grain.b-.5));
            #ifdef TERRAIN_PARALLAX
            if(dist<28.) runway = heightSplat(runway,grit.b-groundHeight,nearGround);
            #endif
            float track = abs(delta.x-1.07+.29*(rough.b-.5)+.05*(grain.b-.5));
            float rut = 0.;
            #ifdef TERRAIN_MID
            if(dist<325.){
              rut = (1.-smoothstep(.045,.17+dist*.0006,track))*runway;
              rut *= (1.-smoothstep(90.,325.,dist))*(.6+.62*rough.b);
              rutDepth = rut;
              grain.r += .35*rut*sign(delta.x-1.07)*sign(strip.x);
            }
            #endif
            if(kind==4.) iceCover = max(iceCover,runway);
            float wear = .15*(1.-smoothstep(.05,.28,track))+.13*(1.-smoothstep(.5,3.8,delta.x));
            vec3 runwayColor = kind==2. ? vec3(.215,.198,.078) : kind==3. ? vec3(.39,.319,.21) :
              kind==4. ? vec3(.505,.661,.723) : stones*1.34;
            soil = mix(soil,runwayColor*(1.-wear-.23*rut),runway);
            surfaceRoughness = mix(surfaceRoughness,kind==4. ? .43 : .9,runway);
            cavity *= 1.-runway;
            rock *= 1.-runway;
            glint *= 1.-runway;
            crownWeight *= 1.-runway;
          }
          #endif
        }
        float detail = 1.+.49*(grain.b-.5)+.26*(grain.a-.5)+1.27*(grit.b-.5);
        #ifdef TERRAIN_AIRFIELD
        if(gravel>0.){
          // Two wandering wheel paths and a curved taxi line on the apron.
          float across = strip.x+.54*(rough.b-.5)+.085*(grain.b-.5);
          float track = abs(abs(across)-1.07);
          float line = abs(across);
          if(land.y<4.){
            float taxi = p.y-10.+.014*(p.x+23.)*(p.x+23.)+.19*(rough.b-.5);
            float fade = max(0.,abs(p.x+27.5)-21.5);
            track = min(track,abs(abs(taxi)-1.07)+fade);
            line = min(line,abs(taxi)+fade);
          }
          float wear = 0.;
          #ifdef TERRAIN_MID
          if(dist<285.){
            wear = (1.-smoothstep(.04,.27+.0007*dist,track))*(1.-smoothstep(80.,285.,dist));
            wear *= clamp(.81+1.55*(grain.b-.5)+.44*(grain.a-.5),.18,1.);
            rutDepth = mix(rutDepth,wear,gravel);
          }
          #endif
          float traffic = 1.-smoothstep(.7,5.4,line);
          float damp = smoothstep(.54,.78,.5+.72*(grain.b-.5)+1.04*(rough.b-.5)+.075*(grain.a-.5));
          vec3 base = vec3(.218,.184,.146)+vec3(.081,.028,-.042)*(grit.a-.5);
          base *= 1.-.47*(rough.b-.5)-.26*damp-.18*traffic-.30*wear;
          soil = mix(soil,base,gravel);
          detail = mix(detail,1.+(.22*(grain.a-.5)+1.4*(grit.b-.5))*(1.-.37*wear),gravel);
          // The dark aggregate pattern is present in dry weather too.
          // Only water at the shore or the live rain film can polish it.
          surfaceRoughness = mix(surfaceRoughness,.94-.04*wear,gravel);
          cavity *= 1.-gravel;
          rock *= 1.-gravel;
          pool *= 1.-gravel;
          crownWeight *= 1.-gravel;
        }
        #endif
        float exposure = 1.;
        #ifdef TERRAIN_MID
        if(dist<565.){
          float shade = textureLod(shadows,p/${shadeSpan}.,pLog + ${Math.log2(1024 / shadeSpan).toFixed(4)}).r;
          exposure = mix(.32+.68*shade,1.,smoothstep(360.,565.,dist));
        }
        #endif
        float shadeScale = mix(max(.16,detail),1.,max(pool,max(snow,land.w))*.82)
          * (1.-wet*.64) * exposure;
        diffuseColor.rgb = soil * shadeScale;
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        float groundShare = (1.-crownWeight)*(1.-pool);
        float moisture = wet;
        #ifdef WX_CLOUD_LIGHT
          moisture = max(moisture,wxHaze.z*(1.-max(land.w,snow))*(1.-wxDust));
        #endif
        // Keep the broad, filtered rain response in flight. Up close on loose
        // ground, water pools in cavities while raised aggregate keeps its native
        // matte roughness; exposed rock, snow and ice keep their own response.
        float filmRoughness = mix(surfaceRoughness,min(.42,surfaceRoughness),moisture);
        float dryFloor = .34+.17*smoothstep(75.,850.,dist);
        float perceptual = max(filmRoughness,dryFloor);
        float puddle = 0.;
        #ifdef TERRAIN_PARALLAX
        if(dist<28. && !submerged){
          float loose = (1.-rock)*(1.-smoothstep(.1,.5,max(snow,iceCover)));
          float nearLoose = nearGround*loose;
          if(nearLoose>0. && moisture>0.){
            float depression = .5-grit.b+.26*(.5-groundHeight)+.24*cavity
                             +.14*worldCurv+.20*rutDepth+.16*(.5-grain.b);
            float filled = smoothstep(.17,.24,depression+.10*moisture);
            float basin = smoothstep(.96,.997,slope)*(1.-smoothstep(.49,.59,grit.b));
            puddle = filled*basin*smoothstep(0.,.55,moisture)*groundShare;
          }
          perceptual = mix(perceptual,mix(max(surfaceRoughness,dryFloor),.09,puddle),nearLoose);
          puddle *= nearLoose;
          diffuseColor.rgb *= 1.-.12*puddle;
        }
        #endif
        float sheen = clamp((.88-perceptual)*1.8,0.,1.)*groundShare;
        vec2 relief = (rough.rg-.5)*.78 + (broad.rg-.5)*.62*upland + groundPbrNorm*.68*(1.-canopy*.72)*(1.-gravel);
        #ifdef TERRAIN_MID
        if(dist<1100.){
          float roughness = .60+.28*shore+.22*grain.b-.38*bog*(1.-.85*hummock);
          relief += ((grain.rg-.5)*1.05+(grit.rg-.5)*2.3)*roughness;
        }
        #endif
        relief = mix(relief,crownNormal*(.94+.43*rough.b),canopy*(1.-gravel));
        vec3 bump = mix(vec3(relief.x,0.,relief.y),fracture,rock);
        bump *= (1.-.98*pool)*(1.-puddle);
        bump -= axis*dot(axis,bump);
        float bLen = length(bump);
        if(bLen>.85) bump *= .85/bLen;
        vec3 wNorm = normalize(axis+bump*mix(.86,1.38,rock));
        normal = mat3(viewMatrix)*wNorm;
      `,
        )
        .replace(
          '#include <lights_lambert_fragment>',
          `
        // A lip occludes the low sun before it closes off the sky.
        // Exposed facets retain their directional skylight in ridge shadow.
        float facing = dot(axis,sunDir);
        float recess = clamp(cavity+(.5-grit.b)*.72*(1.-rock)
                       +.26*max(worldCurv,0.),0.,1.)*groundShare;
        float litFace = smoothstep(-.12,.1+.34*recess,facing);
        float sunlit = (1.-species.w)*litFace;
        float selfShade = 1.-recess*(.76-.46*max(facing,0.));
        TerrainMaterial material = TerrainMaterial(diffuseColor.rgb,perceptual*perceptual,
          submerged ? 0. : sheen,sunlit*selfShade);
        #ifdef TERRAIN_PARALLAX
        if(dist<24.) material.sunVisibility *= microShade;
        #endif
      `,
        )
        .replace(
          '#include <lights_fragment_end>',
          `
        #include <lights_fragment_end>
        reflectedLight.directSpecular *= exposure;
        float skyView = clamp(.5+.5*wNorm.y,0.,1.);
        float skyAO = lightResponse.x*(1.-.50*recess);
        float wall = rock*(1.-sunlit*.84);
        vec3 bounce = mix(vec3(1.),vec3(.68,.83,1.06)*(.38+.91*skyView),wall);
        reflectedLight.indirectDiffuse *= skyAO*bounce
          * (1.+vec3(.12,.24,.36)*snow*lightResponse.y);
        reflectedLight.indirectSpecular *= skyAO*skyView*exposure;
        if(glint>0.){
          float back = max(0.,dot(normalize(ground-cameraPosition),sunDir));
          reflectedLight.indirectDiffuse += glint*irradiance*vec3(.018,.098,.142)
            * (.41+.59*sunlit)*(.52+back*back);
        }
      `,
        )
        .replace('#include <fog_fragment>', '')
        .replace(
          '#include <opaque_fragment>',
          `
        outgoingLight += reflectedLight.directSpecular + reflectedLight.indirectSpecular;
        if(pool>0.){
          float grazing = 1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          float fresnel = grazing*grazing;
          outgoingLight += pool*vec3(.36,.49,.62)*(.02+.86*fresnel*fresnel);
        }
        ${
          devAov
            ? `if(uAov>.5){
          if(uAov<1.5) outgoingLight = diffuseColor.rgb;
          else if(uAov<2.5) outgoingLight = wNorm * .5 + .5;
          else if(uAov<3.5) outgoingLight = vec3(rock, snow, canopy);
          else if(uAov<4.5) outgoingLight = vec3(bog, shore, upland);
          else outgoingLight = vec3(dot(reflectedLight.directDiffuse+reflectedLight.directSpecular,vec3(.3,.6,.1)),
                                    dot(reflectedLight.indirectDiffuse+reflectedLight.indirectSpecular,vec3(.3,.6,.1)),species.w);
        }`
            : ''
        }
        #include <opaque_fragment>
      `,
        )
  }
  const variantCache = new Map<number, T.MeshLambertMaterial>()
  let released = false
  function release() {
    if (released) return
    released = true
    for (const m of variantCache.values()) {
      m.removeEventListener('dispose', release)
      m.dispose()
    }
    variantCache.clear()
    crowns.dispose()
    bed.dispose()
    joints.dispose()
    ridges.map.dispose()
    pbr.dispose()
    fields?.dispose()
  }
  function selectVariant(tier: 0 | 1 | 2 | 3 | 4, glacier: boolean, airfield: boolean, shore: boolean) {
    const id = (tier << 3) | (glacier ? 4 : 0) | (airfield ? 2 : 0) | (shore ? 1 : 0)
    const cached = variantCache.get(id)
    if (cached) return cached
    const extra: Record<string, number> = {}
    if (tier >= 1) extra.TERRAIN_MACRO = 1
    if (tier >= 2) extra.TERRAIN_MID = 1
    if (tier >= 3) extra.TERRAIN_NEAR = 1
    if (tier >= 4) extra.TERRAIN_PARALLAX = 1
    if (glacier) extra.TERRAIN_GLACIER = 1
    if (airfield) extra.TERRAIN_AIRFIELD = 1
    if (shore) extra.TERRAIN_SHORE = 1
    const m = new T.MeshLambertMaterial()
    m.defines = { ...baseDefines, ...extra }
    m.customProgramCacheKey = () => `terrain-v${id}`
    m.onBeforeCompile = compileTerrain
    m.addEventListener('dispose', release)
    variantCache.set(id, m)
    return m
  }
  const material = selectVariant(4, true, true, true)
  scene.userData.precompileTerrain = async (renderer: T.WebGLRenderer, camera: T.Camera) => {
    if (!renderer.compileAsync) return
    const mesh = scene.children.find(
      (o): o is T.Mesh => o instanceof T.Mesh && !!o.geometry?.hasAttribute?.('biome'),
    )
    if (!mesh) return
    // Compile all terrain variants in ONE parallel compileAsync batch instead of
    // 31 sequential awaits (which stalled startup for 30-80s when rAF was throttled).
    const unshadowed: [0 | 1 | 2 | 3 | 4, boolean, boolean, boolean][] = [
      [0, false, false, false],
      [0, false, false, true],
      [0, true, false, false],
      [0, true, false, true],
      [1, false, false, false],
      [1, false, false, true],
      [1, true, false, false],
      [1, true, false, true],
      [2, false, false, false],
      [2, false, false, true],
      [2, true, false, false],
      [2, true, false, true],
      [2, true, true, false],
      [2, false, true, false],
      [2, false, true, true],
      [3, false, false, true],
      [3, false, true, false],
      [3, false, true, true],
      [3, true, true, false],
    ]
    const shadowed: [0 | 1 | 2 | 3 | 4, boolean, boolean, boolean][] = [
      [2, false, false, false],
      [2, false, false, true],
      [2, false, true, false],
      [2, false, true, true],
      [3, false, false, true],
      [3, false, true, false],
      [3, false, true, true],
      [4, false, false, false],
      [4, false, false, true],
      [4, false, true, false],
      [4, false, true, true],
      [4, true, true, false],
    ]
    const batch = new T.Group()
    scene.add(batch)
    try {
      for (const [tier, glacier, airfield, shore] of unshadowed) {
        const probe = new T.Mesh(mesh.geometry, selectVariant(tier, glacier, airfield, shore))
        probe.receiveShadow = false
        setSurfaceMaterial(probe, probe.material)
        batch.add(probe)
      }
      for (const [tier, glacier, airfield, shore] of shadowed) {
        const probe = new T.Mesh(mesh.geometry, selectVariant(tier, glacier, airfield, shore))
        probe.receiveShadow = true
        setSurfaceMaterial(probe, probe.material)
        batch.add(probe)
      }
      await renderer.compileAsync(batch, camera, scene)
    } finally {
      scene.remove(batch)
    }
  }
  const update = stream(scene, material, waterPool, understory(branches, shadows), ridges.record, {
    selectVariant,
    hasGlacier: fields?.hasGlacier,
  })
  const setAov = devAov
    ? (mode: number) => {
        devAov.value = mode
        return devAov.value
      }
    : undefined
  if (setAov && update) {
    let textureStatus: 'pending' | 'ready' | 'failed' = 'pending'
    pbr.ready.then(ok => { textureStatus = ok ? 'ready' : 'failed' })
    return Object.assign(update, {
      setAov,
      texturesReady: () => textureStatus === 'ready',
      textureStatus: () => textureStatus,
    })
  }
  return update as typeof update & {
    setAov?: (mode: number) => number
    texturesReady?: () => boolean
    textureStatus?: () => 'pending' | 'ready' | 'failed'
  }
}
