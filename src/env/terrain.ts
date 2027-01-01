import * as T from 'three'
import { crownAtlas } from './canopy'
import { stream } from './tiles'
import { sunlight } from './weather'
import { shadeSpan } from './shade'
import { understory } from './understory'
import { jointMap } from './alpine/joints'
import { ridgeLighting, ridgeMap, ridgeProfile } from './alpine/horizon'
import { slabs } from './alpine/material'
import { bedrockMap, strata } from './alpine/strata'
import { groundRelief } from './tundra'
import { carpetLib, floorKind, floorTone, quiltFloor, quiltRead, turfPatch } from './flora/carpet'
import { rockField } from './alpine/rocks'
import { calving } from './alpine/calving'
import { shoreField } from './water/shoreField'
import { coastline, tideBands, tideline } from './water/tideline'
import { stack } from '../render/stack'
import { createPbrTerrain, highCountry, pbrTerrainLib, terrainLighting } from './pbrTerrain'
import { baseline } from '../wilderness/seasons'
import type { WaterPool } from './river'
import type { CloseGround } from './close'
import { closeLib, closeLift, closeSample, closeUniforms } from './close/seat'
import { canopyHandoff, standCover, StandCover } from './flora/standCover'
import { canopyLift } from './flora/distantMix'
import { succession } from './flora/succession'
import type { pourer } from '../render/pour'
import { trackGround, trackLib, trackUniforms, trenchLib } from '../fx/tracks/shader'
import { layingLib } from '../sim/lie'
import { maxSweeps, tyreWakeLib, type Sweep } from '../sim/tyreWake'
import { stripWaterLib } from '../sim/stripWater'
import { rainWaves } from '../weather/impacts'
import { roofed } from '../weather/shelter'
import { puddleView } from './puddle'
import { groundMud, mudLib, mudSky } from '../weather/groundResponse'
import { wedgeFloor, wedgeLib, wedgePool } from './close/wedges'
import { farWaterLib } from './water/farWater'
import { muskegBog, muskegFloor, muskegPool } from './flora/muskeg'
export { canopy } from './canopy'

// Standalone terrain builds have no regional data module. Vite resolves
// this optional provider at build time, without a network request.
type Fields = { cover: T.IUniform<T.DataArrayTexture>; relief: T.IUniform<T.DataTexture>; middle: T.IUniform<T.Vector2>; dispose(): void }
type Pour = ReturnType<typeof pourer>['pour']
const providers = import.meta.glob<{ createTerrainFields(pour?: Pour): Fields | undefined }>('./fields.ts', {
  eager: true,
})

