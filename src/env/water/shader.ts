import { Vector2 } from 'three'
import { plunge } from './plunge'
import { localWind, windSea } from './wind'
import { wetLine } from './wetLine'
import { hydraulics } from './hydraulics'
import { sierraOptics } from './sierraOptics'
import { seaFragment, seaVertex } from './seaWaves'
import { reflectionUV } from '../../render/reflection'
import { sunkenSolids } from './sunken'
import { iceShare } from './lakeSnow'
import { closeLib, closeLift } from '../close/seat'

/** The middle of the land whose cover map the ground is painted from (fields.ts). Shared as a uniform by all who draw that water. */
export const paintedMiddle = { value: new Vector2(1e7, 1e7) }

export const vertexShader = /* glsl */ `
  uniform mat4 textureMatrix;
  attribute vec4 flow;
  // How it takes the river stage, and how far inside its bank it lies.
  attribute vec2 response;
  uniform float stageM, discharge, mirrorLevel;
  uniform bool freeze;
  varying float frozen, stage, tributary, inside;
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
  ${iceShare}
  void main(){
    wind = windAt(position.xz);
    world = position;
    inside = response.y;
    // Raised water encodes tributary shading weight in lane.x [1000, 1001]
    // so applyRaisedStitch can interpolate it cleanly across LOD boundaries.
    tributary = lane.x >= 999.5 ? clamp(lane.x - 1000., 0., 1.) : 0.;
    frozen = freeze ? iceShare(lane.x,flow.w) : 0.;
    stage = max(0.,response.x) * stageM;
    if(flow.w>=0.) world.y += stage;
    float still = world.y;
    lake = lane.x >= 999.5 ? 1.-tributary : response.x < 0. ? 1. : 0.;
    fall = max(0.,abs(lane.y)-1.);
    float range = distance(position,cameraPosition);
    // The stones of a bank or beach lie on the ground, wherever that moves nearby.
    if(flow.w<0.) world.y += closeLift(position.xz,range);
    sea = seaAt(position.xz)*(1.-smoothstep(0.,.3,flow.w))*(1.-frozen);
    // Only streams respond to the river stage. Lakes and salt water take the
    // waves by world position alone, so patches meet without a seam. Every patch within
    // 80 m has a grid of two metres or finer, which the shortest wave needs.
    if(sea.x+sea.y>0. && flow.w>=0. && response.x<=0.){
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

  varying float frozen, stage, tributary, inside;
  flat varying float gravelPass;
  uniform sampler2D mirrorNear;
  uniform vec2 paintedMiddle;
  uniform vec4 eyeOffset;
  uniform float rain;
  ${reflectionUV}
  ${windSea}
  ${hydraulics}
  ${seaFragment}
  float beam, wxReflW, solidShare;
  vec2 bedFall;
  vec3 wxReflCol;
  // The current here. A sheet of water run up a beach has none.
  vec4 stream4;
  // What a pixel to the right and one up cover of still water's mirror, in texels.
  vec2 mirrorX, mirrorY;
  // How much of the way over the shore one pixel spans.
  float insidePixel;
  ${sierraOptics}
  ${sunkenSolids}
  ${wetLine}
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
    // From afar the same few metres of stones would show over and over like
    // cloth. Lay another print of them across, turned and larger, and let the
    // bars and drifts among them tell.
    float woven = smoothstep(.02,.1,.5*(length(dx)+length(dy)));
    if(woven>0.){
      float drifts = textureGrad(field,p*.071,dx*.071,dy*.071).b+textureGrad(field,p.yx*.019,dx.yx*.019,dy.yx*.019).b;
      const mat2 across = mat2(.105,.083,-.083,.105);
      vec3 second = textureGrad(stones,across*p,across*dx,across*dy).rgb*(pebblesReady ? 1. : .2);
      vec3 mean = textureLod(stones,uv,12.).rgb*(pebblesReady ? 1. : .2);
      rock = mix(rock,(mean+.75*(rock-mean)+.75*(second-mean))*(.55+.45*drifts),woven);
      rock = max(rock,.12*mean);
      normal = normalize(mix(normal,vec3(0.,1.,0.),.6*woven));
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

  // Share of the slope of a wind sea that lies in waves shorter than a pixel.
  // Every octave of length holds about as much slope as the next, from
  // ripples of a hand's breadth up to waves of twenty metres.
  float unresolvedWaves(float span){
    return clamp(log2(max(.001,span)/.05)/8.5,0.,1.);
  }
  // Mean square slope along one axis of water under a wind in m/s (Cox and
  // Munk, 1954, for both axes together). Without wind it is glass.
  float windSlope(float speed){
    return .00003+.0021*max(0.,speed);
  }

  // Waves a few pixels long, once the drawn ones are too fine to see. Each octave
  // is a sheet of random slopes of its own, longer along the crests, that runs
  // before the wind at the speed of waves that size. No print of it repeats.
  // reach is how long the waves here grow.
  vec2 waveGrain(vec2 p, float span, float reach){
    float level = log2(max(.5,2.1*span)), part = smoothstep(.25,.75,fract(level));
    vec2 slope = vec2(0.);
    for(int k=0;k<2;k++){
      float weight = k==0 ? 1.-part : part, octave = floor(level)+float(k), size = exp2(octave);
      if(weight<=0.) continue;
      float share = sqrt(weight)*(.55+.45/(1.+size*size/(reach*reach)));
      float turn = .26+.55*sin(2.4*octave);
      vec2 dir = vec2(sin(turn),cos(turn));
      vec2 u = along(p-windDrift*min(.9,.24*sqrt(size)),dir)/size*vec2(.42,1.), cell = floor(u), f = u-cell;
      f *= f*(3.-2.*f);
      vec2 a = dropHash(cell,octave).xy, b = dropHash(cell+vec2(1.,0.),octave).xy;
      vec2 c = dropHash(cell+vec2(0.,1.),octave).xy, d = dropHash(cell+1.,octave).xy;
      vec2 h = 2.*mix(mix(a,b,f.x),mix(c,d,f.x),f.y)-1.;
      slope += share*(h.x*dir+.45*h.y*vec2(dir.y,-dir.x));
    }
    return 3.2*slope;
  }
  // Slope of the rings that raindrops leave. Each cell of three grids takes a
  // drop in its turn, and the ring has died before it reaches the next cell.
  // In z the bright crown that each one throws up for a moment.
  vec3 rainRings(vec2 p, float pixel){
    vec3 slope = vec3(0.);
    vec2 q = p;
    for(int k=0;k<3;k++){
      float size = .13+.085*float(k), show = 1.-smoothstep(.05,.16,pixel/size);
      q = mat2(.8,.6,-.6,.8)*q+3.7;
      if(show<=0.) continue;
      vec2 u = q/size, cell = floor(u);
      float beat = time*1.35+dropHash(cell,float(k)).x*7.;
      vec3 h = dropHash(cell,floor(beat)+31.*float(k));
      if(h.z>.25+.75*rain) continue;
      float age = fract(beat);
      vec2 d = fract(u)-.5-.24*(h.xy-.5);
      float r = length(d), off = r-.34*age;
      float ring = sin(off*42.)*exp(-150.*off*off)*(1.-age)*(1.-age);
      slope.xy += d/max(.001,r)*ring*show*(1.25-.2*float(k));
      slope.z += show*(1.-smoothstep(.02,.055,r))*(1.-smoothstep(.0,.13,age));
    }
    return slope;
  }

  // The edge of a stream is a sharp line, a pixel or two wide.
  float creekCoverage(float depth, float depthPixel){
    return smoothstep(0.,.008+depthPixel,depth);
  }
  // Metres that its flat bars stand up into the shallows, so that the edge wanders in and
  // out among the stones. The survey only knows it in round sweeps.
  float creekBars(vec2 p, vec2 dx, vec2 dy){
    return .012+.10*smoothstep(.30,.70,.62*textureGrad(field,p/19.,dx/19.,dy/19.).b+.38*textureGrad(field,p/2.3,dx/2.3,dy/2.3).b);
  }

  // A swash runs up the signed depth contour and drains back. Change
  // shading on either side of the edge, never the terrain intersection.
  float swash(float noise, float knots, float current, float ice){
    float drive = max(smoothstep(2.,18.,knots),.78*current);
    return drive*(1.-smoothstep(0.,.5,ice))*(.54+.46*sin(2.65*time+noise*14.));
  }

  // Small waves come in to a beach twice in this beat. Each stretch of shore
  // keeps its own time.
  vec2 surfBeat(float reach, float shoal){
    float beat = .15*time+1.7*reach+2.6*shoal;
    return fract(vec2(beat,beat+.5));
  }
  // How high above still water the last of them has run up the stones. It
  // rushes in and takes three times as long to drain back.
  float runup(vec2 beat, float knots, float open){
    vec2 sheet = smoothstep(vec2(0.),vec2(.24),beat)*(1.-smoothstep(vec2(.24),vec2(1.),beat));
    return (.030+.055*smoothstep(3.,20.,knots)+.045*open)*max(sheet.x,sheet.y)*(1.-smoothstep(0.,.5,frozen));
  }

  // The same pebbles break through the last few centimetres of water
  // and then dry on shore. Use one lighting response across the contact.
  vec3 coatStone(vec3 stone, vec3 relief, vec3 view, float wet){
    stone *= mix(1.43,.74,wet);
    float film = wet*wet*(1.-smoothstep(.0,.5,frozen));
    vec3 normal = normalize(mix(relief,vec3(0.,1.,0.),.62*film));
    float glancing = clamp(dot(normal,view),0.,1.);
    float gloss = film*(.022+.13*pow(1.-glancing,5.));
    float alignment = clamp(dot(reflect(-view,normal),sun),0.,1.);
    float shine = pow(alignment,92.)*beam*smoothstep(0.,.12,sun.y)*smoothstep(0.,.2,glancing);
    vec3 light = vec3(.28,.36,.45)+shine*vec3(2.6,2.25,1.8);
    return mix(stone,light,gloss);
  }

  // How much of a place is beach, as the ground under it judges (terrain.ts).
  float beachShare(float height, vec2 dx, vec2 dy){
    vec2 p = world.xz, st = p+vec2(.38,-.69)*height;
    float broad = textureGrad(field,st/1610.,dx/1610.,dy/1610.).b, rough = textureGrad(field,st/171.,dx/171.,dy/171.).b;
    vec2 sc = 1./vec2(24.7,38.9);
    float grain = textureGrad(field,(p+vec2(7.9,-5.6)*(rough-.5))*sc,dx*sc,dy*sc).b;
    return 1.-smoothstep(2.,9.+32.*smoothstep(.33,.68,broad+.55*(rough-.5)),inside+8.*(rough-.5)+3.*(grain-.38));
  }

  // The last draining film picks up a broad, broken reflection between
  // exposed stones. Keep the relief in the glints as the bank dries out.
  vec4 wetGravel(vec3 view, float dist, float depthPixel, vec4 reach, vec2 dx, vec2 dy){
    float wash = 1.-smoothstep(0.,.5,frozen);
    float height = -channel.z;
    float wet = beachWetness(height,depthPixel,reach.b,wash);
    float coverage = wet*beachCoverage(height,dist);
    if(coverage<=0.) return vec4(0.);
    // On a beach the shingle of the bed carries on up the bank.
    float ledge = smoothstep(.25,.75,channel.x);
    float beach = max(ledge,beachShare(height,dx,dy));
    if(beach<=0.) return vec4(0.);
    vec3 shingle = vec3(0.);
    if(ledge<1.){
      vec3 relief;
      float tone;
      vec3 stone = gravel(world.xz,dx,dy,vec4(sun,1.),relief,tone);
      stone = mix(stone,dot(stone,vec3(.3,.5,.2))*vec3(1.02,1.,.93),.32);
      shingle = coatStone(stone,relief,view,wet);
      // Large stones lie on alone among the finer ones of the upper beach, then stop.
      float bed = min(wet,beach);
      coverage = beachCoverage(height,dist)*smoothstep(.40,.62,bed+.42*(smoothstep(.04,.26,tone)-.5)*(1.-smoothstep(.8,1.,bed)));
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

  // The ground is painted so far as the maps of the detailed land reach (terrain.ts).
  float painted(){
    vec2 off = abs(world.xz-paintedMiddle);
    return 1.-smoothstep(21920.,22000.,max(off.x,off.y));
  }

  // From afar the ground under fresh water is painted to match, with a finer
  // shore than these cells can follow. A lake fades over its last cell to
  // meet it, and a river, too narrow for the cells to come, fades out.
  float fromAfar(float dist){
    return max(lake,tributary)*smoothstep(290.,410.,dist)*painted();
  }
  // Cells beyond some 900 m end short of the shore, nearer ones on it. A cell with
  // one foot on land would carry the lake up its bank, so cut it along the true
  // shore. A flood moves the banks of a stream, so leave those.
  float shoreFade(float dist, float depth){
    float cut = mix(1.,clamp(inside/max(.02,insidePixel)+.5,0.,1.),lake*painted());
    return cut*mix(1.,smoothstep(0.,.5,lake)*smoothstep(0.,mix(.02,.5,smoothstep(800.,1000.,dist)),depth),fromAfar(dist));
  }

  // What the mirror shows along a ray, averaged over the pixel and over the
  // slopes it cannot see. scattered is their mean square.
  vec3 mirrorSky(vec3 view, vec3 ray, vec2 toEye, float scattered, float dist){
    vec3 delta = ray-vec3(-view.x,view.y,-view.z);
    vec4 turn = textureMatrix*vec4(delta.x,-delta.z,delta.y,0.)*dist+eyeOffset;
    float away;
    vec2 uv = mirrored(mirror,turn,1.6,away);
    vec2 size = vec2(textureSize(tDiffuse,0));
    // A facet that leans by an angle turns the ray by twice that, up and down
    // in full and sideways by the sine of its height. So lights stand in columns.
    float reach = dist*away, lean = 2.*sqrt(scattered), w = max(.001,mirror.w+away*turn.w);
    float s = max(0.,ray.y), c = sqrt(max(0.,1.-s*s));
    vec4 up = textureMatrix*vec4(toEye.x*s,-toEye.y*s,c,0.)*reach;
    vec4 side = textureMatrix*vec4(-toEye.y*s,-toEye.x*s,0.,0.)*reach;
    vec2 u = (up.xy-uv*up.w)/w*size, v = (side.xy-uv*side.w)/w*size*lean;
    vec2 lift = u*c/max(.000001,dot(u,u));
    float over = max(0.,abs(uv.y-.5)-.5), room = max(4.,s/max(.000001,length(lift))-over*size.y);
    u *= lean;
    // Water at another height than the mirror can only borrow its colours.
    float other = exp2(min(3.,.12*max(0.,abs(world.y-mirrorLevel)-2.)))-1.;
    vec3 spread = .3*vec3(mirrorX.x*mirrorX.x+mirrorY.x*mirrorY.x,mirrorX.x*mirrorX.y+mirrorY.x*mirrorY.y,mirrorX.y*mirrorX.y+mirrorY.y*mirrorY.y)
      + vec3(u.x*u.x+v.x*v.x,u.x*u.y+v.x*v.y,u.y*u.y+v.y*v.y)+other*other*vec3(1.,0.,1.);
    // Through a long lens a steep wave shows sky far off the picture. Blur what is
    // there no wider than the sky in it, or the void under its horizon glows
    // through, red at dusk.
    if(over>0.){
      spread = mix(spread,spread*min(1.,.45*room*room/max(.01,spread.x+spread.z)),smoothstep(0.,.05,over));
      uv.y = clamp(uv.y,-.08,1.08);
    }
    return mirrorOver(uv,spread,s,lift);
  }

  vec4 surface(vec3 view, float dist, float depth, vec4 reach, float depthPixel, float grade, vec2 pDx, vec2 pDy, vec2 depthGrad){
    vec2 p = world.xz;
    vec2 velocity = stream4.xy*discharge;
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
    float river = mix(smoothstep(.03,.34,stream4.w),1.,influence)*smoothstep(.0,.23,speed);
    float wake = max(0.,stream4.w-.35)*(1.-influence);
    float shallow = 1.-smoothstep(.75,2.85,depth);
    float knots = length(wind)*1.94384;
    // Salt water lies at sea level, and an old swell from elsewhere always
    // ruffles it a little. A lake without wind lies still.
    float salt = (1.-lake)*(1.-river)*(1.-influence)*(1.-smoothstep(.1,.6,abs(world.y-heave-stage)));
    float stirred = max(knots*.514,.9*salt), ruffled = mix(smoothstep(0.,3.,stirred),1.,river);
    // The length of a pixel on the water and its width. Noise that repeats every
    // few dozen metres would line up into rows from afar, so it fades out there.
    float span = sqrt(max(dot(pDx,pDx),dot(pDy,pDy)));
    float side = abs(pDx.x*pDy.y-pDx.y*pDy.x)/max(.000001,span);
    float fine = 1.-smoothstep(.2,.8,side);
    vec4 swell = vec4(.5), shoal = vec4(.5);
    if(fine>0.){
      swell = mix(swell,textureGrad(field,(p-windDrift*.17)*.024,pDx*.024,pDy*.024),fine);
      shoal = mix(shoal,textureGrad(field,p/61.,pDx/61.,pDy/61.),fine);
    }
    // Long low-contrast wind lanes ride the current of air. A passing
    // gust roughens dark patches of the otherwise specular surface.
    vec2 q = p-windDrift*.074;
    vec2 stretch = vec2(.034,.0036);
    float lanes = fine<=0. ? 0. : fine*(sector<.01 ? textureGrad(field,along(q,axes.xy)*stretch,along(pDx,axes.xy)*stretch,along(pDy,axes.xy)*stretch).b-.5
                : sector>.99 ? textureGrad(field,along(q,axes.zw)*stretch,along(pDx,axes.zw)*stretch,along(pDy,axes.zw)*stretch).b-.5
                : mix(textureGrad(field,along(q,axes.xy)*stretch,along(pDx,axes.xy)*stretch,along(pDy,axes.xy)*stretch).b,
                      textureGrad(field,along(q,axes.zw)*stretch,along(pDx,axes.zw)*stretch,along(pDy,axes.zw)*stretch).b,sector)-.5);
    // Gusts that cross a whole bay, for whoever looks down on it, and the long
    // lanes the wind combs the water into.
    float veer = smoothstep(.35,.65,sector), squall = 0.;
    for(int k=0;k<2;k++){
      float share = k==0 ? 1.-veer : veer;
      if(share<=0.) continue;
      vec2 dir = k==0 ? axes.xy : axes.zw, broad = vec2(.00071,.00023), narrow = vec2(.0043,.00041);
      vec2 at = along(p-windDrift*.4,dir), x = along(pDx,dir), y = along(pDy,dir);
      float gusts = textureGrad(field,at*broad,x*broad,y*broad).b-.5;
      squall += share*gusts;
      if(fine<1.) lanes += (1.-fine)*share*(textureGrad(field,(at+vec2(150.*gusts,0.))*narrow+.31,x*narrow,y*narrow).b-.5);
    }
    float gust = .65*(swell.b-.5)+.7*lanes+.42*(reach.b-.5)*(1.-smoothstep(.8,3.,side))+.9*squall;
    float breeze = smoothstep(.2,20.,knots*(1.+gust));
    float gale = smoothstep(13.,32.,knots);
    float energy = smoothstep(.02,.85,depth)*(1.-.34*river);
    float blown = smoothstep(12.,19.,knots)*energy;
    // Open water carries the waves its fetch has raised. Rivers and sheltered
    // reaches keep the short texture, and the two never add up.
    float open = sea.w*(1.-influence);
    vec2 swellTilt = vec2(0.);
    float caps = 0.;
    if(open>0.){
      float reachable = seaDepth(depth,sea)*(1.-influence);
      vec3 face = reachable*seaFace(p,pDx,pDy,sea);
      swellTilt = -face.xy;
      caps = face.z;
    }
    float sheltered = energy*(1.-open);
    float white = blown*(1.-open);
    vec4 train = ((.28*breeze+.37*gale)*sheltered>.001 || white>0.) ? breakersGrad(p,pDx,pDy) : vec4(0.);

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
    if(river<1. && windScale>0.){
      vec2 sc = vec2(.0021,.0036);
      vec2 catspawUv = (p-vec2(time*.9,-time*.45))*sc+(swell.rg-.5)*.16;
      float puff = textureGrad(field,catspawUv,pDx*sc,pDy*sc).b;
      // From afar their edges are a blend of many small ones.
      float afar = smoothstep(.12,.7,side), paw = mix(.11,.34,afar);
      catspaw = mix(1.,.55,afar)*min(1.,windScale)*ruffled*(1.-river)*smoothstep(.35,1.8,depth)
              * smoothstep(-paw,paw,.95*(puff-.5)+.42*(swell.b-.5)+.38*lanes-.03);
    }
    float force = min(1.65,.32*windScale*mix(.4,1.,ruffled)+.55*catspaw+.82*breeze+.41*gale)
                * (.55+.45*energy)*(1.-.32*river);
    // The long reach and the shorter shoal field bend the periodic wave
    // chart together. Reuse them at every scale instead of rotating the
    // whole river texture and tearing it at bends.
    vec2 fetchOffset = mat2(5.6,-2.8,1.7,3.4)*(vec2(reach.b,shoal.b)-.5);
    float slick = currentSlick(river,speed,riffle,stream+.23*(reach.b-.5));
    vec2 longSlope;
    vec2 tilt = surfaceWind(p+fetchOffset,pDx,pDy,side,dist,force,gust,open,swellTilt,longSlope);
    // Retain the advected eddies and stationary riffles in flowing channels.
    tilt += (wave.rg*.235 + chop.rg*rot*.21)*clamp(.36*speed+.82*riffle+.72*stream,0.,2.3);
    // Stretch small travelling facets downstream. The cross-current
    // slope follows the same advected parcel as its foam and sediment.
    vec2 downstream = velocity*inversesqrt(max(.01,dot(velocity,velocity)));
    tilt -= downstream*dot(tilt,downstream)*(.23*river+.38*slick);
    tilt = tilt*(1.-.28*slick) + threadSlope*(.04+.078*smoothstep(.3,2.4,speed));
    tilt += standing.xy*riffle*.17;
    tilt += train.rg * (.28*breeze+.37*gale)*sheltered;
    float variance = unresolvedWaves(span);
    // Drag at the bed damps capillary waves before they hit dry gravel.
    if(influence>0.){
      // Outgoing wave packets from the falling sheet break up in the
      // backwash. Filter below two pixels per shortest wavelength.
      float reachM = sqrt(impactR2)*strike.w;
      float phase = 1.16*reachM-3.4*time+5.*(shoal.b-.5)+2.*wave.b;
      float pulse = sin(phase)+.46*sin(1.75*reachM-4.1*time+8.*silt);
      float resolve = 1.-smoothstep(.54,1.78,max(length(pDx),length(pDy)));
      tilt += radial*(.114*pulse*resolve*influence/(1.+.25*impactR2));
    }
    tilt *= .48+.52*smoothstep(.01,.29,depth);
    // The waves too small to see still scatter what the water mirrors. A slick
    // or a lee keeps a third of the slope of the water the wind has reached.
    float patch2 = smoothstep(-.34,.40,gust+.55*(catspaw-.3));
    // The octaves just above a pixel are seen, but turn from one to the next, so
    // they count in part.
    float ruffle = windSlope(stirred)*(.25+.75*energy);
    float scattered = variance*(ruffle*mix(.34,1.,max(open,salt))*mix(.34,1.25,patch2)*(1.-.4*river)*(1.-.5*slick) + .011*riffle)
      + .14*smoothstep(.003,.03,span)*ruffle*mix(.45,1.2,patch2) + .004*rain*smoothstep(6.,40.,dist);
    float grain = (1.-river)*(1.-influence)*smoothstep(.12,.7,side);
    vec2 toEye = view.xz/max(.0001,length(view.xz));
    float facets = 1.;
    if(grain>0.){
      vec2 lift = grain*sqrt(.30*ruffle*mix(.3,1.3,patch2))*waveGrain(p,mix(side,span,.75),2.+2.2*pow(stirred,.67));
      tilt += lift;
      // A wave that leans to the eye shows less of the low bright sky, and more
      // of the dark water, than this one blurred look into the mirror tells.
      facets = clamp(1.-(1.7+2.6*view.y)*dot(lift,toEye),.6,1.5);
    }
    vec3 rings = rain>0. && dist<40. ? rainRings(p,span)*smoothstep(.0,.05,depth) : vec3(0.);
    tilt += rings.xy;
    vec3 n = normalize(vec3(tilt.x,1.,tilt.y));
    float nv = clamp(dot(n,view),0.,1.);

    // Snell's law at the air/water boundary. Compute return path early so
    // exact dielectric Fresnel can taper cleanly over shallow shorelines.
    vec3 transmitted = refract(-view,n,1./1.333);
    float path = depth / max(.4,-transmitted.y);
    // The banks of a narrow channel hide some of the sky from its shallows.
    float creek = tributary*(1.-smoothstep(.4,1.4,depth));
    // Where a stream drops over a step it breaks up. Its fall is smooth from one triangle
    // to the next, so the white comes and goes without a crease.
    float chute = tributary*river*(1.-influence)*smoothstep(.27,.44,fall+.26*(shoal.b-.5)+.20*(swell.b-.5));
    float openWater = (1.-creek*(.45-.20*smoothstep(0.,.4,depth)))*(1.-.85*chute);
    // Seen low, the facets that lean towards the eye hide those that lean away.
    float lean = scattered/(max(.0,view.y)+.8*sqrt(scattered)+.0001);
    vec3 facing = normalize(vec3(tilt.x+lean*toEye.x,1.,tilt.y+lean*toEye.y));
    float fresnel = filmFresnel(view,facing,path)*openWater;

    // Project the change in reflection direction through the cached mirror
    // camera. The back of a wave throws some rays down onto the next wave, which
    // sends them up again. Held at the horizon instead, they would all show the
    // same pale strip of far beach.
    vec3 reflected = reflect(-view,facing);
    float dip = reflected.y*(reflected.y<0. ? 1.6 : 1.);
    vec3 upward = vec3(reflected.x,sqrt(dip*dip+.00015),reflected.z);
    vec3 rawSky = mirrorSky(view, upward, toEye, scattered, dist);
    float fast = smoothstep(.28,1.9,speed);
    float escape = smoothstep(-.067,.072,reflected.y);
    vec3 sky = rawSky * (.56 + .44*escape);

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
    // Water by the sea and by the ice is not blue. Rock flour from the glaciers
    // hangs in it in long fronts, thickest off the beaches and the river mouths.
    // The tide draws them out and curls them over.
    const mat2 eddies = mat2(.000105,.000079,-.000079,.000105), plumes = mat2(.00031,-.000071,.00017,.000132);
    float pixels = log2(max(1.,sqrt(span*side)*.00034*float(textureSize(field,0).x)));
    vec2 swirl = textureLod(field,eddies*p,max(3.,pixels-1.5)).gr-.5;
    float fronts = textureLod(field,plumes*(p+vec2(700.,-700.)*swirl),max(2.,pixels)).b;
    float milk = (1.-river)*(1.-influence)*(salt>0. ? smoothstep(.32,.86,fronts+.12*(shoal.b-.5)+.24*(1.-smoothstep(2.,16.,depth)))*mix(1.,.65,smoothstep(8.,30.,depth))
      : .55*smoothstep(.52,.70,fronts)*(1.-.8*tannin));
    // It hides the bed a few metres down, and the rocks and weed that stand on it.
    // The wash over the stones of a beach is thinner.
    vec3 murk = vec3(1.02,.90,.96)*milk*salt*smoothstep(.3,3.,depth);
    vec3 tau = columnLoss(path,downPath,depth,load,tannin,flourLoss)+murk*(path+downPath);
    vec3 transmission = exp(-tau);
    vec3 veil = 1.-exp(-(mix(lakeExtinction/climate.z,flourLoss,load)+murk)*path);
    vec3 emerald = vec3(.0032,.0195,.0175) + vec3(.009,.026,.019)*exp(-.85*depth);
    float openLake = (1.-load)*smoothstep(.35,1.9,depth);
    float sunward = clamp(.66 + 1.65*dot(n.xz, sun.xz), .22, 1.24);
    float aperture = .18 + .82*smoothstep(.065,.52,nv);
    vec3 basin = (vec3(.0024,.0165,.015) + vec3(.0035,.013,.009)*clearSun*sunward) * (.32 + .78*aperture)
               + vec3(.0075,.026,.056) * aperture * (.35 + .65*clearSun);
    vec3 pool = emerald * mix(vec3(.22,.32,.40), vec3(1.,1.05,.98), clearSun) + basin * openLake * (1.-.59*climate.x)*(1.-.64*climate.y);
    pool *= mix(vec3(1.),vec3(.94,.79,.46),tannin);
    float daylight = .30+.70*clearSun;
    vec3 deepSea = vec3(.0045,.0200,.0230)*daylight*(.45+.55*aperture);
    vec3 milky = mix(vec3(.020,.052,.050),vec3(.058,.094,.082),milk)*daylight;
    pool = mix(pool,deepSea,.88*salt);
    pool = mix(pool,milky,milk*mix(.62,.72,salt));
    vec3 flour = mix(vec3(.023,.085,.081),vec3(.122,.253,.193),plume);
    vec3 outwash = mix(vec3(.076,.106,.090),vec3(.168,.178,.152),plume);
    float scatter = flourScatter(dot(bedSun.xyz,transmitted));
    vec3 riverBody = mix(flour,outwash,.47*shallow) * (.43+clearSun*(.33+.19*scatter));
    // The channel darkens where the current has scoured it deep.
    riverBody *= mix(1.,.66,smoothstep(1.1,3.4,depth));
    vec3 body = mix(pool,riverBody,load)*veil;
    // Salt water lies at sea level. Its bed is grey shingle, and some swell
    // always works at its edge, more on open coasts than in a sheltered arm.
    float wash = depth<.65 ? swash(reach.b,knots,river*fast,frozen) : 0.;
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
        vec3 nearBed = mix(stone*mix(.74,1.-.42*smoothstep(25.,130.,dist)*smoothstep(.03,.25,depth),creek),sand*(.78+.9*dot(stone,vec3(.3,.4,.3))),settle)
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
        solidLight = leaving*exp(-columnLoss(back,down,drop,load,tannin,flourLoss)-murk*(back+down));
        vec3 between = mix(pool,riverBody,load)*(1.-exp(-(mix(lakeExtinction/climate.z,flourLoss,load)+murk)*back));
        vec3 lit = solidColor;
        #ifdef WX_CLOUD_LIGHT
          lit /= max(wxLight,vec3(.001)); // already lit, and the water is not yet
        #endif
        body = mix(body,between+lit*solidLight,solidShare);
      }
    }

    float rough = .010 + (.016+.052*breeze+.016*catspaw)*smoothstep(6.,110.,dist) + .016*riffle + .034*variance;
    vec3 water = facets*mix(body,sky,fresnel) + openWater*directSun(view,n,longSlope,force,1.-river,rough,scattered,fresnel,dist,pDx,pDy);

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
    float bubbles = 0., netting = .5, suds = 0., foamNear = 0.;
    if(dist<320. && (river>0. || blown>0. || caps>0. || bank>0. || (salt>0. && depth<1.2))){
      vec2 driftUV = (velocity+.05*wind)*(.87/.31);
      vec3 grain = drift(frothMap,p*.87+.06*tilt,pDx*.87,pDy*.87,driftUV,time*.31+reach.b*.48).rgb;
      foamNear = 1.-smoothstep(150.,320.,dist);
      bubbles = dot(grain,vec3(.42,.27,.16))*foamNear;
      netting = .5+grain.r+.22*grain.g;
      suds = grain.g;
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
    // Torn into clots and threads by the rocks under it, all the way down a step.
    float torn = .8*wave.b+.9*(swell.r-.5)+.5*(shoal.r-.5);
    air += chute*(.10+1.05*smoothstep(-.16-far,.16+far,torn+.25*chop.b)+.5*bubbles);
    if(salt>0. && depth<1.2 && frozen<.5){
      // Small waves run in, break along a ragged line and leave lace behind
      // that slides back down.
      vec2 run = surfBeat(reach.b,shoal.b);
      vec2 at = mix(vec2(.36),vec2(.015),run)+.10*(swell.b-.5);
      vec2 crestline = 1.-smoothstep(vec2(.0),vec2(.028+.5*depthPixel)+.035*run,abs(depth-at));
      crestline *= smoothstep(vec2(.35),vec2(.8),run)*(1.-smoothstep(vec2(.82),vec2(1.),run))*min(1.,.05/max(.05,.5*depthPixel));
      // The sheet they push up the stones carries a line of foam at its lip, and
      // drops it as it drains.
      vec2 fresh = smoothstep(vec2(0.),vec2(.05),run)*(1.-smoothstep(vec2(.2),vec2(.95),run));
      float left = max(fresh.x,fresh.y);
      float lip = left*(1.-smoothstep(.006,.034+.5*depthPixel,depth+.02*broken));
      float ragged = smoothstep(-.10-far,.24+far,broken+1.1*bubbles+.6*(shoal.r-.5));
      // It breaks on the points and dies away in the coves between them.
      float reachIn = smoothstep(.40,.62,.6*reach.b+.4*shoal.g)*mix(1.,.45,smoothstep(80.,500.,dist));
      air += salt*(.32+.68*open)*(reachIn*ragged*(.9*(crestline.x+crestline.y)+.5*left*(1.-smoothstep(.0,.13+.5*depthPixel,depth)))
        + lip*(.22+.5*reachIn)*(.45+.55*ragged));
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
    float foamCover = foamCoverage(air,bubbles,frozen);
    // Foam is a net of bubbles over a thin film of them. The holes let the water
    // through, but no edge is hard. The plunge under a fall is solid, and far
    // away the net is finer than a pixel.
    float lacing = .5+.75*smoothstep(.15,1.15,netting)+.6*suds;
    foamCover *= mix(1.,mix(lacing,1.,.6*foamCover),foamNear*(1.-influence));
    foamCover = min(mix(.86,1.,min(1.,influence)),foamCover);
    water = mix(water,vec3(.66,.71,.71)*(.46+.54*clearSun)*mix(1.,.78+.26*netting,foamNear)*mix(1.,.62+.38*smoothstep(-.22,.30,torn+.4*chop.b),chute),foamCover);
    water = mix(water,vec3(.52,.57,.59)*(.6+.4*clearSun),.5*min(1.,rings.z));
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
    if(creek>0.) opacity = mix(opacity,creekCoverage(depth-(depth<.12+depthPixel ? creekBars(p,pDx,pDy) : 0.),depthPixel),creek);
    opacity *= shoreFade(dist,min(depth,max(0.,channel.z)));
    // Far off the ground wears the whole lake, right up to its shore (farWater.ts). These
    // coarse cells would only lay a slab of another shine over the middle of it.
    if(lake+tributary>.5) opacity *= 1.-smoothstep(700.,1500.,dist)*painted();
    return vec4(water,opacity);
  }

  // Lake ice. Clear black ice shows the dark water through it, crossed by white
  // cracks. Where snow lay on it and soaked it has frozen white and dull.
  float iceCracks(vec2 p, float pixel, float width){
    ivec2 cell = ivec2(floor(p));
    vec2 f = fract(p);
    float near = 9., next = 9.;
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
      vec3 h = dropHash(vec2(cell+ivec2(i,j)),5.);
      float d = length(vec2(i,j)+.08+.84*h.xy-f);
      next = min(next,max(near,d));
      near = min(near,d);
    }
    float soft = width+pixel;
    return (1.-smoothstep(.3*soft,soft,next-near))*width/soft;
  }
  vec4 iceSheet(vec3 view, float dist, float depth, vec4 reach, vec2 dx, vec2 dy){
    vec2 p = world.xz;
    vec4 floes = textureGrad(field,p/41.+.08*(reach.rg-.5),dx/41.,dy/41.);
    // Turned and longer again, so that no print of it lines up from the air.
    const mat2 slew = mat2(.0079,.0052,-.0052,.0079), wide2 = mat2(.0011,-.0015,.0015,.0011);
    float broad2 = .5*(textureGrad(field,slew*p,slew*dx,slew*dy).b+textureGrad(field,wide2*p,wide2*dx,wide2*dy).b);
    vec4 blots = textureGrad(field,p/8.3,dx/8.3,dy/8.3), grain = textureGrad(field,p/1.3,dx/1.3,dy/1.3);
    float pixel = sqrt(max(dot(dx,dx),dot(dy,dy)));
    float shoreward = 1.-smoothstep(.04,.30,inside+.22*(blots.b-.5));
    float white = smoothstep(.455,.545,.30*floes.b+.40*broad2+.12*reach.b+.12*blots.b+.06*grain.b-.004+.25*shoreward);
    // Cracks wander, and run for tens of metres between smaller ones.
    vec2 q = p+2.6*(floes.rg-.5)+.5*(blots.rg-.5);
    float cracks = iceCracks(q/17.,pixel/17.,.0030);
    if(dist<260.) cracks = max(cracks,.75*iceCracks(q/4.3+9.,pixel/4.3,.0045)*(1.-smoothstep(120.,260.,dist)));
    if(dist<60.) cracks = max(cracks,.5*iceCracks(p/.9,pixel/.9,.010)*smoothstep(.5,.62,blots.r)*(1.-smoothstep(30.,60.,dist)));
    // Gas from the bed freezes in as strings of pale discs.
    float gas = 0.;
    if(dist<45.) for(int k=0;k<2;k++){
      vec2 u = (p+7.*float(k))/(.30+.34*float(k));
      vec3 h = dropHash(floor(u),7.+float(k));
      float r = length(fract(u)-.5-.5*(h.xy-.5)), wide = .05+.19*h.z*h.z;
      gas = max(gas,(1.-smoothstep(.7*wide,wide+2.*pixel,r))*step(.5,fract(h.z*7.3)+.9*(floes.r-.5))*(1.-smoothstep(25.,45.,dist)));
    }
    vec2 tilt = (grain.rg-.5)*mix(.020,.22,white)+(blots.rg-.5)*mix(.018,.09,white);
    // The sheet heaves and breaks where it meets the bank.
    float heaved = shoreward;
    tilt += heaved*.55*(textureGrad(field,p/3.1,dx/3.1,dy/3.1).rg-.5);
    vec3 n = normalize(vec3(-tilt.x,1.,-tilt.y));
    float lit = .47+.53*beam*clamp(1.+1.7*(dot(n,sun)-sun.y),.4,1.5);
    vec3 dark = mix(vec3(.010,.017,.019),vec3(.030,.048,.050),.6*floes.b+.4*blots.b)*lit;
    dark = mix(dark,vec3(.36,.44,.47)*lit,max(.8*cracks,.42*gas));
    vec3 dull = mix(vec3(.27,.34,.38),vec3(.44,.50,.54),smoothstep(.3,.7,.5*grain.b+.3*blots.b+.2*floes.b))*lit*(1.-.38*cracks);
    vec3 body = mix(dark,dull,white);
    vec2 toEye = view.xz/max(.0001,length(view.xz));
    float scattered = mix(.00012,.02,white)+.0006*grain.a+.01*heaved;
    vec3 ray = reflect(-view,n);
    ray.y = max(ray.y,.01);
    vec3 sky = mirrorSky(view,ray,toEye,scattered,dist);
    float fresnel = filmFresnel(view,n,1.)*mix(1.,.40,white)*(1.-.6*cracks);
    vec3 shown = sky;
    #ifdef WX_CLOUD_LIGHT
      shown /= max(wxLight,vec3(.001)); // it is lit already, and the ice is not yet
    #endif
    vec3 color = mix(body,shown,fresnel)+directSun(view,n,vec2(0.),0.,0.,mix(.022,.24,white),0.,fresnel,dist,dx,dy)*mix(1.,.35,white);
    wxReflW = fresnel;
    wxReflCol = sky;
    // It ends on the shore. The bed is far too flat and stepped to follow its depth.
    float edge = smoothstep(.0,.012+insidePixel,inside-.05*smoothstep(.30,.70,.40*blots.b+.25*floes.b+.35*grain.b));
    return vec4(color,edge*mix(1.,shoreFade(dist,depth),fromAfar(dist)));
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
    vec2 inMirror = mirror.xy/max(.001,mirror.w)*vec2(textureSize(tDiffuse,0));
    insidePixel = fwidth(inside);
    mirrorX = dFdx(inMirror);
    mirrorY = dFdy(inMirror);
    vec2 pDx = dFdx(world.xz), pDy = dFdy(world.xz);
    vec4 reach = textureGrad(field,world.xz/156.,pDx/156.,pDy/156.);
    vec4 color;
    vec3 view = eye/max(.001,dist);
    stream4 = gravelPass>.5 ? vec4(0.) : channel;
    // The last wave stands on the beach above the still water, and thins out up it.
    float sheet2 = 0.;
    if(lake+tributary<=0. && depth<1.2 && dist<160.) sheet2 = runup(surfBeat(reach.b,textureGrad(field,world.xz/61.,pDx/61.,pDy/61.).b),length(wind)*1.94384,sea.w)*(1.-smoothstep(110.,160.,dist));
    // The last cell of a far lake sinks to nothing only to fade. It is as deep as
    // the lake there, and must not show stones.
    float sunk = mix(depth,max(depth,.5+2.5*smoothstep(.0,.5,inside)),fromAfar(dist)*lake);
    if(gravelPass>.5){
      color = tributary>.5 ? bankStones(view,dist,reach,pDx,pDy) : wetGravel(view,dist,depthPixel,reach,pDx,pDy);
      if(sheet2+depth>.001 && color.a>0.){
        vec4 film = surface(view,dist,sheet2+depth,reach,depthPixel,.1,pDx,pDy,depthGrad);
        color.rgb = mix(color.rgb,film.rgb,film.a);
        wxReflW *= film.a;
      }
    }else if(frozen>.5){
      color = iceSheet(view,dist,max(0.,depth),reach,pDx,pDy);
    }else{
      color = surface(view,dist,max(0.,sunk+sheet2),reach,depthPixel,grade,pDx,pDy,depthGrad);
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
