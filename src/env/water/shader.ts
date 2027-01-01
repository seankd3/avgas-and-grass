import { keelShader } from './wake'
import { plunge } from './plunge'
import { localWind, windSea } from './wind'
import { wetLine } from './wetLine'
import { hydraulics } from './hydraulics'
import { sierraOptics } from './sierraOptics'
import { seaFragment, seaVertex } from './seaWaves'
import { reflectionUV } from '../../render/reflection'
import { sunkenSolids } from './sunken'
import { closeLib, closeLift } from '../close/seat'

export const vertexShader = /* glsl */ `
  uniform mat4 textureMatrix;
  attribute vec4 flow;
  attribute float response;
  uniform float stageM, discharge, mirrorLevel;
  uniform bool freeze;
  varying float frozen, stage, tributary;
  flat varying float gravelPass;
  attribute vec2 lane;
  varying vec4 mirror, channel;
  varying vec3 world;
  varying vec2 wind;
  varying float fall, lake, heave;
  uniform sampler2D waves, wxField;
  #define field wxField
  // Real wind waves here. See seaAt.
  varying vec4 sea;
  ${localWind}
  ${windSea}
  ${hydraulics}
  ${seaVertex}
  ${closeLib}
  ${closeLift}
  void main(){
    wind = windAt(position.xz);
    world = position;
    frozen = freeze && response < 0. ? 1. : 0.;
    // Raised water encodes tributary shading weight in lane.x [1000, 1001]
    // so applyRaisedStitch can interpolate it cleanly across LOD boundaries.
    tributary = lane.x >= 999.5 ? clamp(lane.x - 1000., 0., 1.) : 0.;
    stage = max(0.,response) * stageM;
    if(flow.w>=0.) world.y += stage;
    float still = world.y;
    lake = lane.x >= 999.5 ? 1.-tributary : response < 0. ? 1. : 0.;
    fall = max(0.,abs(lane.y)-1.);
    float range = distance(position,cameraPosition);
    // The stones of a bank lie on the ground, wherever that moves nearby.
    if(flow.w<0. && tributary>0.) world.y += closeLift(position.xz,range);
    sea = seaAt(position.xz)*(1.-smoothstep(0.,.3,flow.w))*(1.-frozen);
    // Only streams respond to the river stage. Lakes and salt water take the
    // waves by world position alone, so patches meet without a seam. Every patch within
    // 80 m has a grid of two metres or finer, which the shortest wave needs.
    if(sea.x+sea.y>0. && flow.w>=0. && response<=0.){
      float nearSea = 1.-smoothstep(45.,78.,range);
      float reach = nearSea*seaDepth(flow.z+stage,sea);
      if(reach>0.) world.y += reach*seaHeight(position.xz,sea);
    }
    if(flow.w>0. && frozen==0. && lane.y>0.){
      float nearGrid = 1.-smoothstep(20.,39.,range);
      float depth = flow.z+stage;
      if(nearGrid>0.){
        vec2 axis, diagonal;
        float blend;
        currentAxes(flow.xy,axis,diagonal,blend);
        float energy = rapidEnergy(length(flow.xy)*discharge,depth,fall,max(0.,flow.w-.35));
        float reach = textureLod(field,position.xz/156.,0.).b;
        world.y += .085*nearGrid*energy*standingTrain(position.xz,axis,diagonal,blend,reach,0.).z;
      }
    }
    heave = world.y-still;
    // Reflector has local +Z up, terrain patches have world +Y up.
    mirror = textureMatrix * vec4(position.x,-position.z,position.y+stage-mirrorLevel,1.);
    // MSAA can shade a covered sample at a pixel centre just outside
    // the triangle. A current fading to zero then extrapolates negative,
    // so carry the material tag separately from the smooth strength.
    gravelPass = flow.w < 0. ? 1. : 0.;
    channel = flow;
    channel.z += stage;
    // Snow lies on the banks once the lakes freeze.
    if(flow.w<0. && freeze) channel.y = 0.;
    gl_Position = projectionMatrix * (modelViewMatrix * vec4(world,1.));
  }
`

