import { localWind, windSea } from './wind'
import { sierraOptics } from './sierraOptics'
import { reflectionUV } from '../../render/reflection'

export const vertexShader = /* glsl */ `
  uniform mat4 textureMatrix;
  attribute vec4 flow;
  attribute float response;
  uniform float stageM;
  uniform bool freeze;
  varying float frozen, stage, tributary;
  attribute vec2 lane;
  varying vec4 mirror, channel;
  varying vec3 world;
  varying vec2 across, wind;
  uniform sampler2D waves, field;
  ${localWind}
  ${windSea}
  void main(){
    wind = windAt(position.xz);
    world = position;
    frozen = freeze && response < 0. ? 1. : 0.;
    // Raised water encodes tributary shading weight in lane.x [1000, 1001]
    // so applyRaisedStitch can interpolate it cleanly across LOD boundaries.
    tributary = lane.x >= 999.5 ? clamp(lane.x - 1000., 0., 1.) : 0.;
    stage = max(0.,response) * stageM;
    if(flow.w>=0.) world.y += stage;
    // Displace only the near, two-metre grid. Keep the LOD seam and
    // the exact shoreline flat, including the submerged gravel decal.
    float lift = smoothstep(3.,16.,length(wind))*smoothstep(.25,1.6,flow.z+stage)
               * (1.-smoothstep(20.,39.,distance(position,cameraPosition)));
    if(flow.w>=0. && frozen==0. && lift>0.) world.y += breakers(position.xz).b * lift * .88;
    // Reflector has local +Z up, terrain patches have world +Y up.
    mirror = textureMatrix * vec4(position.x,-position.z,position.y+stage,1.);
    channel = flow;
    channel.z += stage;
    across = lane;
    gl_Position = projectionMatrix * (modelViewMatrix * vec4(world,1.));
  }
`