export function terrain(
  scene: T.Scene,
  field: T.Texture,
  shadows: T.Texture,
  branches: T.Texture,
  waterPool: WaterPool,
  season = () => baseline,
  fullDetail = true,
  close?: CloseGround,
  pour?: Pour,
  stands = new StandCover(),
) {
  const devAov = import.meta.env.DEV ? { value: 0 } : undefined
  // Use the small Lambert shader template for Three's light, weather and
  // shadow plumbing. Both render equations are replaced with terrainLighting.
  // At 45 km two depths less than 270 m apart are one and the same, and ten times that on foot. Land is drawn
  // nearest first, with the skirts of a tile after its face, so on a tie what is there already must stay.
  const material = new T.MeshLambertMaterial({ depthFunc: T.LessDepth })
  const bed = groundRelief()
  // The crowns of the canopy, the cracks of the ice, then which rock lies where.
  const patterns = stack([crownAtlas(), jointMap(), bedrockMap()])
  const ridges = ridgeMap()
  const puddles = puddleView()
  const sweepCount = { value: 0 }
  const sweepLine = { value: new Float32Array(4 * maxSweeps) }, sweepState = { value: new Float32Array(4 * maxSweeps) }
  function wheelWater(rows: readonly Sweep[]) {
    sweepCount.value = rows.length
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], k = 4 * i
      sweepLine.value[k] = r.x
      sweepLine.value[k + 1] = r.z
      sweepLine.value[k + 2] = r.dx
      sweepLine.value[k + 3] = r.dz
      sweepState.value[k] = r.age
      sweepState.value[k + 1] = r.duration
      sweepState.value[k + 2] = r.width
      sweepState.value[k + 3] = r.strength
    }
  }
  const pbr = createPbrTerrain(fullDetail)
  const fields = providers['./fields.ts']?.createTerrainFields(pour)
  if (fields) material.defines = { TERRAIN_FIELDS: 1 }
  function release() {
    material.removeEventListener('dispose', release)
    bed.dispose()
    patterns.dispose()
    ridges.map.dispose()
    puddles.dispose()
    pbr.dispose()
    fields?.dispose()
    close?.dispose()
  }
  material.addEventListener('dispose', release)
  material.onBeforeCompile = (shader) => {
    shader.uniforms.snowlineShiftM = { get value() { return season().snowlineShiftM } }
    shader.uniforms.frozenWater = { get value() { return +season().frozenLakes } }
    shader.uniforms.riverStageM = { get value() { return season().riverStageM } }
    shader.uniforms.ridges = { value: ridges.map }
    Object.assign(shader.uniforms, trackUniforms, puddles.uniforms, { sweepLine, sweepState, sweepCount })
    if (fields) {
      shader.uniforms.cover = fields.cover
      shader.uniforms.worldRelief = fields.relief
      shader.uniforms.landMiddle = fields.middle
    }
    shader.uniforms.patterns = { value: patterns }
    shader.uniforms.field = { value: field }
    shader.uniforms.shadows = { value: shadows }
    Object.assign(shader.uniforms, stands.uniforms)
    shader.uniforms.bed = { value: bed }
    shader.uniforms.pbrAlbedo = pbr.albedo
    shader.uniforms.pbrNormal = pbr.normal
    shader.uniforms.sunDir = { value: sunlight }
    if (devAov) shader.uniforms.uAov = devAov
    Object.assign(shader.uniforms, closeUniforms)
    const varyings =
      'varying float bluejoint; varying vec3 lying; varying vec4 species; varying vec4 lightResponse; varying vec3 ground, up, toEye; varying vec4 land, strip; varying float risen, mirrorRise;\n'
    shader.vertexShader =
      '#ifdef TERRAIN_FIELDS\nuniform sampler2D worldRelief;\nuniform vec2 landMiddle;\n#endif\nuniform sampler2D ridges; uniform vec3 sunDir; attribute vec4 grove, lie; attribute vec4 biome, airfield;\n' +
      varyings + ridgeProfile + closeLib + closeLift + trenchLib +
      standCover + canopyLift +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        species = grove;
        lightResponse.z = grove.w;
        // A near-vertical lip can have tens of metres of curvature per
        // metre. Limit the signal before interpolation across a whole face.
        species.z = clamp(grove.z,-1.,1.);
        toEye = cameraPosition-position;
        float range = length(toEye);
        lightResponse.w = standGap(position.xz,range);
        ${ridgeLighting}
        // Inside the survey the weather pass brings a finer land shadow,
        // and the relief map how much sky each point can see.
        #ifdef TERRAIN_FIELDS
          vec2 off = position.xz-landMiddle;
          float outer = smoothstep(21480.,21870.,max(abs(off.x),abs(off.y)));
          species.w *= outer;
          float openSky = textureLod(worldRelief,(off+22005.)/44010.,0.).a;
          lightResponse.x *= mix(mix(.46,1.,openSky),1.,outer);
        #endif
        transformed.y += canopyLift(range,biome.z,grove.x);
        // The mesh follows the ground simulated nearby.
        risen = closeLift(position.xz,range);
        transformed.y += risen;
        if(lie.w>.5) transformed.y += trenchLift(position.xz,range);
        lying = 4.*lie.xyz;
        bluejoint = lie.w>.5 ? 0. : lie.w/.45;
        ground = position;
        up = normal;
        land = biome;
        strip = airfield;
      `,
      )
    shader.fragmentShader =
      varyings + closeLib + layingLib +
      `
      uniform sampler2D field, shadows;
      uniform highp sampler2DArray patterns;
      #ifdef TERRAIN_FIELDS
        uniform sampler2D worldRelief;
        uniform highp sampler2DArray cover;
        // Middle of the land the maps show. It moves with the player.
        uniform vec2 landMiddle;
        // Metres from the middle of the nearest road or trail, signed by side,
        // and half the width of its bed. src/worldsim.ts reads it alike.
        vec2 wayAt(vec2 p){
          vec2 c = clamp((p-landMiddle+22000.)/20.,vec2(0.),vec2(2199.999));
          ivec2 i = ivec2(c);
          vec2 f = c-vec2(i);
          vec2 a = texelFetch(cover,ivec3(i,2),0).rg*255., b = texelFetch(cover,ivec3(i+ivec2(1,0),2),0).rg*255.;
          vec2 d = texelFetch(cover,ivec3(i+ivec2(0,1),2),0).rg*255., e = texelFetch(cover,ivec3(i+ivec2(1,1),2),0).rg*255.;
          vec4 side = vec4(a.x,b.x,d.x,e.x);
          float low = min(min(side.x,side.y),min(side.z,side.w)), high = max(max(side.x,side.y),max(side.z,side.w));
          if(low>254.5) return vec2(999.,0.);
          side = (side-128.)*.5;
          if(high-low>60.) side = abs(side);
          return vec2(mix(mix(side.x,side.y,f.x),mix(side.z,side.w,f.x),f.y),max(max(a.y,b.y),max(d.y,e.y))/50.);
        }
        ${farWaterLib}
      #endif
      uniform highp sampler2DArray bed;
      uniform vec3 sunDir;
      uniform float snowlineShiftM, riverStageM, frozenWater;
      uniform float wxTemp;
      ${devAov ? 'uniform float uAov;' : ''}
      ${pbrTerrainLib}
      ${slabs}
      ${strata}
      ${stripWaterLib}
      // Where wheels have run along a field. Every landing takes its own line, so four paths
      // wander over each other, part and fade. Most of the wear is where airplanes touch down.
      // x: metres from the nearest path, y: the side of it, z: how worn it is.
      vec3 wheelPaths(vec2 at, float halfLength){
        vec3 best = vec3(9.,1.,0.);
        float ends = smoothstep(.30,.75,abs(at.y)/halfLength);
        for(int k=0;k<4;k++){
          float own = float(k), sway = (.5+.75*own)*(landNoise(vec2(at.y/91.+19.*own,3.7*own))-.5)*2.6
            +.55*(landNoise(vec2(at.y/21.+7.*own,11.+own))-.5);
          float off = abs(at.x-sway)-1.07;
          float worn = smoothstep(.34,.70,landNoise(vec2(at.y/63.-13.*own,own+.5))+.28*ends-.10*own+.10);
          if(worn>.02 && abs(off)-.35*worn<best.x-.35*best.z) best = vec3(abs(off),sign(off)*sign(at.x-sway),worn);
        }
        return best;
      }
      ${trackLib}
      ${wedgeLib}
      ${mudLib}
      #ifdef WX_CLOUD_LIGHT
        #ifdef WX_SKY_TABLE
          uniform sampler2D puddleMap;
          uniform mat4 puddleView;
          uniform vec4 puddleFrame;
        #endif
        ${roofed}
        ${rainWaves}
        ${tyreWakeLib}
      #endif
      ${carpetLib}
      ${tideBands}
    ` +
      shader.fragmentShader
        .replace('#include <lights_lambert_pars_fragment>', terrainLighting)
        .replace(
          '#include <color_fragment>',
          `
        // Partial sample coverage at grazing angles can expose the bed.
        // Skip its land layers, but keep terrain lighting and weather output.
        bool submerged = ground.y + 10.*land.z < -.24+min(riverStageM,0.);
        float heightPixel = min(1.,fwidth(ground.y));
        vec2 p = ground.xz;
        float dist = length(vViewPosition);
        vec3 axis = normalize(up);
        float worldCurv = species.z;
        float kind = floor(strip.w*.001);
        vec2 delta = abs(strip.xy);
        vec2 edge = delta - vec2(strip.z,strip.w-kind*1000.);
        float boundary = kind==1. ? min(land.y,max(edge.x,edge.y)) : land.y;
        // A 1.6 km drainage field shifts the shorter repeat. Its low
        // frequencies move entire outcrops together without UV seams.
        float upland = smoothstep(48.,250.,ground.y);
        vec2 st = p + mix(vec2(.38,-.69),vec2(.16,-.11),upland)*ground.y;
        // Take terrain coordinate gradients before fragment-dependent branches.
        // Measure steps from the eye: far from home a world coordinate is too coarse.
        vec2 fromEye = -toEye.xz, stEye = fromEye + (st-p);
        vec2 stDx = dFdx(stEye), stDy = dFdy(stEye);
        vec2 pDx = dFdx(fromEye), pDy = dFdy(fromEye);
        float yDx = dFdx(ground.y), yDy = dFdy(ground.y);
        // Rock is cut in space, so it needs the height the ground is drawn at.
        vec3 drawn = ground+vec3(0.,risen,0.);
        vec3 drawnDx = vec3(pDx.x,dFdx(drawn.y),pDx.y), drawnDy = vec3(pDy.x,dFdy(drawn.y),pDy.y);
        // The same place counted from a thousand metres near the eye, for patterns finer than a hand.
        vec2 nearEye = mod(cameraPosition.xz,1000.)-toEye.xz;
        vec3 drawnHere = vec3(nearEye.x,drawn.y,nearEye.y);
        #ifdef TERRAIN_FIELDS
          vec2 off = p-landMiddle;
          vec2 reliefUV = (off+22005.)/44010.;
          float reliefRegion = 1.-smoothstep(21920.,22000.,max(abs(off.x),abs(off.y)));
          if(!submerged && reliefRegion>0. && dist>180.){
            vec4 wRel = textureGrad(worldRelief,reliefUV,pDx/44010.,pDy/44010.);
            vec2 wNxz = wRel.rg*2.-1.;
            float wNy = sqrt(max(.01,1.-dot(wNxz,wNxz)));
            vec3 wAxis = normalize(vec3(wNxz.x,wNy,wNxz.y));
            // A distant mesh draws a cliff wider than it is, over ground the map
            // calls level. There the slope of the mesh is right, or its rock would
            // smear. Take it smooth: triangle by triangle, single ones stand out.
            vec3 face = cross(vec3(pDy.x,yDy,pDy.y),vec3(pDx.x,yDx,pDx.y));
            float faceY = abs(face.y)/max(length(face),1e-9);
            // The skirts that close gaps between tiles drop straight down. They are no cliffs.
            wAxis = normalize(mix(wAxis,axis,smoothstep(.10,.32,wAxis.y-axis.y)*smoothstep(.015,.05,faceY)*smoothstep(900.,1900.,dist)));
            float flatStrip = kind>.5 ? (1.-smoothstep(-2.,18.,max(edge.x,edge.y))) : 0.;
            float reliefBlend = reliefRegion*smoothstep(180.,640.,dist)*(1.-flatStrip);
            axis = normalize(mix(axis,wAxis,reliefBlend));
            worldCurv = mix(worldCurv,wRel.b*2.-1.,reliefBlend);
          }
        #endif
        float slope = axis.y;
        // Within reach the slope, hollows and rubble come from the simulation.
        vec3 closeAt = vec3(0.);
        float closeHollow = 0., closeSeen = 0.;
        if(!submerged){${closeSample}}
        vec4 broad = vec4(.5);
        if(!submerged && boundary> -4.) broad = textureGrad(field,st/1610.,stDx/1610.,stDy/1610.);
        vec2 drift = vec2(51.,-65.)*(broad.b-.5)*upland;
        // Noise that sets colours must not jump from one triangle to the next, so it goes by the smooth slope.
        vec2 sheer = wallShare(axis);
        vec4 rough = submerged || sheer.x>=1. ? vec4(.5) : textureGrad(field,(st+drift)/171.,stDx/171.,stDy/171.);
        if(!submerged && sheer.x>0.){
          vec4 face = vec4(0.);
          if(sheer.y>0.) face += sheer.y*textureGrad(field,ground.zy/171.,vec2(pDx.y,yDx)/171.,vec2(pDy.y,yDy)/171.);
          if(sheer.y<1.) face += (1.-sheer.y)*textureGrad(field,ground.xy/171.,vec2(pDx.x,yDx)/171.,vec2(pDy.x,yDy)/171.);
          rough = mix(rough,face,sheer.x);
        }
        // Two unrelated scales of distortion break up both the drainage
        // pattern and the 2 m detail without discontinuities in the UVs.
        vec4 grain = vec4(.5), grit = vec4(.5);
        if(!submerged && dist<1850.){
          vec2 habitat = p+vec2(7.9,-5.6)*(rough.b-.5);
          vec4 laid = vec4(0.);
          if(sheer.x<1.) laid += (1.-sheer.x)*textureGrad(field,habitat/vec2(24.7,38.9),pDx/vec2(24.7,38.9),pDy/vec2(24.7,38.9));
          // Laid on from above it would run down a cliff in long smears, so a wall takes it from the side.
          if(sheer.x>0.){
            if(sheer.y>0.) laid += sheer.x*sheer.y*textureGrad(field,ground.zy/vec2(24.7,38.9),vec2(pDx.y,yDx)/vec2(24.7,38.9),vec2(pDy.y,yDy)/vec2(24.7,38.9));
            if(sheer.y<1.) laid += sheer.x*(1.-sheer.y)*textureGrad(field,ground.xy/vec2(24.7,38.9),vec2(pDx.x,yDx)/vec2(24.7,38.9),vec2(pDy.x,yDy)/vec2(24.7,38.9));
          }
          grain = mix(laid,grain,smoothstep(550.,1850.,dist));
        }
        // How far a face is too steep to hold snow, by the smooth slope and frayed by the grain.
        // Judged by single triangles it would cut the snow into a chequerboard.
        // Each point also tells whether it touches a wall (patch.ts), so a ledge keeps its snow back from the edge.
        float sheerFace = max(1.-smoothstep(.34,.52,slope+.16*(grain.b-.5)+.10*(rough.b-.5)),
          smoothstep(.13,.55,-species.y+.35*(grain.b-.5)+.2*(rough.b-.5)+.34*(landNoise(ground.xz*1.9+ground.y)-.5)*(1.-smoothstep(40.,130.,dist))))*(1.-smoothstep(500.,1300.,dist));
        float gravel = submerged ? 0. : 1.-smoothstep(-.45,2.15,boundary+2.6*(grain.b-.5)+.55*(grain.a-.5));
        float mineral = 0.;
        vec2 shiftNear = vec2(0.);
        float nearGround = 0., microShade = 1., screeNear = 0.;
        vec3 screeTone = vec3(1.);
        ${floorKind}
        if(!submerged && dist<96.){
          vec2 scatter = vec2(2.4,-1.3)*(rough.b-.5)+vec2(.18,.44)*(grain.b-.5);
          vec2 shiftHere;
          shiftShare = carpetPatch(here+scatter,shiftHere,shiftNext);
          mat2 turn = carpetTurn(shiftHere);
          vec2 uv = turn*(here+scatter)*.5+shiftHere;
          shiftNear = shiftHere;
          float bareBank = 1.-smoothstep(4.5,11.5,land.x+2.5*(grain.b-.5));
          float bareHigh = smoothstep(245.,285.,ground.y);
          // The simulation knows where the soil ends. Height alone is a guess.
          float soilGone = smoothstep(560.,760.,ground.y+90.*(rough.b-.5));
          #ifdef TERRAIN_FIELDS
            soilGone = mix(soilGone,smoothstep(.38,.72,textureLod(cover,vec3((off+22010.)/44020.,1.),0.).b+.3*(rough.b-.5)+.2*(grain.b-.5)),reliefRegion);
            // In the north frost breaks up the ground far below the mountains.
            // Bars of river gravel are bare too, but round and washed.
            float washed = reliefRegion*textureLod(cover,vec3((off+22010.)/44020.,0.),0.).a;
            bareHigh = max(bareHigh,soilGone*reliefRegion*(1.-smoothstep(.5,.8,washed)));
            bareBank = max(bareBank,smoothstep(.34,.62,washed+.34*(grain.b-.5)+.2*(rough.b-.5)));
          #endif
          float bareStrip = kind>=3. && kind!=4. ? (1.-smoothstep(.0,1.8,max(edge.x,edge.y))) : 0.;
          // High ground is broken rock, not the rounded gravel of a river.
          // Turf holds on gentle benches until the last of the soil runs out.
          float scree = bareHigh*(1.-gravel)*(1.-bareStrip)
            *max(1.-smoothstep(.87,.97,slope+.16*(rough.b-.5)),bareHigh>0. ? soilGone : 0.)
            // Under a forest the soil holds on any slope that the trees can climb.
            *(1.-.96*smoothstep(.20,.42,land.z+.5*(rough.b-.5)+.3*(grain.b-.5)));
          mineral = max(max(gravel,wayGravel),max(bareBank,bareStrip));
          float under = mineral>=.5 ? 1. : floorLayer;
          vec2 dx = (turn*pDx)*.5, dy = (turn*pDy)*.5;
          float contrast = 1.-smoothstep(42.,94.,dist);
          float reliefFade = 0.;
          if(dist<28.){
            nearGround = 1.-smoothstep(16.,28.,dist);
            reliefFade = nearGround*contrast*smoothstep(.62,.9,slope)*(1.-smoothstep(.5,.9,scree));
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
              // Keep the ray on the same trilinear height grid as before.
              // Only the final colour, normal and sun tap need the elongated
              // footprint, avoiding anisotropic work at each crossing.
              float span = max(length(dx),length(dy));
              uv = bedHit(uv,vec2(span,0.),vec2(0.,span),under,ray);
            }
          }
          grit = textureGrad(bed,vec3(uv,under),dx,dy);
          // Sand lies smooth, with nothing in it but a shell or two.
          if(kind==3.) grit = mix(grit,vec4(.5),.78*bareStrip);
          ${turfPatch}
          float edgeRise = grit.b-.5;
          if(mineral>.01 && mineral<.99){
            // Sample both litter and gravel layers in the thin transition band
            // and height-splat so individual pebbles poke crisply through soil.
            vec4 otherGrit = textureGrad(bed,vec3(uv,mineral>=.5 ? floorLayer : 1.),dx,dy);
            vec4 gravelGrit = mineral>=.5 ? grit : otherGrit;
            vec4 litterGrit = mineral>=.5 ? otherGrit : grit;
            edgeRise = (gravelGrit.b-litterGrit.b)*1.15;
            float bedMix = heightSplat(mineral,edgeRise+.35*(grain.a-.5),1.);
            grit = mix(litterGrit,gravelGrit,bedMix);
          }
          if(dist<24. && reliefFade>0. && sunDir.y>0. && sunDir.y<.55 && species.w<1.){
            // One blocker 6 mm sunward, measured against the same 9 mm slab.
            float blocker = textureGrad(bed,vec3(uv+turn*sunDir.xz*.003,under),dx,dy).b;
            float shadow = smoothstep(.035,.24,blocker-grit.b-.667*sunDir.y);
            microShade -= .55*shadow*reliefFade*(1.-smoothstep(16.,24.,dist))*(1.-smoothstep(.28,.55,sunDir.y));
          }
          grit.rg = (grit.rg-.5)*turn+.5;
          if(scree>.01){
            // Loose rock slides off a wall, where the granite scan takes over.
            float holds = smoothstep(.66,.84,slope);
            // On simulated ground it gathers on ledges and leaves faces bare.
            // Where one could walk there is always some of it.
            holds *= mix(1.,max(smoothstep(.2,.7,closeAt.z),.85*smoothstep(.74,.86,slope+.10*(grain.b-.5))),closeSeen);
            vec4 fall = vec4(.5);
            if(holds>.01){
              vec2 loose;
              vec4 scan = patchScan(here+scatter,pDx,pDy,5.,shiftHere,shiftNext,shiftShare,loose);
              screeNear = scree*contrast*holds;
              screeTone = clamp(scan.rgb/vec3(.270,.231,.181),vec3(.3),vec3(2.3));
              fall = mix(fall,vec4(.5+.46*loose,clamp(.5+.8*(scan.a-.5725),0.,1.),.5),holds);
            }
            grit = mix(grit,fall,scree);
          }
          grit = mix(vec4(.5),grit,contrast);
          gravel = heightSplat(gravel,edgeRise+.42*(grain.a-.5),contrast);
        }
        float pool = 0., peatPool = 0., bog = 0., hummock = 0., shore = 0., wet = 0.;
        float rock = 0., snow = 0., glint = 0., icy = 0.;
        // Level ground that frost has broken into a sheet of loose stones.
        float rubble = 0.;
        float surfaceRoughness = .94;
        float cavity = 0.;
        float skyCover = 0., beamVisibility = 1.;
        if(dist<565.){
          vec2 light = textureGrad(shadows,p/${shadeSpan}.,pDx/${shadeSpan}.,pDy/${shadeSpan}.).rg;
          float nearStand = 1.-smoothstep(360.,565.,dist);
          skyCover = (1.-light.g)*nearStand;
          // The live map resolves gaps in individual branches. Hand the
          // directional beam to the projected stand at its outer edge.
          float live = 0.;
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            vec2 receiver = abs(vDirectionalShadowCoord[0].xy - .5);
            float insideMap = 1.-smoothstep(.31,.49,max(receiver.x,receiver.y));
            live = insideMap * (1.-smoothstep(17.,40.,dist)) * directionalLightShadows[0].shadowIntensity;
          #endif
          beamVisibility = 1.-.93*(1.-live)*nearStand*(1.-light.r);
        }
        float groundHeight = .5, rutDepth = 0., iceCover = 0.;
        vec3 fracture = vec3(0.), soil = vec3(0.);
        float canopy = 0., crownWeight = 0., crownShade = 0.;
        vec3 crown = vec3(0.);
        vec2 crownNormal = vec2(0.);
        vec2 groundPbrNorm = vec2(0.);
        // The graded interior needs neither the forest nor alpine layers.
        if(submerged){
          soil = vec3(.10,.084,.065);
          wet = 1.;
        }else if(gravel<1.){
          float m = (broad.b-.5)*1.5 + rough.b-.5 + (grain.b-.5)*.52;
          float h = ground.y + 165.*m;
          float strandWidth = mix(.38,.98,smoothstep(.86,1.,slope))*(.82+.36*rough.b);
          wet = 1.-smoothstep(-.5*heightPixel,strandWidth+.5*heightPixel,ground.y+.25*m);
          float toe = land.x+8.*(rough.b-.5)+3.*(grain.b-.38);
          shore = (1.-smoothstep(2.,9.+32.*smoothstep(.33,.68,broad.b+.55*(rough.b-.5)),toe))
                * (1.-smoothstep(3.,9.,ground.y)) * smoothstep(.76,.93,slope);
          float hollowGround = clamp(worldCurv*1.4,0.,1.);
          float south = clamp(.5+axis.z*1.9,0.,1.);
          float drainage = .54*rough.b+.46*broad.b+.26*hollowGround-.22*south+.22*shore;
          #ifdef TERRAIN_FIELDS
            // 20 m texels, north at v=0. Preserve local relief between
            // samples and fade to the procedural material at the map edge.
            vec2 regionUV = (off+22010.)/44020.;
            float region = 1.-smoothstep(21920.,22000.,max(abs(off.x),abs(off.y)));
            vec4 water = textureGrad(cover,vec3(regionUV,0.),pDx/44020.,pDy/44020.);
            // Where water runs and gathers was worked out from cell to cell, in ruled lines. Read it a little to one side
            // and the other, so that no bog ends along them. The gravel lies by the real river and stays.
            vec2 aside = (52.*vec2(rough.b-.5,rough.a-.5)+13.*vec2(grain.b-.5,grain.a-.5))/44020.;
            water.rg = textureGrad(cover,vec3(regionUV+aside,0.),pDx/44020.,pDy/44020.).rg;
            vec4 coverMap = textureGrad(cover,vec3(regionUV,1.),pDx/44020.,pDy/44020.);
            drainage = mix(drainage,.72*water.g+.28*water.r+.49*(rough.b-.5),.67*region);
            // Bars and outwash the rivers left lie as bare as a beach.
            shore = max(shore,region*smoothstep(.34,.62,water.a+.34*(grain.b-.5)+.2*(rough.b-.5))*smoothstep(.76,.93,slope));
          #endif
          ${coastline}
          float glacier = land.w;
          // Soil holds on gentle benches well above the trees. Only the
          // slopes and the high ground are swept down to bare rock.
          float turfTop = 1.-smoothstep(600.,800.,h);
          #ifdef TERRAIN_FIELDS
            // The simulation knows how high plants climb here. Height alone is only a guess.
            turfTop = mix(turfTop,1.-smoothstep(.38,.72,coverMap.b+.3*(rough.b-.5)+.2*(grain.b-.5)),region);
          #endif
          // Wind strips a sharp crest to broken rock, here and there and not in a line.
          float blown = upland*smoothstep(.12,.42,-worldCurv+.5*(rough.b-.5)+.35*(grain.b-.5));
          float turf = smoothstep(.90,.975,slope+.05*(rough.b-.5))*turfTop*(1.-.85*blown);
          rock = max(1.-smoothstep(.75,.93,slope+m*.12),smoothstep(230.,520.,h)*(1.-.9*turf));
          #ifdef TERRAIN_FIELDS
            float outcrop = coverMap.b*(1.-.56*water.b);
            rubble = region*smoothstep(.4,.8,coverMap.b+.25*(rough.b-.5))*smoothstep(.86,.96,slope)*(1.-smoothstep(.5,.8,water.a));
            rock = max(rock,max(region*max(outcrop,coverMap.r)*upland,rubble));
            glacier = max(glacier,region*coverMap.g);
          #endif
          // Retain the riverbank bars. Above the valley use the warped
          // ridge field for both talus and snow accumulation.
          float seams = .68*rough.b+.32*broad.b;
          if(shore>0. || glacier>0. || kind>=3.)
            seams = textureGrad(field, p/vec2(155.,490.) + .22*(broad.ba-.5), pDx/vec2(155.,490.), pDy/vec2(155.,490.)).b;
          vec3 stones = mix(vec3(.165,.142,.115),vec3(.415,.352,.272),rough.b+.52*(seams-.5));
          float dampSlope = clamp(1.9*drainage-.28,0.,1.);
          float extent = smoothstep(.22,.88,glacier+.22*(rough.b-.5))*smoothstep(.29,.79,slope+.22*(rough.b-.5))*smoothstep(14.,52.,ground.y+60.*smoothstep(.72,.98,glacier));
          // Fully exposed stone or solid glacier ice replaces the entire organic layer.
          // Roots hold soil and moss on any slope the forest can climb. Only the
          // faces too steep for it stay bare.
          rock *= 1.-.94*smoothstep(.20,.42,land.z+.5*(rough.b-.5)+.3*(grain.b-.5))*smoothstep(.54,.66,slope);
          if(rock<1. && extent<1.){
            ${muskegBog}
            // Warm, open benches carry crimson dwarf birch and bearberry.
            // Sedge follows level ground. Convex ribs drain to pale lichen,
            // leaving the concave spruce draws cool and dark.
            ${quiltRead}
            float openings = 1.-smoothstep(.24,.78,land.z);
            float mosaic = .62*(broad.b-.5)+.84*(rough.b-.5)+.22*(grain.b-.5);
            float draw = smoothstep(mix(.42,.55,crisp),mix(.84,.71,crisp),fray+dampSlope+.48*hollowGround-.24*mosaic);
            float heath = smoothstep(mix(.08,.18,crisp),mix(.38,.28,crisp),fray+mosaic+.21*south+.16*upland-.18*dampSlope)*smoothstep(.78,.92,slope);
            float sedge = smoothstep(.88,.99,slope)*smoothstep(mix(-.19,-.10,crisp),mix(.08,-.01,crisp),fray+mosaic+.12*dampSlope);
            float lichen = smoothstep(mix(.10,.20,crisp),mix(.39,.29,crisp),fray+min(.26,-worldCurv)+.28*mosaic+.12*upland-.22*dampSlope)*smoothstep(.82,.94,slope);
            vec3 moss = mix(vec3(.064,.095,.037),vec3(.246,.155,.046),sedge*openings);
            moss = mix(moss,vec3(.132,.058,.031),heath*(.24+.42*openings));
            moss = mix(moss,vec3(.227,.246,.181),lichen*(.54+.46*openings));
            moss = mix(moss,vec3(.044,.060,.024),draw);
            moss *= (.86+.27*south+.56*mosaic)*(1.-.28*hollowGround);
            surfaceRoughness -= .04*draw;
            // Stochastic hex-tiled CC0 photogrammetry gives open clearings, meadows,
            // and low hills real organic detail while skipping dense overhead canopy.
            vec3 groundMod = vec3(1.);
            float macroVis = 1.-smoothstep(5500.,8500.,dist);
            // Both low heath and forest share this world-space repeat.
            vec2 tipsUV = p + vec2(36.,-7.)*vec2(broad.b-.5,rough.b-.5) + vec2(.19,-.13)*ground.y;
            vec2 tipsDx = (pDx+vec2(.19,-.13)*yDx)/215.;
            vec2 tipsDy = (pDy+vec2(.19,-.13)*yDy)/215.;
            vec4 lowHeath = vec4(.5,.5,.18,.43);
            float margin = kind>0. ? min(boundary,max(edge.x,edge.y)) : boundary;
            bool heathSurface = lightResponse.z>0. && margin>4.;
            if(macroVis>0.){
              // Magnified, the broad photograph is only a smear. Let it in further out.
              float photoVis = smoothstep(30.,110.,dist);
              vec4 mPhoto = vec4(.219,.147,.106,.5);
              vec2 mN = vec2(0.);
              if(photoVis>0. || heathSurface){
                vec2 mUv = (p+drift*.5)/165.;
                mPhoto = textureGrad(pbrAlbedo,vec3(mUv,3.),pDx/165.,pDy/165.);
                vec3 mRel = clamp(mPhoto.rgb/vec3(.219,.147,.106),vec3(.45),vec3(1.75));
                groundMod = mix(vec3(1.),mRel*(.78+.44*mPhoto.a),photoVis);
                if(heathSurface){
                  // Reuse the outwash normal tap for low clumps inside a
                  // cleared flight path. Keep their relief below the trees.
                  lowHeath = textureGrad(patterns,vec3(tipsUV/215.,0.),tipsDx,tipsDy);
                  mN = (lowHeath.rg-.5)*1.58;
                }else{
                  // Remove the measured mean normal of the packed outwash layer.
                  vec4 mNormS = textureGrad(pbrNormal,vec3(mUv,3.),pDx/165.,pDy/165.);
                  mN = vec2(mNormS.r-.461,.477-mNormS.g)*(2.8*photoVis);
                }
              }
              float openGround = 1.-smoothstep(.52,.82,land.z)*smoothstep(240.,620.,dist);
              float nearVis = (1.-smoothstep(38.,92.,dist))*openGround;
              if(dist<28.) groundHeight = mix(.5,grit.b,.7);
              // Twigs and leaves of the wood floor at their true size, in the
              // same patches as the relief. Open ground has plants of its own.
              float woodFloor = nearVis*max(floorLayer==0. ? 1.-floorMix : 0.,floorNext==0. ? floorMix : 0.);
              if(woodFloor>0.){
                vec2 gUv = here/2.5+shiftNear, gDx = pDx/2.5, gDy = pDy/2.5;
                vec4 gPhoto = textureGrad(pbrAlbedo,vec3(gUv,2.),gDx,gDy);
                vec2 gNorm = photoNormal(textureGrad(pbrNormal,vec3(gUv,2.),gDx,gDy).rg,2.);
                if(shiftShare>.01){
                  vec2 bUv = here/2.5+shiftNext;
                  vec4 besidePhoto = textureGrad(pbrAlbedo,vec3(bUv,2.),gDx,gDy);
                  float splat = heightSplat(shiftShare,besidePhoto.a-gPhoto.a,1.);
                  gPhoto = mix(gPhoto,besidePhoto,splat);
                  gNorm = mix(gNorm,photoNormal(textureGrad(pbrNormal,vec3(bUv,2.),gDx,gDy).rg,2.),splat);
                }
                vec3 gRel = clamp(gPhoto.rgb/vec3(.290,.248,.116),vec3(.35),vec3(2.));
                if(dist<28.) groundHeight = mix(groundHeight,gPhoto.a,.6*woodFloor);
                groundMod = mix(groundMod,gRel*(.62+.76*gPhoto.a),woodFloor);
                mN = mix(mN,gNorm,woodFloor);
              }
              // The photograph repeats every 165 m. Far off on open ground it
              // would line up in rows, so leave the broad colours to themselves.
              groundMod = mix(groundMod,vec3(1.),.88*smoothstep(1100.,3000.,dist));
              moss *= mix(vec3(1.),groundMod,.72*macroVis);
              groundPbrNorm = mN*macroVis;
            }
            if(dist<195.){
              // Moss spreads around the high points in the litter.
              // The warm end of the packed tint marks dry litter.
              float growth = clamp(3.*(grain.b-.32)+.5*(.5-grit.a),0.,1.);
              if(dist<28.) growth = heightSplat(growth,.5-grit.b+.5*(.5-groundHeight),nearGround);
              vec3 carpet = mix(vec3(.082,.052,.028),vec3(.150,.176,.060),growth);
              carpet += vec3(.137,.163,.226)*max(0.,.5-grit.a);
              carpet = mix(carpet,vec3(.225,.11,.032),clamp((grit.a-.6)*2.8,0.,1.));
              // Fallen needles gather under the fixed canopy. Let the
              // green moss show through on hummocks and around drip lines.
              float needles = smoothstep(.16,.73,skyCover+.38*(grain.b-.5)+.50*(grit.a-.5));
              float litter = needles*skyCover*(1.-smoothstep(.58,.87,groundHeight));
              vec3 duff = mix(vec3(.064,.035,.019),vec3(.228,.139,.061),
                smoothstep(.32,.77,grit.a+.38*(grain.a-.5)));
              carpet = mix(carpet,duff,litter*.87);
              // Tint the scanned relief without painting over its fine contrast.
              carpet *= clamp(groundMod,vec3(.55),vec3(1.55));
              // In the open it only stained the ground in dark smudges.
              float wooded = max(smoothstep(.05,.4,skyCover),smoothstep(.12,.42,land.z+.3*(rough.b-.5)));
              moss = mix(moss,carpet,.58*wooded*(1.-smoothstep(45.,195.,dist)));
            }
            // Drainage separates dark peat seams from the dry, raised
            // lichen before tree colours enter the composite.
            float peat = smoothstep(.34,.83,dampSlope+.31*hollowGround-.38*mosaic);
            if(dist<28.) peat = heightSplat(peat,.5-grit.b+.5*(.5-groundHeight),nearGround);
            moss *= mix(vec3(1.09,1.06,1.),vec3(.73,.80,.87),peat);
            ${muskegFloor}
            ${wedgeFloor}
            // The cleared approaches still support low heath. Recover the
            // site's ground colour without adding trees, shadows or height.
            // Keep the graded shoulder pale and let it fray into the scrub.
            if(heathSurface){
              float tufts = .86*(rough.b-.5)+.48*(grain.b-.5)+.56*(broad.b-.5);
              float regrowth = smoothstep(4.,clamp(43.+68.*tufts,18.,72.),margin);
              regrowth *= smoothstep(0.,.43,lightResponse.z)*(1.-wet)*(1.-bog);
              vec3 scrub = mix(vec3(.046,.060,.028),vec3(.112,.116,.046),
                               smoothstep(-.13,.35,tufts-.13*draw+.29*macroVis*(lowHeath.a-.43)));
              float litter = clamp(.47+3.*moss.g+.29*grain.a,.54,1.4);
              litter *= 1.+macroVis*smoothstep(55.,250.,dist)*(1.75*(lowHeath.b-.18)-.45*(lowHeath.a-.43));
              moss = mix(moss,scrub*litter,regrowth);
            }
            ${quiltFloor}
            ${floorTone}
            // Past where its leaves are drawn (sward.ts), and from the air, a meadow is their colour.
            if(bluejoint>.05){
              float standing = smoothstep(.12,.5,bluejoint*(.6+.8*rough.b)+.4*(grain.b-.5));
              float sere = smoothstep(.24,.82,.42+.9*(broad.b-.5)+.7*(rough.b-.5)+.3*(grain.b-.5));
              vec3 leaves = mix(vec3(.118,.16,.05),vec3(.315,.244,.088),sere)*(.6+.36*grain.a+.3*(rough.b-.5));
              moss = mix(moss,leaves,standing*mix(.45,.92,smoothstep(25.,85.,dist)));
            }
            // Low spruce and riparian brush fill the gaps between the upright
            // cards. Rise into the sunlit crown layer as their coverage recedes.
            if(land.z>0. || species.y>0.){
              float cover = smoothstep(.04,.75,land.z+.22*(rough.b-.5));
              if(cover>0.){
                float brush = max(0.,-species.x);
                // Smooth height fields keep the crown pattern from stretching into bands.
                // Rotate the large stands off the crown grid, then undo the rotation
                // on their normals. Both projections stay fixed to the world.
                mat2 turn = mat2(.8,.6,-.6,.8);
                vec2 standUV = turn*p + vec2(-.27,.36)*ground.y + vec2(71.,43.)*(broad.b-.5);
                vec4 clump = textureGrad(patterns,vec3(standUV/577.,0.),(turn*pDx+vec2(-.27,.36)*yDx)/577.,(turn*pDy+vec2(-.27,.36)*yDy)/577.);
                // Break coarse vertex-interpolated forest edges into real stand
                // clumps and shed canopy crisply off steep rocky ribs.
                float rockRib = smoothstep(.45,.71,slope+.30*(clump.a-.43)+.16*(rough.b-.5)+.10*(grain.b-.5));
                cover = smoothstep(.08,.68,land.z+.28*(clump.a-.43)+.18*(rough.b-.5))*rockRib;
                moss *= 1.-cover*(.34+.42*clump.a);
                // Real trees stand out to two kilometres, the small ones to one. Paint the
                // ground under them early, so it is dark forest wherever they thin out.
                float distant = smoothstep(550.,${canopyHandoff}.,dist);
                canopy = .99*cover*mix(distant,1.,lightResponse.w);
                if(canopy>0.){
                  // Past three kilometres single crowns blur into a flat green. The rotated
                  // stands take over, joined farther out by the same print four times as
                  // large. A far hillside keeps a grain of a few pixels at every range.
                  bool remote = dist>5000.;
                  float print = remote ? 1190. : 290.;
                  float crisp = remote ? smoothstep(5000.,7000.,dist) : 1.-smoothstep(3200.,5000.,dist);
                  // Bend the repeat gently over whole stands. Faster warps shear
                  // round crowns into fur.
                  vec2 crownUV = (p+vec2(17.,-11.)*(broad.b-.5))/print;
                  vec2 crownDx = pDx/print, crownDy = pDy/print;
                  vec4 tips = heathSurface && macroVis>0. ? lowHeath : textureGrad(patterns,vec3(crownUV,0.),crownDx,crownDy);
                  float parallaxW = canopy*(1.-smoothstep(2600.,4200.,dist));
                  if(parallaxW>.01){
                    #ifdef WX_CLOUD_LIGHT
                      vec3 cView = -wxRay/max(dist,.001);
                    #else
                      vec3 cView = toEye/max(dist,.001);
                    #endif
                    // March the sightline down through a 14 m slab of crowns, so
                    // each spire stands up, overlaps the next and hides its foot.
                    // The slab lies on the slope, so a hillside seen from across the
                    // valley is looked into, not along. Else its crowns run in streaks.
                    float climb = cView.y+dot(axis.xz,cView.xz)/max(axis.y,.3);
                    vec2 topShift = (cView.xz/max(abs(climb),.30))*(14./print)*parallaxW;
                    vec4 above = vec4(.5,.5,0.,.43);
                    float aboveH = 1.;
                    for(float k=1.;k<=5.;k++){
                      float h = 1.-k/5.6;
                      vec4 hit = textureGrad(patterns,vec3(crownUV+topShift*h,0.),crownDx,crownDy);
                      if(hit.b>=h){
                        float f = clamp((hit.b-h)/max(hit.b-h+aboveH-above.b,1e-4),0.,1.);
                        tips = mix(hit,above,f*.5);
                        crownUV += topShift*mix(h,aboveH,f);
                        break;
                      }
                      above = hit;
                      aboveH = h;
                    }
                  }
                  float castShade = 0.;
                  if(sunDir.y>.02 && dist<14000.){
                    // One directional sun-blocker tap casts crisp shadows across crowns and pockets.
                    float sunStep = clamp(.018/max(sunDir.y,.16),.012,.055);
                    float sunBlock = textureGrad(patterns,vec3(crownUV+sunDir.xz*sunStep,0.),crownDx,crownDy).b;
                    castShade = crisp*smoothstep(.06,.34,sunBlock-tips.b-.35*sunDir.y)*(1.-smoothstep(9000.,14000.,dist));
                  }
                  tips = mix(vec4(.5,.5,.18,.43),tips,crisp);
                  // Neighbouring tree height survives mip filtering. Low
                  // crowns inside a stand see less sky than its outer tips.
                  float shelter = .57*tips.a+.43*clump.a;
                  float height = tips.b+mix(1.15,.52,crisp)*clump.b-.63*.18*(1.-crisp);
                  float pocket = smoothstep(.04,.67,shelter-.73*height);
                  vec2 standNormal = (clump.rg-.5)*turn;
                  crownNormal = (tips.rg-.5)*1.66 + standNormal*mix(2.3,1.28,crisp);
                  // Only attenuate the direct sun. The shaded flank follows
                  // the live azimuth, including on the rotated stand layer.
                  float facingSun = dot(standNormal+.36*crownNormal,sunDir.xz);
                  crownShade = smoothstep(.08,.78,.64*pocket+.29*shelter-facingSun-.27*sunDir.y);
                  crownShade = max(crownShade,.88*castShade);

                  // Cool, sheltered spruce draws alternate with lighter
                  // benches. Group the surveyed hardwood share into stands
                  // without planting autumn colour on pure conifer slopes.
                  float vigour = smoothstep(.17,.79,.63*rough.b+.37*broad.b+.36*(clump.a-.43)-.16*draw);
                  vec3 spruce = mix(vec3(.019,.043,.033),vec3(.098,.142,.055),vigour);
                  vec3 gold = mix(vec3(.178,.119,.021),vec3(.318,.243,.04),vigour);
                  // Birch and aspen spread twice as wide as spruce, so they show more than their share.
                  float hardwood = 1.8*max(0.,species.x)/(1.+.8*max(0.,species.x));
                  float standBias = 2.25*(clump.a-.43)+1.15*(rough.b-.5);
                  float leaf = smoothstep(0.,.82,hardwood+standBias*hardwood*(1.-hardwood));
                  vec3 tree = mix(spruce,gold,leaf*.92);
                  vec3 scrub = mix(vec3(.144,.145,.038),vec3(.091,.095,.032),smoothstep(15.,36.,toe));
                  tree = mix(tree,scrub,brush);
                  tree *= (.13+1.62*height)*(1.-.56*pocket);
                  crown = tree;
                  crownWeight = canopy;
                  moss = mix(moss,tree,canopy);
                }
              }
            }
            float burnCover = 0.;
            ${succession}
            crownWeight *= 1.-burnCover;
            if(dist<420.){
              // Thin paths follow the dry bench above the cut, disappearing in bogs.
              float path = abs(land.x-36.-41.*broad.b-5.*rough.b);
              path += .35*(grit.b-.5)+.45*(grain.b-.5);
              float trail = (1.-smoothstep(.20,.60+dist*.001,path))*(1.-smoothstep(120.,420.,dist));
              float pathCover = trail*(1.-bog)*smoothstep(.88,.99,slope);
              // Feet wear through to brown earth, lighter where it dries.
              vec3 trodden = mix(vec3(.066,.043,.024),vec3(.150,.104,.058),smoothstep(.3,.7,grain.b+.5*(grit.b-.5)));
              moss = mix(moss,trodden,.9*pathCover);
              crownWeight *= 1.-pathCover;
            }
            soil = moss;
            if(shore>0.){
              float bar = smoothstep(.34,.69,seams+.24*(grain.b-.4));
              if(dist<28.){
                shore = heightSplat(shore,grit.b-groundHeight,nearGround);
                bar = heightSplat(bar,grit.b-.5,nearGround);
              }
              float cut = smoothstep(2.,6.,toe)*(1.-smoothstep(7.,14.,toe))*smoothstep(.4,.64,broad.b);
              // Silt dries pale where it lies thick, in broad drifts and never in streaks.
              bar = mix(bar,.5,.45*(1.-coast));
              vec3 silt = mix(vec3(.168,.122,.078),vec3(.435,.348,.235),bar);
              #ifdef TERRAIN_FIELDS
                silt *= 1.+.42*region*(water.a-.5);
              #endif
              vec3 strand = mix(silt,stones,bar)*(1.-.56*cut);
              // The sea washes out the silt and leaves grey sand, with shingle above.
              float shingle = smoothstep(.30,.62,bar*.55+.34*smoothstep(.3,1.5,ground.y)+.5*(rough.b-.5));
              strand = mix(strand,mix(vec3(.158,.152,.138),vec3(.205,.204,.198),shingle)*(.72+.56*seams),coast);
              // Underfoot a bar is what the river bed is: washed stones the size of a fist, with sand
              // settled among them in drifts. The broad stains above would lie on them like marble.
              float underfoot = 1.-smoothstep(16.,60.,dist);
              if(underfoot>0.){
                vec4 cob = textureGrad(pbrAlbedo,vec3(nearEye/2.5,5.),pDx/2.5,pDy/2.5);
                vec2 cobLean = photoNormal(textureGrad(pbrNormal,vec3(nearEye/2.5,5.),pDx/2.5,pDy/2.5).rg,5.);
                float drifted = smoothstep(.44,.66,.6*rough.b+.4*grain.b+.35*(.5-cob.a));
                vec3 washed = mix(vec3(.225,.200,.168),vec3(.196,.193,.186),coast)*clamp(cob.rgb/vec3(.270,.231,.181),vec3(.3),vec3(2.2))*(.55+.8*cob.a);
                washed = mix(washed,mix(vec3(.245,.208,.152),vec3(.158,.152,.138),coast)*(.86+.28*grit.b),.85*drifted);
                strand = mix(strand,washed*(.86+.28*seams),underfoot);
                groundPbrNorm = mix(groundPbrNorm,cobLean*(1.-.8*drifted),shore*underfoot);
              }
              if(dist<320. && underfoot<1.){
                // Modulate riverbank cobbles with Layer 1 photogrammetry so the
                // dry/damp bank matches the warm pebbles below y = 0.48 m.
                float cobbleVis = 1.-smoothstep(140.,320.,dist);
                // The same stones as underfoot, laid larger and turned, so the two never line up.
                const mat2 lay = mat2(.8,.6,-.6,.8);
                vec2 cUv = lay*p/7.7, cDx = lay*pDx/7.7, cDy = lay*pDy/7.7;
                vec4 cPhoto = textureGrad(pbrAlbedo,vec3(cUv,5.),cDx,cDy);
                float cLum = clamp(dot(cPhoto.rgb,vec3(.3,.58,.12))/.237,.55,1.55);
                vec3 cTint = mix(vec3(1.),clamp(cPhoto.rgb/vec3(.270,.231,.181),vec3(.65),vec3(1.45))*(.72+.52*cPhoto.a),.62*cobbleVis);
                strand *= mix(vec3(1.),cTint*mix(1.,.84+.32*cLum,.35*cobbleVis),1.-underfoot);
                vec2 cNorm = photoNormal(textureGrad(pbrNormal,vec3(cUv,5.),cDx,cDy).rg,5.)*lay;
                groundPbrNorm = mix(groundPbrNorm,cNorm,shore*cobbleVis*.75*(1.-underfoot));
              }
              soil = mix(moss,strand,shore);
              crownWeight *= 1.-shore;
            }
            ${muskegPool}
            peatPool = pool;
            ${wedgePool}
            crownWeight *= 1.-pool;
            #ifdef TERRAIN_FIELDS
              // Beyond the reach of drawn rivers, and where a coarse tile
              // misses a shore, the ground wears the water that lies on it.
              if(region>0. && dist>200.){
                vec2 lying = farWater(p,pDx,pDy,textureGrad(cover,vec3(regionUV,2.),pDx/44020.,pDy/44020.).a);
                float reach = region*smoothstep(200.,290.,dist), open = lying.x*reach;
                // The bank stays dark where waves and floods wet it.
                soil *= 1.-.38*reach*(1.-open)*smoothstep(.1,.29,lying.y);
                float gully = 0.;
                if(open>0.){
                  // Only a lake fills a quarter of a kilometre. It is deep and clear.
                  // A river carries silt, and thins to its bed along the banks.
                  float lake = smoothstep(.55,.95,textureLod(cover,vec3(regionUV,2.),3.5).a);
                  float deep = smoothstep(.34,.8,lying.y);
                  vec3 body = mix(vec3(.030,.040,.034),mix(vec3(.012,.044,.050),vec3(.006,.030,.044),lake),deep);
                  body *= 1.+.64*(rough.b-.5)+.5*(broad.b-.5)+.3*(grain.b-.5);
                  // A river that falls with its valley breaks white over the steps. The
                  // broad slope is read, since the two banks of a channel cancel out.
                  vec2 fall = textureLod(worldRelief,reliefUV,3.).rg*2.-1.;
                  // Down a gully the stream leans with the slope and mirrors the walls beside it, not the open sky.
                  gully = (1.-lake)*smoothstep(.06,.22,length(fall));
                  float broken = (1.-lake)*(1.-frozenWater)*smoothstep(.05,.16,length(fall))
                    *smoothstep(.52,.80,.7*grain.b+.3*rough.b+.3*(grain.a-.5));
                  body = mix(body,vec3(.36,.43,.45),.75*broken*(1.-.35*gully));
                  // Close to shore it mirrors the hills behind as much as the sky.
                  // Wind roughens it in lanes, which turn dark or bright together.
                  float lanes = clamp(.35+.8*rough.b+.5*grain.b,.3,1.5);
                  pool = max(pool,open*(1.-frozenWater)*mix(.34,.62,smoothstep(1500.,7000.,dist))*lanes*(1.-.8*broken)*(1.-.92*gully));
                  soil = mix(soil,mix(body,vec3(.62,.69,.76),frozenWater),open);
                  // The ground under it has no say in its waves.
                  rough = mix(rough,vec4(.5),.8*open);
                  broad = mix(broad,vec4(.5),.9*open);
                  grain = mix(grain,vec4(.5),.8*open);
                  groundPbrNorm *= 1.-open;
                  closeAt *= 1.-open;
                  closeHollow *= 1.-open;
                }
                axis = normalize(mix(axis,vec3(0.,1.,0.),open*(1.-.9*gully)));
                crownWeight *= 1.-open;
                rock *= 1.-open;
              }
            #endif
          }
          #ifdef TERRAIN_FIELDS
          if(wayLine.x<900.){
            vec2 way = wayLine;
            float off = abs(way.x)+.7*(grain.b-.5)+.5*(rough.b-.5);
            float foot = max(length(pDx),length(pDy));
            // Brush is cut back along both sides. Grass and fireweed take over.
            float verge = (1.-smoothstep(way.y+1.5,way.y+6.,off))*step(off,900.)*min(1.,12./max(foot,.01));
            crownWeight *= 1.-verge;
            // Ditches drain the ground a road stands on.
            pool *= 1.-verge;
            bog *= 1.-verge;
            soil = mix(soil,mix(vec3(.105,.098,.038),vec3(.185,.152,.066),rough.b+.5*(grain.b-.5)),.62*verge);
            float bedCover = (1.-smoothstep(way.y-.3-.5*foot,way.y+.3+.5*foot,off))*min(1.,2.*way.y/max(foot,.01))*step(off,900.);
            if(bedCover>0.){
              float road = smoothstep(1.4,2.2,way.y);
              // Two wheel tracks packed smooth, with a crown of weeds between.
              // A trail is one trodden line of dark earth.
              float rut = mix(abs(way.x),abs(abs(way.x)-.95),road);
              float worn = 1.-smoothstep(.22+foot,.62+foot,rut+.25*(grain.b-.5));
              vec3 grit = mix(vec3(.192,.158,.118),vec3(.352,.302,.238),.5*rough.b+.5*grain.b);
              vec3 earth = mix(vec3(.082,.058,.038),vec3(.168,.124,.082),grain.b);
              vec3 bedTone = mix(earth,grit,road)*mix(.86,1.13,worn);
              float weeds = road*smoothstep(.38,.62,.55*grain.b+.45*grit.b)*(1.-smoothstep(.16,.48,abs(way.x+.5*(rough.b-.5))+.7*(grain.b-.5)))*(1.-smoothstep(.3,1.2,foot));
              bedTone = mix(bedTone,vec3(.092,.096,.036),.7*weeds);
              if(dist<900.){
                // Loose stones and packed fines, as on the runways.
                vec4 stone = textureGrad(pbrAlbedo,vec3(p/16.,3.),pDx/16.,pDy/16.);
                float fines = clamp(dot(stone.rgb,vec3(.3,.58,.12))/.16,.68,1.32)*(.86+.28*stone.a);
                bedTone *= mix(1.,fines,.6*smoothstep(10.,30.,dist)*(1.-smoothstep(450.,900.,dist)));
              }
              soil = mix(soil,bedTone,bedCover);
              groundPbrNorm *= 1.-.7*bedCover*worn;
              rock *= 1.-bedCover;
            }
          }
          #endif
          // Under whole turf a trace of rock never shows, yet costs as much as a cliff.
          rock *= smoothstep(.15,.22,rock);
          float rockBase = rock;
          ${highCountry}
          ${tideline}
          iceCover = max(iceCover,extent);
          crownWeight *= (1.-rockBase)*(1.-extent);
          glint = iceLight;
          if(kind>=2.){
            // A drag smooths the ice. Drifts and melt eat in from the sides and leave no straight edge.
            float worn = kind==4. ? 9.*(rough.b-.5)+7.*(grain.b-.5)+2. : kind==3. ? 9.*(rough.b-.5)+6.*(grain.b-.5)+1.5 : 2.5*(grain.b-.5);
            float runway = 1.-smoothstep(kind>=3. ? -3. : -.5,kind>=3. ? 4. : 1.65,max(edge.x,edge.y)+worn);
            if(dist<28.) runway = heightSplat(runway,grit.b-groundHeight,nearGround);
            vec3 paths = wheelPaths(strip.xy+vec2(.05*(grain.b-.5),0.),strip.w-kind*1000.);
            float track = paths.x;
            float rut = (1.-smoothstep(.045,.17+dist*.0006,track))*runway*paths.z;
            rut *= (1.-smoothstep(90.,325.,dist))*(.6+.62*rough.b);
            rutDepth = rut;
            if(kind==4.) iceCover = max(iceCover,runway);
            grain.r += .35*rut*paths.y;
            // Sand lies smooth. Relief meant for turf and stones would shade it in blue veins.
            if(kind==3.){ grain.rg = mix(grain.rg,vec2(.5),.8*runway); rough.rg = mix(rough.rg,vec2(.5),.8*runway); groundPbrNorm *= 1.-runway; }
            float wear = .15*paths.z*(1.-smoothstep(.05,.28,track))+.13*(1.-smoothstep(.5,3.8,delta.x));
            vec3 runwayColor = kind==2. ? vec3(.215,.198,.078) : kind==3. ? vec3(.39,.319,.21)*(.84+.32*rough.b)*(.92+.16*grain.b) :
              kind==4. ? mix(vec3(.47,.60,.655),vec3(.60,.70,.745),smoothstep(.35,.65,.6*rough.b+.4*grain.b))*(.86+.28*grit.b) : stones*1.34;
            soil = mix(soil,runwayColor*(1.-wear-.23*rut),runway);
            surfaceRoughness = mix(surfaceRoughness,kind==4. ? .30+.34*grain.b : .9,runway);
            cavity *= 1.-runway;
            rock *= 1.-runway;
            glint *= 1.-runway;
            crownWeight *= 1.-runway;
          }
        }
        float detail = 1.+.49*(grain.b-.5)+.26*(grain.a-.5)+1.27*(grit.b-.5);
        if(gravel>0.){
          // Two wandering wheel paths and a curved taxi line on the apron.
          float across = strip.x+.54*(rough.b-.5)+.085*(grain.b-.5);
          vec3 paths = kind>0. ? wheelPaths(vec2(across,strip.y),strip.w-kind*1000.) : vec3(abs(abs(across)-1.07),1.,1.);
          float track = paths.x;
          float line = abs(across);
          if(land.y<4.){
            float taxi = p.y-10.+.014*(p.x+23.)*(p.x+23.)+.19*(rough.b-.5);
            float fade = max(0.,abs(p.x+27.5)-21.5);
            track = min(track,abs(abs(taxi)-1.07)+fade);
            line = min(line,abs(taxi)+fade);
          }
          float wear = (1.-smoothstep(.04,.27+.0007*dist,track))*(1.-smoothstep(80.,285.,dist));
          wear *= clamp(.81+1.55*(grain.b-.5)+.44*(grain.a-.5),.18,1.);
          if(land.y>=4.) wear *= paths.z;
          rutDepth = mix(rutDepth,wear,gravel);
          float traffic = 1.-smoothstep(.7,5.4,line);
          float damp = smoothstep(.54,.78,.5+.72*(grain.b-.5)+1.04*(rough.b-.5)+.075*(grain.a-.5));
          // Grading leaves long overlapping strips of compacted fines.
          // Let their edges wander and break up across the runway. The
          // apron sees turning traffic rather than parallel grader passes.
          float runway = 1.-smoothstep(-1.,2.,max(edge.x,edge.y));
          float pass = across/3.4+.27*(rough.b-.5)+.075*(grain.a-.5);
          float ridge = abs(fract(pass)-.5);
          float resolve = 1.-smoothstep(.1,1.6,max(length(pDx),length(pDy)));
          float berm = (1.-smoothstep(.01,.092,ridge))*resolve*runway;
          float compact = clamp(.16+.44*traffic+.42*wear-.32*berm,0.,1.);
          vec3 base = mix(vec3(.248,.209,.163),vec3(.165,.148,.128),compact);
          base += vec3(.081,.028,-.042)*(grit.a-.5);
          base *= 1.-.35*(rough.b-.5)-.19*damp-.22*wear+.065*berm;
          float gravelMid = smoothstep(14.,36.,dist)*(1.-smoothstep(450.,950.,dist));
          if(gravelMid>0.){
            // Mid-scale Layer 3 aggregate keeps runway gravel crisp past 15 m.
            vec2 gUv = p/16.;
            vec4 gMidA = textureGrad(pbrAlbedo,vec3(gUv,3.),pDx/16.,pDy/16.);
            vec4 gMidN = textureGrad(pbrNormal,vec3(gUv,3.),pDx/16.,pDy/16.);
            float gLum = clamp(dot(gMidA.rgb,vec3(.3,.58,.12))/.16,.68,1.32);
            base *= mix(1.,gLum*(.86+.28*gMidA.a),.55*gravelMid);
            vec2 gMidNorm = vec2(gMidN.r-.461,.477-gMidN.g)*2.2;
            groundPbrNorm = mix(groundPbrNorm,gMidNorm*gravelMid,gravel);
          }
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
        if(closeSeen>0.){
          float held = (1.-gravel)*(1.-.8*max(snow,iceCover));
          float fallen = held*smoothstep(.35,.95,closeAt.z)*(1.-.7*crownWeight)*(1.-.9*rubble);
          soil = mix(soil,mix(vec3(.168,.146,.118),vec3(.33,.29,.235),rough.b)*(.8+.4*grain.a),.45*fallen);
          // Rills and joints lie in their own shade and keep the damp.
          detail *= 1.-held*(.62*smoothstep(.02,.34,closeHollow)-.16*smoothstep(.03,.3,-closeHollow));
        }
        // Ground wetness and snow retention use the fraction of open
        // canopy. They must not follow the camera's live-shadow handoff.
        float exposure = 1.-.68*skyCover;
        float shadeScale = mix(max(.16,detail),1.,max(pool,max(snow,iceCover))*.82)
          * (1.-wet*.48);
        diffuseColor.rgb = soil * shadeScale;
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        axis = normalize(vec3(axis.x-closeAt.x*axis.y,axis.y,axis.z-closeAt.y*axis.y));
        ${trackGround}
        float standing = 0., slick = 0., ice = 0., rainBed = 0.;
        #ifdef WX_CLOUD_LIGHT
          float rim = max(edge.x,edge.y);
          if(drainedStrip(kind) && !submerged && wxFrozen==0.) rainBed = 1.-smoothstep(-.25,.5,rim);
          ${groundMud}
          // Rain on graded ground follows the same hollows the tyres cross.
          // In the distance fade the reflection before those hollows alias.
          if(rainBed>0. && dist<480. && wxTemp>.0065*ground.y){
            float mm = stripWater(p,strip.xy,rim,kind,max(wxHaze.z,wxLying.y));
            float footprint = max(length(pDx),length(pDy));
            vec3 trail = vec3(0.);
            if(mm>0. && sweepCount>0 && dist<65.){
              trail = tyreWake(p,mm)*(1.-smoothstep(40.,65.,dist));
              mm *= 1.-trail.x;
            }
            float sheet = smoothstep(0.,.85+min(5.,3.*footprint),mm)*(1.-smoothstep(240.,480.,dist));
            sheet *= (1.-max(snow,iceCover))*(1.-wxDust)*(1.-pool);
            // The tops of the stones show in the hollow the tyre leaves.
            sheet *= 1.-.87*max(0.,trail.x);
            standing = max(standing,sheet);
            diffuseColor.rgb *= 1.-.45*sheet;
            axis = normalize(mix(axis,vec3(trail.y,1.,trail.z),.98*sheet));
          }
        #endif
        float groundShare = (1.-crownWeight)*(1.-pool);
        // Water in the soil darkens it long after the surface has drained.
        // A coherent film survives on low benches and down in the hollows.
        // Fresh rain beads on a face even when it runs off immediately.
        float hollow = smoothstep(.12,.88,.4+.65*worldCurv+.45*cavity+.2*(.5-grain.b));
        float hold = smoothstep(.83,.995,slope)*hollow;
        float bareStone = rock*(1.-max(iceCover,snow));
        float moisture = wet;
        float filmWater = wet;
        #ifdef WX_CLOUD_LIGHT
          float exposed = (1.-max(iceCover,snow))*(1.-wxDust);
          moisture = max(moisture,max(wxHaze.z,wxSoaked)*exposed);
          float beads = mix(.24,.64,bareStone);
          float fresh = wxHaze.z*mix(beads,1.,hold);
          float seep = wxSoaked*hold*mix(.64,.92,gravel);
          filmWater = max(filmWater,max(fresh,seep)*exposed);
        #endif
        float filmRoughness = mix(surfaceRoughness,min(.42,surfaceRoughness),filmWater);
        // Broken rock reflects in many directions once the individual faces
        // are too small to see. Keep the polished faces when close.
        float dryFloor = .34+(.17+.16*bareStone*(1.-hold))*smoothstep(75.,850.,dist);
        float perceptual = max(filmRoughness,dryFloor);
        float puddle = 0.;
        if(dist<28. && !submerged){
          float loose = (1.-rock)*(1.-smoothstep(.1,.5,max(snow,iceCover)));
          float nearLoose = nearGround*loose;
          if(nearLoose>0. && moisture>0.){
            float depression = .5-grit.b+.26*(.5-groundHeight)+.24*cavity
                             +.14*worldCurv+.20*rutDepth+.16*(.5-grain.b);
            float filled = smoothstep(.17,.24,depression+.10*moisture);
            float basin = smoothstep(.96,.997,slope)*(1.-smoothstep(.49,.59,grit.b));
            puddle = filled*basin*smoothstep(0.,.55,moisture)*groundShare*(1.-rainBed);
          }
          float bankSlope = wet*(1.-smoothstep(.94,.985,slope));
          float dampBase = mix(max(surfaceRoughness,dryFloor),max(.54,filmRoughness),bankSlope);
          perceptual = mix(perceptual,mix(dampBase,.09,puddle),nearLoose);
          puddle *= nearLoose;
          diffuseColor.rgb *= 1.-.12*puddle;
        }
        // Wet mud shines, and open water or ice shines more. Far off, waves roughen it.
        perceptual = mix(perceptual,min(perceptual,.33),slick);
        perceptual = mix(perceptual,.07+.2*ice+.1*smoothstep(60.,600.,dist),standing);
        puddle = max(puddle,standing*(1.-.3*ice));
        // Soil and plants scatter all they get. Rock, snow and ice have a surface: F0 .04 for
        // stone, .02 for ice (pbrTerrain.ts), however rough it is.
        float sheen = max(clamp((.88-perceptual)*1.8,0.,1.),mix(1.9,1.,max(snow,icy))*rock)*groundShare;
        vec2 relief = (rough.rg-.5)*.78 + (broad.rg-.5)*.62*upland + groundPbrNorm*mix(.82*(1.-canopy*.72),.65,gravel);
        // Compaction softens metre-scale relief while keeping aggregate and ruts crisp past 15 m.
        relief *= 1.-.48*gravel;
        if(dist<1850.){
          float roughness = .60+.28*shore+.22*grain.b-.38*bog*(1.-.85*hummock);
          relief += ((grain.rg-.5)*(1.05-.45*gravel)+(grit.rg-.5)*2.5)*roughness;
        }
        relief = mix(relief,crownNormal*(.94+.43*rough.b),canopy*(1.-gravel));
        vec3 bump = mix(vec3(relief.x,0.,relief.y),fracture,rock);
        bump *= (1.-.98*pool)*(1.-puddle);
        bump -= axis*dot(axis,bump);
        float bLen = length(bump);
        if(bLen>.85) bump *= .85/bLen;
        vec3 wNorm = normalize(axis+bump*mix(.86,1.38,rock));
        #ifdef WX_CLOUD_LIGHT
          vec3 rainWave = vec3(0.);
          float openWater = max(standing,min(pool,peatPool));
          if(wxDrops.y>0. && openWater>0. && dist<24. && wxFrozen==0. && wxTemp>.0065*ground.y){
            float foot = max(length(pDx),length(pDy));
            rainWave = wxWaves(p,wxDrops,openWater*(1.-wxRoofed(ground+vec3(0.,.012,0.))),foot);
            wNorm = normalize(wNorm+vec3(rainWave.x,0.,rainWave.y));
          }
        #endif
        // Filter the reflection over the pixel, including the actual
        // normal-map detail. Mixing lobe widths keeps a level pool sharp.
        vec3 dxN = dFdx(wNorm), dyN = dFdy(wNorm);
        float variance = dot(dxN,dxN)+dot(dyN,dyN);
        float alpha = perceptual*perceptual;
        float filteredAlpha = terrainWidth(alpha,variance,puddle);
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
        TerrainMaterial material = TerrainMaterial(diffuseColor.rgb,filteredAlpha,
          submerged ? 0. : sheen,sunlit*selfShade);
        material.sunVisibility *= beamVisibility*(1.-.62*crownWeight*crownShade);
        if(dist<24.) material.sunVisibility *= microShade;
      `,
        )
        .replace(
          '#include <lights_fragment_end>',
          `
        #include <lights_fragment_end>
        float skyView = clamp(.5+.5*wNorm.y,0.,1.);
        float skyAO = lightResponse.x*(1.-.50*recess)*(1.-.61*skyCover);
        // A wall in shade still faces a whole sunlit valley. However many hollows it has, each only
        // dims it a little further, and never to black.
        skyAO = mix(skyAO,max(skyAO,.62+.25*skyAO),rock);
        float wall = rock*(1.-sunlit*.84);
        vec3 bounce = mix(vec3(1.),vec3(.86,.92,1.02)*(.52+.77*skyView),wall);
        reflectedLight.indirectDiffuse *= skyAO*bounce
          * (1.+vec3(.12,.24,.36)*snow*lightResponse.y);
        reflectedLight.indirectSpecular *= skyAO*skyView*(1.-standing);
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
        #ifdef WX_CLOUD_LIGHT
          // Roads and graded fields can drain a pool after it was formed.
          peatPool = min(peatPool,pool);
          ${mudSky}
          // The distant river and lake approximation still uses its own sky.
          vec3 poolLight = (pool-peatPool)*wxLight;
        #else
          vec3 poolLight = vec3(pool);
        #endif
        if(pool>0.){
          float grazing = 1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          float fresnel = grazing*grazing;
          outgoingLight += poolLight*vec3(.36,.49,.62)*(.02+.86*fresnel*fresnel);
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
  const tiles = stream(scene, material, waterPool, understory(branches, shadows, pbr.normal), ridges.record, stands)
  const rocks = rockField(scene, pbr, fields && { ...fields, snowlineShiftM: { get value() { return season().snowlineShiftM } } }), strewn = shoreField(scene, pbr)
  const fronts = calving(scene, pbr)
  material.addEventListener('dispose', fronts.dispose)
  const update = Object.assign((eye: T.Vector3, view?: T.Vector3) => {
    tiles(eye, view)
    rocks(eye)
    strewn(eye)
    fronts(eye)
  }, {
    /** What the ground is drawn with, for whatever is heaped on it. */
    material,
    preparePuddles: puddles.prepare,
    wheelWater,
    firm: fronts.firm,
    pendingTiles: () => tiles.pendingTiles() + (rocks.pending() || strewn.pending() ? 1 : 0) + (fronts.pending() ? 1 : 0),
    pendingGroves: () => tiles.pendingGroves(),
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