export const fragmentShader = /* glsl */ `
  uniform sampler2D tDiffuse, waves, stones;
  // The weather reads the same noise. One name for both leaves a texture
  // for the solids, and WebGL 2 promises only sixteen.
  #ifndef WX_CLOUD_LIGHT
    uniform sampler2D wxField;
  #endif
  #define field wxField
  uniform mat4 textureMatrix;
  uniform vec3 sun;
  uniform float time, direct, mirrorLevel;
  varying vec3 world;
  varying vec2 wind;
  varying float fall, lake, heave;
  varying vec4 mirror, channel, sea;

  varying float frozen, stage, tributary;
  flat varying float gravelPass;
  uniform sampler2D mirrorDepth;
  uniform vec4 inverseRow, eyeOffset;
  ${reflectionUV}
  ${windSea}
  ${hydraulics}
  ${seaFragment}
  float beam, wxReflW, solidShare;
  vec2 bedFall;
  vec3 wxReflCol;
  ${sierraOptics}
  ${sunkenSolids}
  ${wetLine}
  ${keelShader}
  uniform bool pebblesReady;
  uniform sampler2D stoneNormal, frothMap;
  vec3 gravel(vec2 p, vec2 dx, vec2 dy, vec4 light, out vec3 normal, out float tone){
    vec4 sand = textureGrad(field,p*.36,dx*.36,dy*.36);
    vec2 scale = vec2(.35,-.35);
    vec2 uv = (p+.017*(sand.rg-.5))*scale;
    vec4 stone = textureGrad(stones,uv,dx*scale,dy*scale);
    vec3 rock;
    if(pebblesReady){
      vec3 tangent = textureGrad(stoneNormal,uv,dx*scale,dy*scale).xyz*2.-1.;
      normal = normalize(vec3(tangent.x,tangent.z,-tangent.y));
      rock = stone.rgb;
    }else{
      normal = normalize(vec3(stone.b-.5,.72,.5-stone.a));
      rock = mix(vec3(.16,.18,.21),vec3(.32,.225,.135),stone.g)*stone.r;
    }
    // From the air the same few metres of stones would show over and over like
    // cloth. There only the bars and drifts among them still tell.
    float woven = smoothstep(.02,.1,.5*(length(dx)+length(dy)));
    if(woven>0.){
      float drifts = textureGrad(field,p*.071,dx*.071,dy*.071).b+textureGrad(field,p.yx*.019,dx.yx*.019,dy.yx*.019).b;
      rock = mix(rock,textureLod(stones,uv,12.).rgb*(pebblesReady ? 1. : .2)*(.45+.55*drifts),woven);
      normal = normalize(mix(normal,vec3(0.,1.,0.),woven));
    }
    tone = rock.g;
    return rock * (.52+beam*light.w*max(0.,dot(light.xyz,normal))) * (.62+.72*sand.a);
  }

  // Reset each advected patch while it has zero weight, bounding distortion
  // in shearing water without a visible jump or a single pulsing wave front.
  float parcelWeight(float t){
    return smoothstep(0.,1.,1.-abs(2.*t-1.));
  }
  vec4 drift(sampler2D map, vec2 p, vec2 dx, vec2 dy, vec2 velocity, float phase){
    vec2 t = fract(phase+vec2(0.,.5));
    vec4 a = textureGrad(map,p-velocity*(t.x-.5),dx,dy);
    vec4 b = textureGrad(map,p-velocity*(t.y-.5)+.37,dx,dy);
    vec2 blend = normalize(vec2(parcelWeight(t.x),parcelWeight(t.y)));
    return (a-.5)*blend.x+(b-.5)*blend.y;
  }

  // Transport both components in a fixed world frame, with a longer
  // correlation length along the current. The packed gradient also bends
  // the finer ripples, so thread, normal and entrained air travel together.
  vec3 ribbons(vec2 p, vec2 dx, vec2 dy, vec2 velocity, vec2 axis, float phase, float bend){
    vec2 sc = vec2(.089,.014);
    vec2 uv = (along(p,axis)+vec2(bend,0.))*sc;
    vec3 parcel = drift(field,uv,along(dx,axis)*sc,along(dy,axis)*sc,
                        along(velocity,axis)*(sc/.19),phase).rgb;
    return vec3(parcel.r*vec2(axis.y,-axis.x)+.16*parcel.g*axis,parcel.b);
  }

  // Oblique pixels cover longer stretches of the wave field. Move lost
  // normal variance into the reflected mip and the sun lobe together.
  float unresolvedWaves(float dist, float elevation){
    return smoothstep(280.,4200.,dist / max(.28,elevation));
  }

  // Give the sloping bed a soft wet margin. Do not widen the edge on
  // tidal water, where the submerged terrain may have been culled.
  float creekCoverage(float depth, float depthPixel){
    return smoothstep(0.,.24+.5*depthPixel,depth);
  }

  // A swash runs up the signed depth contour and drains back. Change
  // shading on either side of the edge, never the terrain intersection.
  float swash(float noise, float knots, float current, float ice){
    float drive = max(smoothstep(2.,18.,knots),.78*current);
    return drive*(1.-smoothstep(0.,.5,ice))*(.54+.46*sin(2.65*time+noise*14.));
  }

  // Where the spectrum resolves the sea, a crest wets the beach and a
  // trough exposes it. Only sheltered wind ripples need the local clock.
  float seaWash(float incoming, float rms, float ripple){
    float drive = smoothstep(.0,.16,rms);
    float phase = smoothstep(-.85,1.4,incoming/max(.012,rms));
    float resolved = smoothstep(.0,.035,rms);
    return (1.-resolved)*.46*ripple + resolved*(.32+.68*drive)*(.08+.92*phase);
  }

  // The tallest incoming crests spill first, in deeper water. Blend
  // over the depth footprint so one distant pixel can span the breaker.
  float spilling(float incoming, float depth, float pixel, float grade){
    float breaker = min(1.8,2.6*max(0.,incoming));
    float width = .04+.24*breaker+.5*pixel;
    float front = 1.-smoothstep(breaker-width,breaker+width,depth);
    return smoothstep(.015,.10,incoming)*front*(1.-smoothstep(.42,1.3,grade));
  }

  // The same pebbles break through the last few centimetres of water
  // and then dry on shore. Use one lighting response across the contact.
  vec3 coatStone(vec3 stone, vec3 relief, vec3 view, float wet){
    stone *= mix(1.43,.74,wet);
    float film = wet*wet*(1.-smoothstep(.0,.5,frozen));
    vec3 normal = normalize(mix(relief,vec3(0.,1.,0.),.62*film));
    float glancing = clamp(dot(normal,view),0.,1.);
    float gloss = film*(.022+.35*pow(1.-glancing,5.));
    float alignment = clamp(dot(reflect(-view,normal),sun),0.,1.);
    float shine = pow(alignment,92.)*beam*smoothstep(0.,.12,sun.y)*smoothstep(0.,.2,glancing);
    vec3 light = vec3(.28,.36,.45)+shine*vec3(2.6,2.25,1.8);
    return mix(stone,light,gloss);
  }

  // The last draining film picks up a broad, broken reflection between
  // exposed stones. Keep the relief in the glints as the bank dries out.
  vec4 wetGravel(vec3 view, float dist, float depthPixel, vec4 reach, vec2 dx, vec2 dy){
    float band = beachCoverage(world.y-stage,dist);
    if(band<=0.) return vec4(0.);
    float wash = swash(reach.b,length(wind)*1.94384,0.,frozen);
    float incoming = sea.w>0. ? seaFace(world.xz,dx,dy,sea).w : 0.;
    wash = seaWash(incoming,length(sea.xy),wash);
    float height = world.y-stage;
    float wet = beachWetness(height,depthPixel,reach.b,wash);
    float coverage = wet*band;
    if(coverage<=0.) return vec4(0.);
    // On a beach the shingle of the bed carries on up the bank.
    float ledge = smoothstep(.25,.75,channel.x);
    vec3 shingle = vec3(0.);
    if(ledge<1.){
      vec3 relief;
      float tone;
      vec3 stone = gravel(world.xz,dx,dy,vec4(sun,1.),relief,tone);
      stone = mix(stone,dot(stone,vec3(.3,.5,.2))*vec3(.98,1.,.98),.45);
      shingle = coatStone(stone,relief,view,wet);
      if(ledge<=0.) return vec4(shingle,coverage);
    }
    // Bare rock shows through. The film only darkens it and takes the light
    // of the sky, broken by the last ripples.
    vec4 ripple = textureGrad(waves,world.xz*.61,dx*.61,dy*.61);
    vec3 normal = normalize(vec3(.7*(ripple.r-.5),1.,.7*(ripple.g-.5)));
    // It drains off the high points first and lingers in the dips.
    vec4 grit = textureGrad(field,world.xz*.43,dx*.43,dy*.43);
    float film = wet*wet*(1.-smoothstep(.0,.5,frozen))*(.25+.75*smoothstep(.40,.62,grit.b+.5*(grit.a-.5)));
    float glancing = clamp(dot(normal,view),0.,1.);
    float gloss = film*(.02+.24*pow(1.-glancing,5.));
    float alignment = clamp(dot(reflect(-view,normal),sun),0.,1.);
    float shine = pow(alignment,92.)*beam*smoothstep(0.,.12,sun.y)*smoothstep(0.,.2,glancing);
    vec3 light = vec3(.28,.36,.45)+shine*vec3(2.6,2.25,1.8);
    float veil = 1.-(1.-.34*wet)*(1.-gloss);
    float share = coverage/max(.001,wet)*veil;
    float cover = mix(coverage,share,ledge);
    vec3 both = mix(shingle*coverage,light*gloss/max(.001,veil)*share,ledge);
    return vec4(both/max(.001,cover),cover);
  }

  // Beside a river or lake, by metres from the water: dark wet stones at the
  // edge, then cobbles thinning into sand, and mud where plants hold the bank.
  vec4 bankStones(vec3 view, float dist, vec4 reach, vec2 dx, vec2 dy){
    float bare = clamp(-channel.w-.05,0.,1.), clear = channel.y;
    float gone = 1.-smoothstep(65.,120.,dist);
    if(clear*gone<=0.) return vec4(0.);
    vec2 p = world.xz;
    vec3 patches = textureGrad(field,p/23.,dx/23.,dy/23.).rgb-.5;
    vec3 fine = textureGrad(field,p/3.7,dx/3.7,dy/3.7).rgb-.5;
    float off = -channel.z+1.5*patches.b+.6*fine.b;
    float spread = mix(1.7,8.2,bare)*(1.+.9*(reach.b-.5));
    float cover = 1.-smoothstep(.55*spread,spread,off);
    if(cover<=0.) return vec4(0.);
    float wet = 1.-smoothstep(.25,1.9,.7*fine.b-channel.z);
    vec3 relief;
    float tone;
    vec3 stone = gravel(p*1.7,dx*1.7,dy*1.7,vec4(sun,1.),relief,tone);
    // The flood drops big stones first. Sand and silt settle behind them.
    float sorted = smoothstep(-.06,.26,.09*(off-1.6)+patches.g+.35*patches.r)*smoothstep(.5,1.8,off);
    float light = .52+beam*max(0.,sun.y+.35*(fine.r*sun.x+fine.g*sun.z));
    vec3 sand = mix(vec3(.205,.176,.128),vec3(.150,.134,.108),smoothstep(-.12,.16,patches.r))*light*(1.+.5*fine.b);
    vec3 mud = vec3(.062,.046,.030)*light*(1.+1.1*fine.b);
    // Tips of the largest cobbles still stand out of the sand.
    float buried = sorted*(1.-.55*smoothstep(.10,.26,tone)*(1.-sorted));
    vec3 ground = mix(mix(stone,vec3(dot(stone,vec3(.3,.5,.2))),.35)*.82,sand*.8,buried);
    ground = mix(ground,mud,(1.-bare)*smoothstep(-.10,.10,patches.g+.25*fine.r+.06*(off-.5)));
    vec3 damp = coatStone(ground/1.43,mix(relief,vec3(0.,1.,0.),buried),view,wet);
    // Let the living ground fray into the strip instead of meeting it in a line.
    return vec4(damp,cover*clear*gone);
  }

  float exposedStone(float depth, float slope, float tone, float wash, float dist){
    float crown = smoothstep(.42,.94,slope)*smoothstep(.014,.14,tone);
    float lip = .035+.085*crown-.026*wash;
    return (1.-smoothstep(.0,lip,depth))*(1.-smoothstep(16.,64.,dist));
  }

  // A broken advancing edge and the thin residue draining behind it.
  // Limit footprint widening on cliffs so distant banks never turn white.
  float bankWash(float depth, float pixel, float wash, float surge, float exposed){
    float front = .047+.12*(1.-wash)+.062*clamp(surge,-.7,.7);
    float width = .045+min(.12,.5*pixel);
    float edge = 1.-smoothstep(.0,width,abs(depth-front));
    float residue = 1.-smoothstep(.012,.095+width,depth-.068*wash);
    return wash*(1.-exposed)*(.39*residue+.63*edge);
  }

  // Thin streaks of converging flow suppress short crossing waves.
  // Deep slack water, still lakes and actively breaking fronts stay clear.
  float currentSlick(float river, float speed, float riffle, float stream){
    float running = river*smoothstep(.18,1.65,speed);
    return running*(1.-.82*riffle)*smoothstep(-.12,.15,stream);
  }

  float rapidFoam(float riffle, float wake, float river, float crest, float lace, float trail, float clump){
    float churn = riffle*(.32+.68*clump);
    return churn*crest*1.34 + trail*lace*(.59*churn+.44*wake*river);
  }

  ${plunge}
  float impactFoam(float radius, float churn, float phase){
    float ring = sin(15.*radius - phase + 4.*churn);
    float core = 1.-smoothstep(.34,1.26,radius+.43*churn);
    float wash = (1.-smoothstep(.74,1.96,radius)) * smoothstep(-.32,.53,churn+.26*ring);
    return .88*core + .58*wash;
  }

  float foamCoverage(float air, float bubbles, float ice){
    return clamp(air*(1.+bubbles),0.,1.)*(1.-smoothstep(0.,.5,ice));
  }

  vec4 surface(vec3 view, float dist, float depth, vec4 reach, float depthPixel, float grade, vec2 pDx, vec2 pDy, vec2 depthGrad, float mirrorSpread){
    vec2 p = world.xz;
    vec2 velocity = channel.xy*discharge;
    vec4 strike;
    mat2 turned;
    float influence = plungeSite(p,strike,turned)*(1.-lake);
    float jet = 0., impactR2 = 4.;
    vec2 radial = vec2(0.);
    if(influence>0.){
      vec2 local = strike.xy/strike.zw;
      impactR2 = dot(local,local);
      vec2 outward = local*inversesqrt(.07+impactR2);
      radial = turned*outward;
      // Turbulent drift of tracers near the surface. The shared channel
      // remains the source of the underlying water and aircraft velocity.
      float run = max(0.,strike.y);
      float turn = sin(.037*run-.083*time+3.2*reach.b);
      float shift = run*(.095*turn+.27*(reach.b-.5));
      jet = jetProfile(strike.x-shift,strike.y,strike.z);
      float flank = strike.x/(strike.z+.31*run);
      float backflow = (1.-smoothstep(.42,1.6,abs(flank)))*.82-.36;
      vec2 traces = outward*(1.8/(1.+.46*impactR2))
                  + vec2(.36*turn*jet,2.65*jet+backflow);
      velocity = mix(velocity,turned*traces*discharge,.89*influence*smoothstep(.02,1.,depth));
    }
    float speed = length(velocity);
    float river = mix(smoothstep(.03,.34,channel.w),1.,influence)*smoothstep(.0,.23,speed);
    float wake = max(0.,channel.w-.35)*(1.-influence);
    float shallow = 1.-smoothstep(.75,2.85,depth);
    float knots = length(wind)*1.94384;
    vec4 swell = textureGrad(field,(p-windDrift*.17)*.024,pDx*.024,pDy*.024);
    // Long low-contrast wind lanes ride the current of air. A passing
    // gust roughens dark patches of the otherwise specular surface.
    vec2 q = p-windDrift*.074;
    vec2 stretch = vec2(.034,.0036);
    float lanes = sector<.01 ? textureGrad(field,along(q,axes.xy)*stretch,along(pDx,axes.xy)*stretch,along(pDy,axes.xy)*stretch).b-.5
                : sector>.99 ? textureGrad(field,along(q,axes.zw)*stretch,along(pDx,axes.zw)*stretch,along(pDy,axes.zw)*stretch).b-.5
                : mix(textureGrad(field,along(q,axes.xy)*stretch,along(pDx,axes.xy)*stretch,along(pDy,axes.xy)*stretch).b,
                      textureGrad(field,along(q,axes.zw)*stretch,along(pDx,axes.zw)*stretch,along(pDy,axes.zw)*stretch).b,sector)-.5;
    float gust = .65*(swell.b-.5)+.7*lanes+.42*(reach.b-.5);
    float breeze = smoothstep(.2,20.,knots*(1.+gust));
    float gale = smoothstep(13.,32.,knots);
    float energy = smoothstep(.02,.85,depth)*(1.-.34*river);
    float blown = smoothstep(12.,19.,knots)*energy;
    // Open water carries the waves its fetch has raised. Rivers and sheltered
    // reaches keep the short texture, and the two never add up.
    float open = sea.w*(1.-influence);
    vec2 swellTilt = vec2(0.);
    float caps = 0., incoming = 0.;
    if(open>0.){
      float reachable = seaDepth(depth,sea)*(1.-influence);
      vec4 face = seaFace(p,pDx,pDy,sea);
      swellTilt = -reachable*face.xy;
      caps = reachable*face.z;
      incoming = face.w;
    }
    float sheltered = energy*(1.-open);
    float white = blown*(1.-open);
    vec4 train = ((.28*breeze+.37*gale)*sheltered>.001 || white>0.) ? breakersGrad(p,pDx,pDy) : vec4(0.);

    vec4 shoal = textureGrad(field,p/61.,pDx/61.,pDy/61.);
    // A standing train needs a bed obstruction. The falling sheet
    // instead sends moving waves across the deep, unobstructed pool.
    float riffle = river*rapidEnergy(speed,depth,fall,wake)*(1.-influence);
    float shear = river*min(1.,wake+smoothstep(.45,1.8,depth)*(1.-smoothstep(2.,4.,depth)));
    float stream = 0.;
    float silt = 0.;
    vec3 standing = vec3(0.);
    vec2 threadSlope = vec2(0.);
    vec4 wave = vec4(0.), chop = vec4(0.);
    mat2 rot = mat2(.8,.6,-.6,.8);
    if(river>0. || influence>0.){
      vec2 axis, diagonal;
      float blend;
      currentAxes(velocity,axis,diagonal,blend);
      // The depth contours follow both banks around a bend. Shear the
      // long sediment streaks in world space so opposing banks differ,
      // then let the faster surface parcels pass over these slow plumes.
      const mat2 driftChart = mat2(.00081,.00021,-.00019,.00069);
      float decay = shearFalloff(depth);
      float warp = .032*(1.-influence)*decay;
      float shearScale = warp*decay;
      vec2 driftUV = driftChart*p+vec2(warp*depth,-.00047*time);
      vec2 dx = driftChart*pDx+vec2(shearScale*depthGrad.x,0.);
      vec2 dy = driftChart*pDy+vec2(shearScale*depthGrad.y,0.);
      silt = textureGrad(field,driftUV+.045*(reach.bg-.5)+.019*(shoal.bg-.5),dx,dy).b-.5;
      // Curl around local extrema of the shoal field in the slower,
      // sometimes reversing wake. Keep the bed-locked crests stationary.
      vec2 curl = (shoal.gr-.5)*vec2(-1.,1.);
      velocity += curl*shear*min(1.4*discharge,speed*1.6);
      float phase = time*.19+reach.b*.35;
      float bend = ribbonBend(p.x,p.y,reach.b,shoal.b);
      vec2 qFlow = p+.83*curl*shear+vec2(6.4*silt,0.);
      vec3 thread = ribbons(qFlow,pDx,pDy,velocity,axis,phase,bend);
      if(blend>0.) thread = mix(thread,ribbons(qFlow,pDx,pDy,velocity,diagonal,phase,bend),blend);
      stream = thread.z*river;
      threadSlope = thread.xy*river;
      if(riffle>0.){
        float footprint = max(dot(pDx,pDx),dot(pDy,pDy));
        standing = standingTrain(p,axis,diagonal,blend,reach.b,footprint)*(1.-smoothstep(1.,12.,footprint));
      }
      vec2 ripples = p+.29*thread.xy+.42*curl+vec2(.94*silt,.58*(reach.b-.5));
      phase = time*.31+reach.b*.48;
      wave = drift(waves,ripples*.114,pDx*.114,pDy*.114,velocity*(.114/.31),phase);
      if(dist<1400.){
        vec2 detail = rot*(ripples+.053*wave.rg);
        chop = drift(waves,detail*.53,(rot*pDx)*.53,(rot*pDy)*.53,rot*velocity*(.53/.31),phase+.27)
             * (1.-smoothstep(550.,1400.,dist));
      }
      wave *= river;
      chop *= river;
    }
    // Wind-only detail is invisible in a fully flowing channel.
    float catspaw = 0.;
    vec2 fetchSlope = vec2(0.);
    if(river<1. && windScale>0.){
      vec2 sc = vec2(.0021,.0036);
      vec2 catspawUv = (p-vec2(time*.9,-time*.45))*sc+(swell.rg-.5)*.16;
      vec3 puff = textureGrad(field,catspawUv,pDx*sc,pDy*sc).rgb;
      fetchSlope = (puff.rg-.5)*(1.-river);
      catspaw = min(1.,windScale)*(1.-river)*smoothstep(.35,1.8,depth)
              * smoothstep(.42,.64,.5+.95*(puff.b-.5)+.42*(swell.b-.5)+.38*lanes);
    }
    float force = min(1.65,.32*windScale+.55*catspaw+.82*breeze+.41*gale)
                * (.55+.45*energy)*(1.-.32*river);
    // The long reach and the shorter shoal field bend the periodic wave
    // chart together. Reuse them at every scale instead of rotating the
    // whole river texture and tearing it at bends.
    vec2 fetchOffset = mat2(5.6,-2.8,1.7,3.4)*(vec2(reach.b,shoal.b)-.5);
    float slick = currentSlick(river,speed,riffle,stream+.23*(reach.b-.5));
    vec2 longSlope;
    vec2 tilt = surfaceWind(p+fetchOffset,pDx,pDy,dist,force,gust,open,swellTilt,longSlope);
    // Retain the advected eddies and stationary riffles in flowing channels.
    tilt += (wave.rg*.235 + chop.rg*rot*.21)*clamp(.36*speed+.82*riffle+.72*stream,0.,2.3);
    // Stretch small travelling facets downstream. The cross-current
    // slope follows the same advected parcel as its foam and sediment.
    vec2 downstream = velocity*inversesqrt(max(.01,dot(velocity,velocity)));
    tilt -= downstream*dot(tilt,downstream)*(.23*river+.38*slick);
    tilt = tilt*(1.-.28*slick) + threadSlope*(.04+.078*smoothstep(.3,2.4,speed));
    tilt += standing.xy*riffle*.17;
    tilt += train.rg * (.28*breeze+.37*gale)*sheltered;
    float variance = unresolvedWaves(dist,abs(view.y));
    tilt *= 1.-.38*variance;
    // The wave spectrum mips to a flat normal when oblique pixels span
    // several metres. Retain the broad slope of the same passing gust.
    tilt += .15*fetchSlope*variance*min(1.,force);
    // Drag at the bed damps capillary waves before they hit dry gravel.
    if(influence>0.){
      // Outgoing wave packets from the falling sheet break up in the
      // backwash. Filter below two pixels per shortest wavelength.
      float span = sqrt(impactR2)*strike.w;
      float phase = 1.16*span-3.4*time+5.*(shoal.b-.5)+2.*wave.b;
      float pulse = sin(phase)+.46*sin(1.75*span-4.1*time+8.*silt);
      float resolve = 1.-smoothstep(.54,1.78,max(length(pDx),length(pDy)));
      tilt += radial*(.114*pulse*resolve*influence/(1.+.25*impactR2));
    }
    // The moving crests perturb refraction and the reflected sky before
    // the water's own lighting pass. No floating decal over the waves.
    vec3 keels = hullDisturbance(p, pDx, pDy);
    tilt += keels.xy;
    tilt *= .48+.52*smoothstep(.01,.29,depth);
    vec3 n = normalize(vec3(tilt.x,1.,tilt.y));
    float nv = clamp(dot(n,view),0.,1.);

    // Snell's law at the air/water boundary. Compute return path early so
    // exact dielectric Fresnel can taper cleanly over shallow shorelines.
    vec3 transmitted = refract(-view,n,1./1.333);
    float path = depth / max(.4,-transmitted.y);
    // A narrow, sheltered channel cannot reflect the open sea mirror
    // across its whole width. Leave the shallows bed-dominated.
    float creek = tributary*(1.-smoothstep(.4,1.4,depth));
    float openWater = 1.-creek*(.82-.32*smoothstep(0.,.4,depth));
    float fresnel = filmFresnel(view,n,path)*openWater;

    // Project the change in reflection direction through the cached mirror
    // camera with a smooth rounded horizon clamp and wave-trough darkening.
    vec3 reflected = reflect(-view,n);
    float knee = max(0., .016 - abs(reflected.y - .007));
    vec3 upward = vec3(reflected.x, max(reflected.y, .007) + 15.625 * knee * knee, reflected.z);
    vec3 delta = upward - vec3(-view.x,view.y,-view.z);
    vec4 offset = textureMatrix * vec4(delta.x,-delta.z,delta.y,0.);
    float lever = min(dist,260.)*.52 + max(0.,dist-260.)*.15;
    vec4 ray = mirror + offset * lever;
    float hitRange;
    vec2 uv = reproject(ray,hitRange);
    float fast = smoothstep(.28,1.9,speed);
    float surfaceRough = clamp(.28*catspaw + .75*breeze + .70*riffle + .35*river*fast, 0., 1.);
    // Keep calm mirror lanes razor-sharp; blur only where catspaws, wind or
    // riffles genuinely scatter the reflected rays.
    // Near-bank hits move less than the distant sky under the same tilt.
    float spread = .5*log2(1.+.32*mirrorSpread);
    spread += variance*min(1.,1.9*force)*(1.-river)*1.45;
    float blur = min(3.6,spread+(.4+.6*hitRange)*(.58*riffle+.82*breeze+.46*catspaw+.32*surfaceRough)) + .40*variance;
    // Smooth lanes carry a sharper reflection, while broken opposing
    // facets scatter it across the grazing horizon.
    float grazing = 1.-smoothstep(.035,.30,abs(view.y));
    blur += .58*grazing*surfaceRough*(1.-slick);
    blur *= 1.-.32*slick;
    // Water at another height than the mirror can only borrow its colours.
    blur += min(3.,.12*max(0.,abs(world.y-mirrorLevel)-2.));
    vec3 rawSky = textureLod(tDiffuse,clamp(uv,.001,.999),blur).rgb;
    float escape = smoothstep(-.067,.072,reflected.y);
    vec3 sky = rawSky * (.56 + .44*escape) * (1. - .12*catspaw*(1.-fresnel));

    // Two-leg spectral Beer-Lambert optics (adapted from Sierra Water, MIT):
    // clear alpine lakes preferentially absorb red light, revealing
    // sunlit cobbles in emerald shallows before deepening into cobalt basins,
    // while glacial rivers retain milky turquoise suspended rock flour.
    float plume = smoothstep(-.22,.22,1.35*silt+.38*(reach.b-.5)+.22*(shoal.b-.5)+.42*stream+.12*wave.b);
    // A creek runs clear over its stones. Where a river is deep enough to
    // hide its bed it carries the flour of the glaciers above it.
    float silty = tributary*smoothstep(.55,1.9,depth);
    float load = max(flourLoad(river,tributary*(1.-.7*silty),speed,stream),.42*silty*(1.-lake))*suspendedFraction(depth,speed,plume);
    if(influence>0.){
      // Surface colour follows entrained rock flour and trapped air,
      // not the sharp cutoff in the surveyed bank tangent at the outlet.
      float plumeCore = smoothstep(.13,.73,jet+.52*silt+.16*(reach.b-.5));
      float entrained = .09+.69*plumeCore+.11*plume;
      load = mix(load,entrained,influence);
      plume = mix(plume,.12+.26*plume+.62*plumeCore,influence);
    }
    float riffleClear = 1.-.36*riffle*(1.-smoothstep(.12,1.3,depth));
    // Exact inverse transmitted solar cosine 1 / cos(theta_t) for n = 1.333.
    float invCosSun = inversesqrt(.43722 + .56278 * sun.y * sun.y);
    float clearSun = clamp(beam * direct, 0., 1.)*sunWater.w*smoothstep(.0,.16,sun.y);
    float downPath = min(path * 1.95, depth * mix(1.193, invCosSun, clearSun));
    vec3 flourLoss = vec3(2.85,1.80,1.65)*riffleClear/climate.z;
    // Dissolved organics absorb blue in lowland lakes. Keep high tarns
    // clear and use the same two legs as the rest of the water column.
    float tannin = lake*(1.-smoothstep(80.,320.,world.y));
    vec3 tau = columnLoss(path,downPath,depth,load,tannin,flourLoss);
    vec3 transmission = exp(-tau);
    vec3 veil = 1.-exp(-mix(lakeExtinction/climate.z,flourLoss,load)*path);
    vec3 emerald = vec3(.0032,.0195,.0175) + vec3(.009,.026,.019)*exp(-.85*depth);
    float openLake = (1.-load)*smoothstep(.35,1.9,depth);
    float sunward = clamp(.66 + 1.65*dot(n.xz, sun.xz), .22, 1.24);
    float aperture = .18 + .82*smoothstep(.065,.52,nv);
    vec3 basin = (vec3(.0024,.0165,.015) + vec3(.0035,.013,.009)*clearSun*sunward) * (.32 + .78*aperture)
               + vec3(.0075,.026,.056) * aperture * (.35 + .65*clearSun);
    vec3 pool = emerald * mix(vec3(.22,.32,.40), vec3(1.,1.05,.98), clearSun) + basin * openLake * (1.-.59*climate.x)*(1.-.64*climate.y);
    pool *= mix(vec3(1.),vec3(.94,.79,.46),tannin);
    vec3 flour = mix(vec3(.023,.085,.081),vec3(.122,.253,.193),plume);
    vec3 outwash = mix(vec3(.076,.106,.090),vec3(.168,.178,.152),plume);
    float scatter = flourScatter(dot(bedSun.xyz,transmitted));
    vec3 riverBody = mix(flour,outwash,.47*shallow) * (.43+clearSun*(.33+.19*scatter));
    // The channel darkens where the current has scoured it deep.
    riverBody *= mix(1.,.66,smoothstep(1.1,3.4,depth));
    vec3 body = mix(pool,riverBody,load)*veil;
    // Salt water lies at sea level. Its bed is grey shingle.
    float salt = (1.-lake)*(1.-river)*(1.-influence)*(1.-smoothstep(.1,.6,abs(world.y-heave-stage)));
    float wash = depth<.65 ? swash(reach.b,knots,river*fast,frozen) : 0.;
    if(salt>0. && depth<.65)
      wash = mix(wash,seaWash(incoming,length(sea.xy),wash),salt);
    float surf = salt*spilling(incoming,depth,depthPixel,grade);
    float exposed = 0.;
    vec3 cobble = vec3(0.);
    // Light that gets back out through the surface.
    float leaving = mix(.56278*mix(.934,1.-sunWater.y,clearSun),1.,load);
    float bedLight = max(transmission.r,max(transmission.g,transmission.b));
    if(bedLight>.008){
      // Wet stone at the toe of the bank, then fine sediment settles over
      // it in slack shallows. Silty water buries the stones sooner, and
      // fast riffles scour them clean.
      float shelf = (1.-smoothstep(.08,.52,grade))*(1.-fast);
      float sediment = .16 + .54*shelf*(1.-.6*load);
      float settle = smoothstep(.04-.5*depthPixel,sediment+.5*depthPixel,depth)*(1.-fast)*mix(.34,1.,load);
      vec3 sand = vec3(.235,.200,.118)*(.52+.48*beam);
      vec3 meanStone = vec3(.24,.20,.17)*.55*(.52+beam*max(0.,sun.y));
      vec3 bottom = mix(meanStone*.72,sand*(.78+.9*dot(meanStone,vec3(.3,.4,.3))),settle)*.98;
      if(dist<320.){
        vec2 bed = p + transmitted.xz*path;
        // First-order footprint of the refracted bed, including bank slope.
        vec2 raySlope = transmitted.xz/max(.4,-transmitted.y);
        vec2 bedDx = pDx+raySlope*depthGrad.x, bedDy = pDy+raySlope*depthGrad.y;
        float caustic = bedFocus(bed+fetchOffset,depth,force,.81*clearSun,bedDx,bedDy,depthGrad);
        // Focus by the moving current as well as the FFT. Reuse the
        // advected bands so calm air still allows sunlit creek caustics.
        float lens = smoothstep(.09,.32,wave.b+.57*chop.b)-.16;
        caustic += lens*clearSun*fast*(1.-load)*.42*smoothstep(.04,.31,depth)
                 * (1.-smoothstep(1.3,3.,depth));
        vec3 relief;
        float tone;
        vec3 stone = gravel(bed,bedDx,bedDy,bedSun,relief,tone);
        if(depth<.12 && dist<64.){
          exposed = exposedStone(depth,relief.y,tone,wash,dist);
          cobble = coatStone(stone,relief,view,1.);
        }
        vec3 nearBed = mix(stone*.74,sand*(.78+.9*dot(stone,vec3(.3,.4,.3))),settle)
                     * mix(1., caustic, 1. - .55*settle);
        bottom = mix(nearBed,bottom,smoothstep(210.,320.,dist));
      }
      if(salt>0.){
        bottom = mix(bottom,dot(bottom,vec3(.3,.5,.2))*vec3(.90,.95,.94),.6*salt);
        // Weed on the rocks and eelgrass on the sand darken the shallows in patches.
        float weed = smoothstep(.45,.60,.45*shoal.b+.25*reach.g+.30*swell.b)*smoothstep(.08,.5,depth)*(1.-smoothstep(3.5,6.5,depth));
        bottom = mix(bottom,vec3(.026,.030,.012)*(.6+.8*swell.b),.72*weed*salt);
        cobble = mix(cobble,dot(cobble,vec3(.3,.5,.2))*vec3(.93,1.,1.02),.75*salt);
      }
      float emerge = leaving*smoothstep(.008,.024,bedLight);
      body += bottom * vec3(1.02,1.015,.955) * transmission * emerge;
    }

    body = mix(body,cobble,exposed);

    // Whatever really stands on the bed, through its own depth of this water.
    solidShare = 0.;
    vec3 solidColor = vec3(0.), solidLight = vec3(0.);
    if(dist<solidReach && depth>.02 && fresnel<.97){
      vec3 rel = world-cameraPosition;
      // Look no deeper than light returns from.
      float seen = path*min(1.,4.8/max(.001,min(tau.r,min(tau.g,tau.b))));
      vec4 solid = solidBelow(rel,transmitted,seen,rel.y-heave-depth,bedFall,dist);
      if(solidShare>0.){
        float drop = solid.a, back = drop/max(.4,-transmitted.y);
        float down = min(back*1.95,drop*mix(1.193,invCosSun,clearSun));
        solidColor = solid.rgb;
        solidLight = leaving*exp(-columnLoss(back,down,drop,load,tannin,flourLoss));
        vec3 between = mix(pool,riverBody,load)*(1.-exp(-mix(lakeExtinction/climate.z,flourLoss,load)*back));
        vec3 lit = solidColor;
        #ifdef WX_CLOUD_LIGHT
          lit /= max(wxLight,vec3(.001)); // already lit, and the water is not yet
        #endif
        body = mix(body,between+lit*solidLight,solidShare);
      }
    }

    float rough = .010 + (.016+.052*breeze+.016*catspaw)*smoothstep(6.,110.,dist) + .016*riffle + .034*variance;
    vec3 water = mix(body,sky,fresnel) + openWater*directSun(view,n,longSlope,force,1.-river,rough,fresnel,dist,pDx,pDy);

    // Patches of entrained air break on shoals, then thin into bubble trails.
    // Damp uniform bank foam along sheer submerged rock cliff walls.
    float bank = bankWash(depth,depthPixel,wash,wave.b+.5*chop.b+swell.b-.5,exposed)
               * (1.-.78*smoothstep(.65,1.8,grade));
    // Mip-filtered noise drifts to its mean with distance. Widen every foam
    // threshold so distant riffles keep their partial coverage instead of
    // thresholding into solid white slashes.
    float far = .16*smoothstep(25.,420.,dist);
    // Riffle foam clumps behind individual boulders and bars, elongated along flow.
    float clump = smoothstep(.38-far,.58+far,.5+1.15*(shoal.r-.5)+.75*(reach.g-.5)+.42*(stream-.14));
    float broken = .8*wave.b+.67*chop.b+.15*chop.a+.52*(swell.b-.5);
    float bubbles = 0.;
    if(dist<320. && (keels.z>0. || river>0. || blown>0. || caps>0. || bank>0. || surf>0.)){
      vec2 driftUV = (velocity+.05*wind)*(.87/.31);
      vec3 grain = drift(frothMap,p*.87+.06*tilt,pDx*.87,pDy*.87,driftUV,time*.31+reach.b*.48).rgb;
      bubbles = dot(grain,vec3(.42,.27,.16))*(1.-smoothstep(150.,320.,dist));
    }
    float crest = smoothstep(.43-far,.84+far,standing.z+.72*broken+bubbles);
    float line = 1.-smoothstep(.006,.048+far,abs(stream+.16*bubbles-.11));
    float seam = smoothstep(.10-far,.28+far,stream+.26*(swell.b-.5));
    float trail = smoothstep(-.11,.27,broken+bubbles+.45*(swell.b-.5));
    float air = rapidFoam(riffle,wake,river,crest,.63*line+.37*seam,trail,clump);
    // A broken trail rides the fast edge of a slick, pulled away from
    // the stationary pillow that produced it. Keep individual flecks near.
    float fringe = smoothstep(.035,.18,abs(stream))*(1.-smoothstep(.18,.34,abs(stream)));
    air += fringe*trail*river*fast*(.18*shear+.32*riffle)*(1.-smoothstep(140.,470.,dist));
    air += bank*smoothstep(-.14-far,.19+far,broken+bubbles+.35*(shoal.b-.5));
    if(surf>0.){
      float ragged = smoothstep(-.10-far,.24+far,broken+1.1*bubbles+.6*(shoal.r-.5));
      air += surf*(.2+.8*ragged)*(1.-exposed);
    }
    // Foam left behind a breaking front is transported at a fraction
    // of its phase speed. Sample older crest positions in the moving
    // water frame, fading them into streaks between successive breaks.
    float lace = clamp(.45+broken+bubbles+.9*lanes,.05,1.);
    // Foam from real crests stays where it broke and fades over seconds.
    air += caps*(.5+.65*lace)+blown*smoothstep(.08,.31,lanes)*.21*gale;
    if(white>0.){
      float threshold = .33-.077*gale;
      float steep = train.b+.34*train.g+.51*gust;
      float cap = smoothstep(threshold-.055,threshold+.054,steep+.17*broken);
      vec2 slip = wind*.19-velocity;
      // Two overlapping generations of bubbles. Between births the
      // age term cancels wave travel, leaving the foam to drift at 5%
      // of wind speed plus current. Reset only when fully dissolved.
      vec2 age = fract(time*.39 + vec2(.0,.5)+.31*reach.b);
      vec2 opacity = smoothstep(vec2(.0),vec2(.12),age)*(1.-age);
      vec2 old = vec2(breakersGrad(p+slip*(age.x/.39),pDx,pDy).b,breakersGrad(p+slip*(age.y/.39),pDx,pDy).b);
      float residue = dot(opacity,smoothstep(vec2(threshold-.07),vec2(threshold+.06),old+.48*gust));
      air += white*(.82*cap+residue*lace*.61);
    }
    // Plunge pools have a persistent core of aerated water, even at
    // slack tide. Break up the expanding wash with the wind and waves.
    if(influence>0.){
      float churn = 1.48*(shoal.b-.5)+.92*(swell.b-.5)+broken;
      float radius = sqrt(impactR2);
      // The edge follows local turbulence across three scales. A
      // sinusoid across the strike stamps a regular comb into the wash.
      float lobes = clamp(1.55*(shoal.r-.5)+1.2*(swell.g-.5)+1.7*(reach.g-.5)+.39*wave.b,-1.,1.);
      float boil = impactFoam(radius*(1.+.19*lobes),churn,time*1.8);
      float ring = sin(18.*radius-2.2*time+5.*churn);
      float skirt = smoothstep(.19,.53,churn+.16*ring+.14*bubbles)
                   * (1.-smoothstep(.8,3.1,radius));
      float flecks = smoothstep(.14,.41,.72*churn+.38*broken+.48*bubbles);
      air += influence*(boil+.28*skirt+.54*foamTrail(jet,radius)*flecks)*smoothstep(.05,.55,depth);
    }
    float windGain = 1.+breeze*(.48*lanes+.21*gust);
    water *= windGain;
    air += keels.z*(.32+.86*smoothstep(.08,.54,bubbles))*smoothstep(.015,.14,depth);
    float foamCover = foamCoverage(air,bubbles,frozen);
    // Open the foam into lace around its bubbles. A creek or a breaking wave
    // always shows water between them. Only the plunge under a fall is solid.
    // Far away the lace is finer than a pixel.
    float lacework = smoothstep(.10,.33,bubbles)*1.18;
    foamCover *= mix(1.,min(1.18,.3+lacework),(1.-.45*foamCover*foamCover)*(1.-smoothstep(140.,300.,dist))*(1.-influence));
    foamCover = min(mix(.58,1.,min(1.,influence)),foamCover);
    water = mix(water,vec3(.79,.85,.83)*(.48+.52*clearSun),foamCover);
    // Restore only unmodulated reflected radiance so surface-local wind and
    // catspaw contrast attenuate cleanly with foreground fog transmittance.
    wxReflW = fresnel*(1.-foamCover);
    wxReflCol = rawSky;
    if(solidShare>0.){
      // The solids were drawn with the air in front of them too.
      vec3 through = solidLight*solidShare*(1.-fresnel)*(1.-foamCover);
      vec3 drawn = wxReflW*wxReflCol+through*solidColor;
      wxReflW += dot(through,vec3(1./3.));
      wxReflCol = drawn/max(.0001,wxReflW);
    }
    // Keep the zero crossing fixed, including dry fragments passing a
    // quantized depth test. Water is fully opaque before the bed LOD cut.
    float edge = min(.17,.068+.5*depthPixel);
    float ripple = clamp(.055*chop.b+.074*wave.b,-.06,.06);
    float opacity = smoothstep(.0,edge,depth+min(1.,depth/.068)*ripple);
    opacity = mix(opacity,creekCoverage(depth,depthPixel),creek);
    // From afar the ground under fresh water is painted to match, with a finer
    // shore than these cells can follow. A lake fades over its last cell to
    // meet it, and a river, too narrow for the cells to come, fades out.
    float fades = max(lake,tributary)*smoothstep(290.,410.,dist)*(1.-smoothstep(9000.,12000.,dist));
    opacity *= mix(1.,smoothstep(0.,.5,lake)*smoothstep(0.,3.,depth),fades);
    return vec4(water,opacity);
  }

  // Where a stream goes over an edge its surface stands on end. It mirrors
  // nothing there. It comes apart into white strands that speed up as they fall.
  vec4 fallingWater(vec4 color, float steep, vec2 face, vec3 pX, vec3 pY){
    vec2 share = abs(face)/max(.0001,abs(face.x)+abs(face.y));
    float run = 1.7*time;
    vec2 sc = vec2(.21,.034);
    vec4 a = textureGrad(field,vec2(world.z,world.y+5.*run)*sc,pX.zy*sc,pY.zy*sc);
    vec4 b = textureGrad(field,vec2(world.x,world.y+5.*run)*sc,pX.xy*sc,pY.xy*sc);
    float strand = mix(b.b,a.b,share.x), thread = mix(b.r,a.r,share.x);
    float white = smoothstep(.38,.74,strand+.45*(thread-.5));
    vec3 light = vec3(.42,.47,.52)+vec3(.48,.44,.38)*beam*(.4+.6*max(0.,sun.y));
    vec3 torn = mix(vec3(.030,.052,.058),vec3(.74,.79,.80),white)*light;
    wxReflW *= 1.-steep;
    return vec4(mix(color.rgb,torn,steep),color.a*mix(1.,.22+.72*white,steep));
  }

  void main(){
    beam = direct;
    wxReflW = 0.;
    wxReflCol = vec3(0.);
    #ifdef WX_CLOUD_LIGHT
      beam *= wxDirect(world);
    #endif
    vec3 eye = cameraPosition-world;
    float dist = length(eye);
    float depth = channel.z;
    // Derive the bed slope in world space so rotating the camera does
    // not change the sediment band. Take derivatives before branching.
    vec3 bedPoint = vec3(world.x,world.y-heave-depth,world.z);
    vec3 face = cross(dFdx(bedPoint),dFdy(bedPoint));
    bedFall = clamp(-face.xz/(abs(face.y)>.000001 ? face.y : .000001),-1.5,1.5);
    float grade = length(face.xz) / max(.000001,abs(face.y));
    vec2 depthGrad = vec2(dFdx(depth),dFdy(depth));
    float depthPixel = min(.6,abs(depthGrad.x)+abs(depthGrad.y));
    vec2 mirrorPixel = mirror.xy/max(.001,mirror.w)*vec2(textureSize(tDiffuse,0));
    vec2 mx = dFdx(mirrorPixel), my = dFdy(mirrorPixel);
    float mirrorSpread = dot(mx,mx)+dot(my,my);
    vec2 pDx = dFdx(world.xz), pDy = dFdy(world.xz);
    vec3 pX = dFdx(world), pY = dFdy(world), sheet = cross(pX,pY);
    float steep = max(lake,tributary)*smoothstep(.55,1.4,length(sheet.xz)/max(.000001,abs(sheet.y)));
    vec4 reach = textureGrad(field,world.xz/156.,pDx/156.,pDy/156.);
    vec4 color;
    if(gravelPass>.5){
      color = tributary>.5 ? bankStones(eye/max(.001,dist),dist,reach,pDx,pDy) : wetGravel(eye/max(.001,dist),dist,depthPixel,reach,pDx,pDy);
    }else if(frozen>.5){
      vec3 frost = mix(vec3(.24,.37,.43),vec3(.63,.74,.77),smoothstep(.27,.72,reach.r));
      color = vec4(frost*(.47+.53*beam),smoothstep(0.,.06,depth));
    }else{
      color = surface(eye/max(.001,dist),dist,max(0.,depth),reach,depthPixel,grade,pDx,pDy,depthGrad,mirrorSpread);
      if(steep>0.) color = fallingWater(color,steep,sheet.xz,pX,pY);
    }
    #ifndef WX_CLOUD_LIGHT
      // Without the weather hook there is no incident-light multiplier.
      // Preserve the already-lit mirror and fade only local radiance.
      vec3 reflectedLight = wxReflW*wxReflCol;
      color.rgb = mix(reflectedLight,color.rgb,smoothstep(-.08,.12,sun.y)*(.4+.6*clamp(direct,0.,1.)));
    #endif
    gl_FragColor = color;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