export const fragmentShader = /* glsl */ `
  uniform sampler2D tDiffuse, field, waves, stones;
  uniform mat4 textureMatrix;
  uniform vec3 sun;
  uniform float time, direct;
  varying vec3 world;
  varying vec2 across, wind;
  varying vec4 mirror, channel;

  varying float frozen, stage, tributary;
  uniform vec2 submergedSite;
  uniform sampler2D mirrorDepth;
  uniform vec4 inverseRow, eyeOffset;
  ${reflectionUV}
  ${windSea}
  float beam, wxReflW;
  vec3 wxReflCol;
  ${sierraOptics}
  uniform bool pebblesReady;
  uniform sampler2D stoneNormal, frothMap;
  vec3 gravel(vec2 p, vec2 dx, vec2 dy, vec4 light){
    vec4 sand = textureGrad(field,p*.36,dx*.36,dy*.36);
    vec2 scale = vec2(.35,-.35);
    vec2 uv = (p+.017*(sand.rg-.5))*scale;
    vec4 stone = textureGrad(stones,uv,dx*scale,dy*scale);
    vec3 normal, rock;
    if(pebblesReady){
      vec3 tangent = textureGrad(stoneNormal,uv,dx*scale,dy*scale).xyz*2.-1.;
      normal = normalize(vec3(tangent.x,tangent.z,-tangent.y));
      rock = stone.rgb;
    }else{
      normal = normalize(vec3(stone.b-.5,.72,.5-stone.a));
      rock = mix(vec3(.16,.18,.21),vec3(.32,.225,.135),stone.g)*stone.r;
    }
    return rock * (.52+beam*light.w*max(0.,dot(light.xyz,normal))) * (.62+.72*sand.a);
  }

  // Reset each advected patch while it has zero weight, bounding distortion
  // in shearing water without a visible jump or a single pulsing wave front.
  vec4 drift(vec2 p, vec2 dx, vec2 dy, vec2 velocity, float phase){
    vec2 t = fract(phase+vec2(0.,.5));
    vec4 a = textureGrad(waves,p-velocity*(t.x-.5),dx,dy);
    vec4 b = textureGrad(waves,p-velocity*(t.y-.5)+.37,dx,dy);
    vec2 blend = 1.-abs(2.*t-1.);
    blend = normalize(blend);
    return (a-.5)*blend.x+(b-.5)*blend.y;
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

  vec4 surface(vec3 view, float dist, float depth, vec4 reach, float depthPixel, float grade, vec2 pDx, vec2 pDy, vec2 aDx, vec2 aDy, vec2 depthGrad, float mirrorSpread){
    vec2 p = world.xz;
    vec2 velocity = channel.xy*discharge;
    float speed = length(velocity);
    float river = smoothstep(.03,.34,channel.w);
    float wake = max(0.,channel.w-.35);
    float mainStem = 1.-smoothstep(1.,1.4,abs(across.x));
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
    float white = smoothstep(12.,19.,knots)*energy;
    vec4 train = ((.28*breeze+.37*gale)*energy>.001 || white>0.) ? breakersGrad(p,pDx,pDy) : vec4(0.);

    vec4 shoal = textureGrad(field,p/61.,pDx/61.,pDy/61.);
    float riffle = river*shallow*smoothstep(.34,.66,shoal.b+.65*wake)*smoothstep(.18,1.2,speed+wake*discharge)*sqrt(discharge);

    // Eddies roll the edge of the current into slower water. The shear
    // is strongest where a shallow bar drops away into a fast channel.
    float shear = river*min(1.,wake+smoothstep(.45,1.8,depth)*(1.-smoothstep(2.,4.,depth)));
    vec2 curl = (shoal.gr-.5)*vec2(-1.,1.);
    velocity += curl * shear * 1.22 * discharge;
    float lateral = mix(across.y,across.x*62.,mainStem);
    float latDx = mix(aDx.y,aDx.x*62.,mainStem);
    float latDy = mix(aDy.y,aDy.x*62.,mainStem);
    // Recirculating pockets wind the silt line back on itself. Fade the
    // rotation to zero before each pocket's edge for a continuous flow map.
    float stream = 0.;
    vec4 standing = vec4(0.);
    if(river>0.){
      vec2 cell = vec2(lateral,p.y)*vec2(.043,.035)+.23*(reach.b-.5);
      vec3 spin = textureLod(field,(floor(cell)+.5)/37.,0.).rgb-.5;
      vec2 radius = fract(cell)-.5-.29*spin.rg;
      float turn = (1.-smoothstep(.0,.35,length(radius)))*spin.b*(7.+18.*shear);
      lateral += dot(radius,vec2(cos(turn)-1.,sin(turn)))*22.;
      lateral += (reach.b-.5)*10. + (shoal.b-.5)*3.1 + (swell.b-.5)*.74;
      lateral += shear * (shoal.r-.5)*1.3;
      // Stretch entrained silt and foam into ribbons. Each phase transports
      // the same pattern for several metres before fading, even in backflow.
      vec2 lane = vec2(lateral,p.y);
      vec2 t = fract(.086*time + vec2(0.,.5) + reach.b*.35);
      vec2 weight = normalize(1.-abs(2.*t-1.));
      vec2 transport = vec2(.27*curl.x*shear,velocity.y)/.086;
      vec2 threadScale = vec2(.056,.0082);
      vec2 uvA = (lane-transport*(t.x-.5))*threadScale;
      vec2 uvB = (lane-transport*(t.y-.5))*threadScale+.37;
      vec2 laneDx = vec2(latDx,pDx.y)*threadScale;
      vec2 laneDy = vec2(latDy,pDy.y)*threadScale;
      float thread = (textureGrad(field,uvA,laneDx,laneDy).b-.5)*weight.x
                   + (textureGrad(field,uvB,laneDx,laneDy).b-.5)*weight.y;
      stream = thread*river*sqrt(discharge);
      // Shallow standing waves stay over the same gravel while the water
      // and broken crests slide over them.
      if(riffle>0.) standing = textureGrad(waves,vec2(lateral*.014,(p.y+shoal.b*3.)*.051),vec2(latDx*.014,pDx.y*.051),vec2(latDy*.014,pDy.y*.051))-.5;
    }
    float phase = time*.31 + reach.b*.48;
    vec4 wave = vec4(0.), chop = vec4(0.);
    mat2 rot = mat2(.8,.6,-.6,.8);
    vec2 ripples = p-windDrift*.055;
    vec2 catspawUv = (p - vec2(time*.9, -time*.45)) * vec2(.0021, .0036) + (swell.rg - .5) * .16;
    float catspawField = textureGrad(field, catspawUv, pDx*vec2(.0021,.0036), pDy*vec2(.0021,.0036)).b;
    // Distinct katabatic air puffs carve glassy mirror-calm streaks beside
    // rippled wind-ruffled patches across alpine lakes.
    float catspaw = min(1.,windScale)*(1.-river)*smoothstep(.35,1.8,depth)
      * smoothstep(.42,.64,.5+.95*(catspawField-.5)+.42*(swell.b-.5)+.38*lanes);
    if(river>0.){
      wave = drift(ripples*.114,pDx*.114,pDy*.114,velocity*(.114/.31),phase);
      if(dist<1400.) chop = drift(rot*ripples*.53,(rot*pDx)*.53,(rot*pDy)*.53,rot*velocity*(.53/.31),phase+.27)*(1.-smoothstep(550.,1400.,dist));
    }
    float force = min(1.65,.32*windScale+.55*catspaw+.82*breeze+.41*gale)
                * (.55+.45*energy)*(1.-.32*river);
    vec2 longSlope;
    vec2 tilt = surfaceWind(p,pDx,pDy,dist,force,gust,longSlope);
    // Retain the advected eddies and stationary riffles in flowing channels.
    tilt += (wave.rg*.235 + chop.rg*rot*.21)*(.36*speed+.58*riffle+.88*stream);
    tilt += standing.rg * riffle * .54;
    tilt += train.rg * (.28*breeze+.37*gale)*energy;
    float variance = unresolvedWaves(dist,abs(view.y));
    tilt *= 1.-.38*variance;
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
    float blur = min(3.6,spread+(.4+.6*hitRange)*(.58*riffle+.82*breeze+.46*catspaw+.32*surfaceRough)) + .40*variance;
    vec3 rawSky = textureLod(tDiffuse,clamp(uv,.001,.999),blur).rgb;
    float escape = smoothstep(-.067,.072,reflected.y);
    vec3 sky = rawSky * (.56 + .44*escape) * (1. - .12*catspaw*(1.-fresnel));

    // Two-leg spectral Beer-Lambert optics (adapted from Sierra Water, MIT):
    // clear alpine lakes preferentially absorb red light, revealing
    // sunlit cobbles in emerald shallows before deepening into cobalt basins,
    // while glacial rivers retain milky turquoise suspended rock flour.
    float load = smoothstep(.0,.95,river*sqrt(discharge)*(.5+.5*fast+.28*stream));
    float riffleClear = 1.-.36*riffle*(1.-smoothstep(.12,1.3,depth));
    // Exact inverse transmitted solar cosine 1 / cos(theta_t) for n = 1.333.
    float invCosSun = inversesqrt(.43722 + .56278 * sun.y * sun.y);
    float clearSun = clamp(beam * direct, 0., 1.)*sunWater.w;
    float downPath = min(path * 1.95, depth * mix(1.193, invCosSun, clearSun));
    vec3 flourLoss = vec3(2.85,1.80,1.65)*riffleClear/climate.z;
    vec3 tau = lakeOpticalDepth(path,downPath,depth);
    vec3 transmission = exp(-mix(tau,flourLoss*(path+downPath),load));
    vec3 veil = 1.-exp(-mix(lakeExtinction/climate.z,flourLoss,load)*path);
    float plume = smoothstep(.19,.79,.65*reach.b+.35*shoal.b+.55*stream+.12*wave.b);
    vec3 emerald = vec3(.0032,.0195,.0175) + vec3(.009,.026,.019)*exp(-.85*depth);
    float openLake = (1.-load)*smoothstep(.35,1.9,depth);
    float sunward = clamp(.66 + 1.65*dot(n.xz, sun.xz), .22, 1.24);
    float aperture = .18 + .82*smoothstep(.065,.52,nv);
    vec3 basin = (vec3(.0024,.0165,.015) + vec3(.0035,.013,.009)*clearSun*sunward) * (.32 + .78*aperture)
               + vec3(.0075,.026,.056) * aperture * (.35 + .65*clearSun);
    vec3 pool = emerald * mix(vec3(.22,.32,.40), vec3(1.,1.05,.98), clearSun) + basin * openLake * (1.-.59*climate.x)*(1.-.64*climate.y);
    vec3 flour = mix(vec3(.042,.098,.082),vec3(.122,.198,.156),plume);
    vec3 outwash = mix(vec3(.076,.106,.090),vec3(.168,.178,.152),plume);
    float grey = min(1.,.52*shallow+.40*(1.-mainStem));
    vec3 riverBody = mix(flour,outwash,grey) * (.52+.48*beam)*(1.-.36*smoothstep(1.5,10.,depth));
    vec3 silt = mix(pool, riverBody, load);
    vec3 body = silt * mix(veil, vec3(1.), load * .72);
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
        float caustic = bedFocus(bed,depth,force,.81*clearSun,bedDx,bedDy,depthGrad);
        vec3 stone = gravel(bed,bedDx,bedDy,bedSun);
        vec3 nearBed = mix(stone*.74,sand*(.78+.9*dot(stone,vec3(.3,.4,.3))),settle)
                     * mix(1., caustic, 1. - .55*settle);
        bottom = mix(nearBed,bottom,smoothstep(210.,320.,dist));
      }
      float emerge = mix(.56278*mix(.934,1.-sunWater.y,clearSun),1.,load)*smoothstep(.008,.024,bedLight);
      body += bottom * vec3(1.02,1.015,.955) * transmission * emerge;
    }

    float rough = .010 + (.016+.052*breeze+.016*catspaw)*smoothstep(6.,110.,dist) + .016*riffle + .034*variance;
    vec3 water = mix(body,sky,fresnel) + openWater*directSun(view,n,longSlope,force,1.-river,rough,fresnel,dist,pDx,pDy);

    // Patches of entrained air break on shoals, then thin into bubble trails.
    float bank = 1.-smoothstep(.016,.132+.5*depthPixel,depth+.12*wave.b+.04*chop.b);
    // Mip-filtered noise drifts to its mean with distance. Widen every foam
    // threshold so distant riffles keep their partial coverage instead of
    // thresholding into solid white slashes.
    float far = .16*smoothstep(25.,420.,dist);
    // Riffle foam clumps behind individual boulders and bars, elongated along flow.
    float clump = smoothstep(.38-far,.58+far,.5+1.15*(shoal.r-.5)+.75*(reach.g-.5)+.42*(stream-.14));
    // Only waves or current wash foam onto a bank. Still water meets the
    // shore with no white rim. Current piles it only against the same bars.
    float wash = smoothstep(9.,24.,knots)*(.55+.45*breeze) + .5*river*fast*clump;
    float broken = .8*wave.b+.67*chop.b+.15*chop.a+.52*(swell.b-.5);
    float bubbles = .0;
    if(dist<320. && (river>0. || white>0. || wash*bank>0.)){
      // Two overlapping parcels transport the foam without stretching it
      // indefinitely around a bend. The fallback uses packed wave grain.
      vec2 t = fract(time*.31+vec2(.0,.5));
      vec2 driftUV = (velocity+.05*wind)*(.87/.31);
      vec2 uvFoam = p*.87+.06*tilt;
      vec3 a = textureGrad(frothMap,uvFoam-driftUV*(t.x-.5),pDx*.87,pDy*.87).rgb;
      vec3 b = textureGrad(frothMap,uvFoam-driftUV*(t.y-.5)+.37,pDx*.87,pDy*.87).rgb;
      vec3 grain = mix(a,b,abs(2.*t.x-1.))-.5;
      bubbles = dot(grain,vec3(.42,.27,.16))*(1.-smoothstep(150.,320.,dist));
    }
    float crest = smoothstep(.15,.34,broken+bubbles);
    float foam = smoothstep(.21-far,.54+far,broken+bubbles+.19*bank+.12*riffle);
    foam = mix(foam,crest,.15);
    float seam = smoothstep(.166-far,.305+far,stream+.28*(swell.b-.5)) * min(1.,fast+shear);
    float froth = smoothstep(.17-far,.39+far,standing.b+.21*standing.g+.36*broken);
    float line = 1.-smoothstep(.006,.045+far,abs(stream-.162));
    float trail = smoothstep(-.065,.35,broken+bubbles+.61*(swell.b-.5));
    float churn = riffle*clump;
    float air = foam*min(1.,bank*min(1.,wash)+.67*churn)*.71 + froth*churn*.79;
    air += trail*(.20*seam+.34*line*(.16*fast+shear));
    air += churn * smoothstep(.09-far,.31+far,standing.b+.34*broken+.19*stream)*.76;
    // Foam left behind a breaking front is transported at a fraction
    // of its phase speed. Sample older crest positions in the moving
    // water frame, fading them into streaks between successive breaks.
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
      float lace = clamp(.45+broken+bubbles+.9*lanes,.05,1.);
      air += white*(.82*cap+residue*lace*.61+smoothstep(.08,.31,lanes)*.21*gale);
    }
    float windGain = 1.+breeze*(.48*lanes+.21*gust);
    water *= windGain;
    float foamCover = clamp(air*(1.+bubbles),0.,1.)*(1.-.86*creek);
    water = mix(water,vec3(.79,.85,.83)*(.61+.39*beam),foamCover);
    // Restore only unmodulated reflected radiance so surface-local wind and
    // catspaw contrast attenuate cleanly with foreground fog transmittance.
    wxReflW = fresnel*(1.-foamCover);
    wxReflCol = rawSky;
    // Keep the zero crossing fixed, including dry fragments passing a
    // quantized depth test. Water is fully opaque before the bed LOD cut.
    float edge = min(.17,.068+.5*depthPixel);
    float ripple = clamp(.055*chop.b+.074*wave.b,-.06,.06);
    float opacity = smoothstep(.0,edge,depth+min(1.,depth/.068)*ripple);
    opacity = mix(opacity,creekCoverage(depth,depthPixel),creek);
    // The usual bed is procedural. Near a real submerged hull, admit the
    // opaque pass along the transmitted ray, fading to full reflection at
    // grazing angles. The canopy and wing stand about 1.5 m above the bed.
    float rangeToHull = length(p-submergedSite);
    if(rangeToHull < 13.){
      float hullPath = max(.12,depth-1.5)/max(.4,-transmitted.y);
      float drop = max(.12,depth-1.5);
      vec3 hullTrans = exp(-lakeOpticalDepth(hullPath,drop*invCosSun,drop));
      opacity *= 1.-(1.-smoothstep(7.,13.,rangeToHull))*(1.-fresnel)*hullTrans.b;
    }
    return vec4(water,opacity);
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
    vec3 bedPoint = vec3(world.x,world.y-depth,world.z);
    vec3 face = cross(dFdx(bedPoint),dFdy(bedPoint));
    float grade = length(face.xz) / max(.000001,abs(face.y));
    vec2 depthGrad = vec2(dFdx(depth),dFdy(depth));
    float depthPixel = min(.6,abs(depthGrad.x)+abs(depthGrad.y));
    vec2 mirrorPixel = mirror.xy/max(.001,mirror.w)*vec2(textureSize(tDiffuse,0));
    vec2 mx = dFdx(mirrorPixel), my = dFdy(mirrorPixel);
    float mirrorSpread = dot(mx,mx)+dot(my,my);
    vec2 pDx = dFdx(world.xz), pDy = dFdy(world.xz);
    vec2 aDx = dFdx(across), aDy = dFdy(across);
    vec4 reach = textureGrad(field,world.xz/156.,pDx/156.,pDy/156.);
    vec4 color;
    if(channel.w<0.){
      float wet = 1.-smoothstep(.02,.46+min(.02,.5*depthPixel),world.y-stage+.34*(reach.b-.5));
      vec3 shore = gravel(world.xz,pDx,pDy,vec4(sun,1.))*mix(1.43,.74,wet);
      color = vec4(shore,wet*smoothstep(-.18,-.02,world.y-stage)*(1.-smoothstep(16.,64.,dist)));
    }else if(frozen>.5){
      vec3 frost = mix(vec3(.24,.37,.43),vec3(.63,.74,.77),smoothstep(.27,.72,reach.r));
      color = vec4(frost*(.47+.53*beam),smoothstep(0.,.06,depth));
    }else{
      color = surface(eye/max(.001,dist),dist,max(0.,depth),reach,depthPixel,grade,pDx,pDy,aDx,aDy,depthGrad,mirrorSpread);
    }
    gl_FragColor = color;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
