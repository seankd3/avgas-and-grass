import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { depth } from '../render/post/occlusion'
import { air } from './fog'
import { cloudShadow, shadowSampling } from './cloudShadow'
import { bows } from '../sky/optics'
import { mistExtinction } from './valley'
import { landShade, landUV } from './landShade'

// Samples of falling rain along one view ray.
const curtainSteps = 10

// Integrate only the visible air below the base. The same premultiplied
// transform works over both sky radiance and the depth-clipped scene.
const valley = /* glsl */ `
  ${shadowSampling}
  ${bows}
  uniform sampler2D wxHeight;
  uniform vec2 wxHeightMiddle;
  uniform float wxPooling;
  // The high-resolution survey defines the floor. Its low mip describes
  // surrounding slopes. Mist stays in depressions and thins above their rims.
  float wxBasin(vec3 p, float width){
    vec2 uv=${landUV('p.xz', 'wxHeightMiddle')};
    vec2 edge=abs(uv-.5);
    float inside=1.-smoothstep(.445,.485,max(edge.x,edge.y));
    if(inside<=0.) return 0.;
    float floorM=textureLod(wxHeight,uv,clamp(log2(width/100.),0.,2.5)).r;
    float height=p.y-floorM;
    float blur=.06*width;
    if(height>109.+blur || height< -blur-12.) return 0.;
    float hills=textureLod(wxHeight,uv,6.).r;
    float catchment=smoothstep(6.,85.,hills-floorM);
    if(catchment<=0.) return 0.;
    vec2 pattern=(p.xz-.24*wxDrift)/1360.;
    float billow=wxGrain(pattern.x,pattern.y,0.);
    float thick=16.+55.*catchment+38.*billow;
    // Broaden the edge for wide intervals instead of slicing distant banks.
    return inside*catchment*smoothstep(.18,.72,billow) *
      (1.-smoothstep(.15*thick,thick+blur,height))*thick/(thick+blur);
  }
  // Reproject rain, snow and mist at their optical centre. A curtain
  // crossing clear sky can have no cloud hit behind it at all.
  float wxLayerDistance(float behind,float cloudTrans,float moment,float opacity){
    if(opacity<.015) return behind;
    float farWeight=(1.-opacity)*(1.-cloudTrans);
    return (moment+farWeight*behind)/(opacity+farWeight);
  }
  // Strength of a falling column and of the haze behind its leading edge.
  vec2 wxCurtain(vec2 source){
    float shower=wxShower(wxRank(source,1.));
    float streak=textureLod(wxField,source/850.,1.5).b;
    return vec2(max(0.,2.5*shower-1.5)*(.35+smoothstep(.32,.68,streak)),shower*(.7+.6*streak));
  }
  vec4 wxValley(vec4 background,vec3 d,float limit,float mu,float cloudTrans,inout float hitT){
    float forwardLight=wxFall.w*smoothstep(.50,.97,mu);
    float pool=wxPooling*smoothstep(60.,500.,limit);
    if(max(wxFall.z,wxSpan.w)+forwardLight+pool<=0.) return background;
    vec2 span=wxInterval(-20.,wxSpan.z+100.,d.y,min(limit,23000.));
    float len=span.y-span.x;
    if(len<1.) return background;
    // Looking down through a gap, the deck is in front of the curtain.
    // Gate its contribution by the remaining light through that deck.
    float visible=mix(1.,cloudTrans,smoothstep(0.,60.,cameraPosition.y-wxDeck.x));
    float tau=0., light=0., opacity=0., white=0., rainDepth=0.;
    if(max(wxFall.z,wxSpan.w)>0.){
      float from=span.x;
      // Concentrate samples close to the observer in short visibility.
      for(int i=0;i<${curtainSteps};i++){
        float to=span.x+len*pow(float(i+1)/${curtainSteps}.,1.8), width=to-from, t=.5*(from+to);
        from=to;
        vec3 p=cameraPosition+t*d;
        vec4 here=wxHere(p.xz);
        float below=1.-smoothstep(here.r-20.,here.r+100.,p.y);
        if(here.b*below<=0.) continue;
        vec3 column=wxColumn(p);
        float lag=wxLag(here.r,wxDepthOver(here.r),p.y);
        float ground=smoothstep(-20.,min(160.,.45*here.r),p.y);
        vec2 extinction=vec2(.00064*here.b*ground*(1.-smoothstep(4500.,9600.,t)),max(0.,here.a-wxHaze.x));
        float wet=0., frozen=0.;
        if(column.z<1.) wet=(1.-column.z)*dot(extinction,wxCurtain(wxSource(p,column.xy,lag,wxRainSpeed)));
        if(column.z>0.) frozen=column.z*dot(extinction,wxCurtain(wxSource(p,column.xy,lag,wxSnowSpeed)));
        float veil=wet+frozen;
        float more=width*below*smoothstep(50.,360.,t)*veil;
        // It stands behind the air between, and thick air here hides it.
        float absorbed=exp(-tau-wxHaze.x*(t-span.x))*(1.-exp(-more));
        opacity+=absorbed;
        rainDepth+=absorbed*t;
        white+=absorbed*frozen/max(1e-9,veil);
        tau+=more;
      }
    }
    vec3 fog=vec3(0.);
    float clear=1., fogDepth=0.;
    if(forwardLight+pool>0.){
      float reach=min(len,9600.);
      // Integrate near to far. Block the beam at the height of each air
      // sample, not at the ground underneath or the distant hit point.
      float start=span.x;
      int count=pool>0. ? 10 : 6;
      float daylight=smoothstep(.005,.15,wxSun.y);
      for(int i=0;i<count;i++){
        float u=float(i+1)/float(count);
        float end=span.x+reach*u*(.42+.58*u);
        float width=end-start, t=.5*(start+end);
        start=end;
        vec3 p=cameraPosition+t*d;
        float fade=smoothstep(50.,360.,t)*(1.-smoothstep(4500.,9600.,t));
        float visibleAir=fade*exp(-wxHaze.x*t);
        float density=pool>0. ? wxBasin(p,width)*pool*visibleAir : 0.;
        if(density+forwardLight<=0.) continue;
        float beam=daylight>0. ? wxDirect(p) : 0.;
        if(density>0.){
          float absorbed=clear*(1.-exp(-${mistExtinction}*density*width));
          vec3 ambient=wxAir*vec3(.53,.64,.79);
          vec3 sun=vec3(1.,.76,.48)*(.24+.64*mu*mu)*beam*daylight;
          fog+=wxLight*(ambient+sun)*absorbed;
          fogDepth+=absorbed*t;
          clear-=absorbed;
        }
        light+=clear*visibleAir*smoothstep(.42,.99,beam)*width;
      }
    }
    vec3 veil=wxLight*wxAir*mix(vec3(.40,.49,.61),vec3(.96),white/max(1e-6,opacity));
    opacity*=visible;
    float dawnShaft=1.+1.35*wxGrazing()*pow(mu,4.);
    vec3 shaftTint=mix(vec3(1.,.82,.58),vec3(1.,.74,.44),wxGrazing());
    vec3 shaft=wxLight*shaftTint*visible*forwardLight*light*.0000076*dawnShaft;
    if(max(wxFall.z,wxSpan.w)>0.) shaft+=visible*wxBow(d,span);
    float through=mix(1.,clear,visible);
    // Match the compositing order below. A foreground fog bank also
    // attenuates the rain behind it.
    float moment=visible*(fogDepth+through*rainDepth);
    hitT=wxLayerDistance(hitT,cloudTrans,moment,(1.-through)+through*opacity);
    return vec4(mix(background.rgb,veil,opacity)*through+visible*fog+shaft,background.a*(1.-opacity)*through);
  }
`

export type VolumetricClouds = ReturnType<typeof createVolumetricClouds>

// Outputs pre-multiplied sky atmosphere (rgb = wxLight * inscatter, a = trans)
// so the full-res sky dome resolves in one bilinear fetch: sky * c.a + c.rgb.
const skyView = /* glsl */ `
  // WX_VOL_PASS
  uniform vec3 wxCamPos, wxCamRight, wxCamUp, wxCamFwd;
  uniform vec4 wxFrustum;
  uniform vec2 wxSkyTexel, wxSlabRel;
  varying vec2 vUv;
  #define cameraPosition wxCamPos
  ${air}
`
const skyRay = /* glsl */ `
  ${valley}
  vec4 wxSkyRay(vec2 at,out bool hitSlab,out float hitT){
    vec3 viewRay=vec3(at*wxFrustum.xy+wxFrustum.zw,-1.);
    vec3 d=normalize(wxCamRight*viewRay.x+wxCamUp*viewRay.y+wxCamFwd);
    vec3 toDeck=wxDeckRay(d);
    float sdy=abs(toDeck.y)<1e-6 ? 1e-6 : toDeck.y;
    vec2 dt=wxSlabRel/sdy;
    vec2 bound=clamp(vec2(min(dt.x,dt.y),max(dt.x,dt.y)),0.,wxReach);
    hitSlab=bound.y>bound.x && (wxDeck.z>.001 || wxDeck.w>.001);
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float sunward=pow(mu,5.);
    float base=wxDeck.x;
    float rim=wxRim();
    vec2 deck=vec2(0.);
    float path=wxReach;
    hitT=wxReach;
    vec4 cloud=vec4(0.,0.,0.,1.);
    if(hitSlab) cloud=wxMarch(eye,toDeck,wxReach,mu,sunward,deck,path,hitT);
    if(cloud.a<1.) cloud.rgb*=wxCloudBow(d);
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(wxReach,d.y);
    vec3 scatter=haze*(1.-aerial)*cloud.a;
    if(cloud.a<1.) scatter+=mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(deck.x,d.y));
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,path,low);
    wxApplySnow(eye,d,low,haze,tau);
    float lowTrans=exp(-tau);
    float trans=aerial*cloud.a*lowTrans;
    vec4 curr=vec4(wxLight*mix(haze,scatter,lowTrans),trans);
    curr=wxValley(curr,d,path,mu,cloud.a,hitT);
    return curr;
  }
`
const history = /* glsl */ `
  uniform vec3 wxPrevRight, wxPrevUp, wxPrevFwd, wxCamDelta;
  uniform vec4 wxPrevFrustum;
  uniform vec2 wxDriftDelta;
  uniform float wxHistoryValid, wxHistoryBlend;
  uniform sampler2D wxPrevCloud;
  // 5-tap Catmull-Rom history lookup (collapsing the inner cubic lobes into one
  // hardware bilinear tap) prevents repeated temporal reprojection from smearing
  // fine cumulus wisps across camera turns.
  vec4 wxHistorySample(vec2 uv, vec2 lo, vec2 hi){
    vec2 res=1./wxSkyTexel;
    vec2 p=uv*res;
    vec2 corner=floor(p-.5)+.5;
    vec2 f=p-corner;
    vec2 f1=1.-f;
    vec2 w0=-.5*f*f1*f1;
    vec2 w3=-.5*f*f*f1;
    vec2 w12=1.-w0-w3;
    vec2 w2=f*(f*(-1.5*f+2.)+.5);
    vec2 center=corner+w2/max(w12,vec2(1e-5));
    float wc=w12.x*w12.y;
    vec4 s=textureLod(wxPrevCloud,clamp(center*wxSkyTexel,lo,hi),0.)*wc
      +textureLod(wxPrevCloud,clamp(vec2(corner.x-1.,center.y)*wxSkyTexel,lo,hi),0.)*(w0.x*w12.y)
      +textureLod(wxPrevCloud,clamp(vec2(corner.x+2.,center.y)*wxSkyTexel,lo,hi),0.)*(w3.x*w12.y)
      +textureLod(wxPrevCloud,clamp(vec2(center.x,corner.y-1.)*wxSkyTexel,lo,hi),0.)*(w0.y*w12.x)
      +textureLod(wxPrevCloud,clamp(vec2(center.x,corner.y+2.)*wxSkyTexel,lo,hi),0.)*(w3.y*w12.x);
    vec4 outC=s/max(w12.x+w12.y-wc,1e-5);
    return vec4(max(vec3(0.),outC.rgb),clamp(outC.a,0.,1.));
  }
  // Where this ray's cloud stood in the last frame. z is 1 if that was on screen.
  vec3 wxLastSeen(vec3 d,float hitT){
    vec3 rel=d*hitT+wxCamDelta-vec3(wxDriftDelta.x,0.,wxDriftDelta.y);
    float pz=dot(rel,wxPrevFwd);
    if(pz<=1.) return vec3(0.);
    vec2 uv=vec2(
      (dot(rel,wxPrevRight)/pz-wxPrevFrustum.z)/wxPrevFrustum.x,
      (dot(rel,wxPrevUp)/pz-wxPrevFrustum.w)/wxPrevFrustum.y
    );
    vec2 lo=.5*wxSkyTexel, hi=1.-lo;
    return vec3(uv,uv.x>=lo.x && uv.x<=hi.x && uv.y>=lo.y && uv.y<=hi.y ? 1. : 0.);
  }
  vec4 wxRemember(vec2 uv,float movePx){
    return movePx<.05 ? textureLod(wxPrevCloud,uv,0.) : wxHistorySample(uv,.5*wxSkyTexel,1.-.5*wxSkyTexel);
  }
`
// The sky is as sharp as the land. One pixel of every 2 by 2 block is marched each frame, in an
// order that jumps across the block, and the rest are carried forward from where they last stood.
export const refreshOrder = [[0, 0], [1, 1], [1, 0], [0, 1]] as const
// How far off the cloud stood that a ray met, or -1 where none was looked for, and the land
// behind it, in metres.
const where = 'layout(location=1) out highp vec4 wxWhere;'
const sparseFrag = /* glsl */ `
  ${skyView}
  ${skyRay}
  uniform vec2 wxTurn;
  ${where}
  void main(){
    bool hitSlab;
    float hitT;
    gl_FragColor=wxSkyRay((2.*floor(gl_FragCoord.xy)+wxTurn+.5)*wxSkyTexel,hitSlab,hitT);
    wxWhere=vec4(hitT,0.,0.,1.);
  }
`
export const carriedForward = /* glsl */ `
  // What the last frame remembers has to lie within what its fresh neighbours show now, give or
  // take a little for detail finer than they are. That is what stops a cloud leaving a trail.
  float wxHeld(float remembered,float lo,float hi){
    float room=.12*(hi-lo)+.006;
    return clamp(remembered,lo-room,hi+room);
  }
`
const rebuildFrag = /* glsl */ `
  ${skyView}
  ${history}
  ${carriedForward}
  uniform sampler2D wxSparse, wxSparseAt;
  uniform vec2 wxTurn;
  void main(){
    ivec2 px=ivec2(gl_FragCoord.xy), block=px/2, size=textureSize(wxSparse,0);
    vec4 fresh=texelFetch(wxSparse,min(block,size-1),0);
    bool marched=px==2*block+ivec2(wxTurn);
    vec4 around=textureLod(wxSparse,(.5*(vec2(px)-wxTurn)+.5)/vec2(size),0.);
    vec3 d=normalize(wxCamRight*(vUv.x*wxFrustum.x+wxFrustum.z)+wxCamUp*(vUv.y*wxFrustum.y+wxFrustum.w)+wxCamFwd);
    vec3 last=wxLastSeen(d,texelFetch(wxSparseAt,min(block,size-1),0).r);
    // A cut or a jump in the light has nothing to carry forward.
    if(wxHistoryValid<.5 || last.z<.5){
      gl_FragColor=marched ? fresh : around;
      return;
    }
    vec4 lo=fresh, hi=fresh;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
      vec4 near=texelFetch(wxSparse,clamp(block+ivec2(x,y),ivec2(0),size-1),0);
      lo=min(lo,near);
      hi=max(hi,near);
    }
    float movePx=length((last.xy-vUv)/wxSkyTexel);
    float moving=smoothstep(.25,3.,movePx);
    // In a still view nothing can trail, and a thin edge may slip between all nine rays at once.
    lo-=.25*(1.-moving);
    hi+=.25*(1.-moving);
    vec4 old=wxRemember(last.xy,movePx);
    old=vec4(wxHeld(old.r,lo.r,hi.r),wxHeld(old.g,lo.g,hi.g),wxHeld(old.b,lo.b,hi.b),wxHeld(old.a,lo.a,hi.a));
    gl_FragColor=marched ? mix(old,fresh,wxHistoryBlend+.24*moving) : mix(old,around,.12*moving);
  }
`

// Computes the exact C0-continuous delta from airSurface (which already applied
// aerial, clearAir, and low-altitude tau up to bound.x) to full wxIntegrate.
const sceneFrag = /* glsl */ `
  // WX_VOL_PASS
  uniform vec3 wxCamPos, wxCamRight, wxCamUp, wxCamFwd;
  uniform vec4 wxFrustum;
  uniform vec2 wxSlabRel, wxSceneJitter;
  uniform float wxMinBound, wxHasSky;
  uniform sampler2D wxSkyCloud;
  varying vec2 vUv;
  ${depth}
  #define cameraPosition wxCamPos
  ${air}
  ${valley}
  ${where}
  void main(){
    // A half-size texel lies on the corner of four pixels. Take the one that the depth beside this
    // map was taken from (occlusion.ts), or a rock there may get the clear air of the sky here.
    vec2 pixel=1./vec2(textureSize(sceneDepth,0));
    float z=distanceAt((floor(vUv/pixel)+.5)*pixel);
    wxWhere=vec4(-1.,z,0.,1.);
    if(z>=clipPlanes.y*.97 || z<=wxMinBound){
      gl_FragColor=vec4(0.,0.,0.,1.);
      return;
    }
    vec3 viewRay=vec3(vUv*wxFrustum.xy+wxFrustum.zw,-1.);
    float rayLen=length(viewRay);
    vec3 d=normalize(wxCamRight*viewRay.x+wxCamUp*viewRay.y+wxCamFwd);
    float limit=z*rayLen;
    float sdy=abs(d.y)<1e-6 ? 1e-6 : d.y;
    vec2 dt=wxSlabRel/sdy;
    vec2 bound=clamp(vec2(min(dt.x,dt.y),max(dt.x,dt.y)),0.,wxReach);
    float mu=max(0.,dot(d,wxSun));
    if((wxDeck.z<=.001 && wxDeck.w<=.001) || min(limit,bound.y)<=bound.x){
      float bank=-1.;
      gl_FragColor=wxValley(vec4(0.,0.,0.,1.),d,limit,mu,1.,bank);
      wxWhere.r=bank;
      return;
    }
    float base=wxDeck.x;
    float rim=wxRim();
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float sunward=pow(mu,5.);
    vec3 haze=wxAirColor(sunward);
    vec2 low0;
    float tau0=wxLowTau(eye,d,base,rim,bound.x,low0);
    // Terrain completely beyond the cloud slab exit reuses the temporally
    // accumulated sky cloud buffer directly instead of re-marching unjittered.
    if(wxHasSky>.5 && wxPooling<=0. && limit>=bound.y && wxSnow<=.001 && (wxSpan.w<=0. || d.y>=0. || limit>=23000.)){
      vec2 skyUv=clamp(vUv+wxSceneJitter,vec2(0.),vec2(1.));
      vec4 sc=textureLod(wxSkyCloud,skyUv,0.);
      float denom=wxAerial(wxReach,d.y)*exp(-tau0);
      if(denom>.05){
        float trans=clamp(sc.a/denom,0.,1.);
        vec3 inscatter=max(vec3(0.),sc.rgb-wxLight*haze*(trans-sc.a));
        float blend=smoothstep(4.,9.,limit);
        gl_FragColor=vec4(inscatter*blend,mix(1.,trans,blend));
        return;
      }
    }
    vec2 deck;
    float path, hitT;
    vec4 cloud=wxMarch(eye,d,limit,mu,sunward,deck,path,hitT);
    vec2 lowFull;
    float tauFull=wxLowTau(eye,d,base,rim,path,lowFull);
    vec3 haze0=haze, hazeFull=haze;
    wxApplySnow(eye,d,low0,haze0,tau0);
    wxApplySnow(eye,d,lowFull,hazeFull,tauFull);
    float t0=exp(-tau0);
    float tFull=exp(-tauFull);
    float t1=clamp(t0>1e-6 ? tFull/t0 : 0.,0.,1.);
    vec3 cloudLit=cloud.a<1. ? mix(haze*(1.-cloud.a),cloud.rgb*wxCloudBow(d),wxAerial(deck.x,d.y)) : vec3(0.);
    float trans=cloud.a*t1;
    vec3 inscatter=wxLight*(cloudLit*tFull+hazeFull*(1.-tFull)-haze0*(1.-t0)*trans);
    float blend=smoothstep(4.,9.,limit);
    gl_FragColor=wxValley(vec4(inscatter*blend,mix(1.,trans,blend)),d,path,mu,cloud.a,hitT);
    wxWhere.r=min(hitT,limit);
  }
`

// Cloud in front of the land, settled over a few frames like the sky's own, so a deck that crosses
// a mountain shows no grain. Only what stood before the same piece of land is carried forward.
const settleFrag = /* glsl */ `
  // WX_VOL_PASS
  uniform vec3 wxCamRight, wxCamUp, wxCamFwd;
  uniform vec4 wxFrustum;
  uniform vec2 wxSkyTexel;
  varying vec2 vUv;
  ${history}
  ${carriedForward}
  uniform sampler2D wxFresh, wxFreshAt, wxPrevAt;
  ${where}
  void main(){
    ivec2 px=ivec2(gl_FragCoord.xy), end=textureSize(wxFresh,0)-1;
    vec4 fresh=texelFetch(wxFresh,px,0);
    vec2 at=texelFetch(wxFreshAt,px,0).rg;
    wxWhere=vec4(at,0.,1.);
    gl_FragColor=fresh;
    if(wxHistoryValid<.5 || at.x<0.) return;
    vec3 ray=wxCamRight*(vUv.x*wxFrustum.x+wxFrustum.z)+wxCamUp*(vUv.y*wxFrustum.y+wxFrustum.w)+wxCamFwd;
    vec3 last=wxLastSeen(normalize(ray),at.x);
    if(last.z<.5) return;
    // The land seen through that place last frame has to be the land seen now.
    float land=dot(ray*at.y+wxCamDelta,wxPrevFwd);
    float was=texelFetch(wxPrevAt,ivec2(last.xy/wxSkyTexel),0).g;
    if(abs(was-land)>.06*land+12.) return;
    vec4 lo=fresh, hi=fresh;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
      ivec2 q=clamp(px+ivec2(x,y),ivec2(0),end);
      if(abs(texelFetch(wxFreshAt,q,0).g-at.y)>.12*at.y+12.) continue;
      vec4 near=texelFetch(wxFresh,q,0);
      lo=min(lo,near);
      hi=max(hi,near);
    }
    float movePx=length((last.xy-vUv)/wxSkyTexel), moving=smoothstep(.25,3.,movePx);
    lo-=.25*(1.-moving);
    hi+=.25*(1.-moving);
    vec4 old=wxRemember(last.xy,movePx);
    old=vec4(wxHeld(old.r,lo.r,hi.r),wxHeld(old.g,lo.g,hi.g),wxHeld(old.b,lo.b,hi.b),wxHeld(old.a,lo.a,hi.a));
    gl_FragColor=mix(old,fresh,.07+.23*moving);
  }
`

export function createVolumetricClouds(uniforms: Record<string, T.IUniform>, disabled = false, source = () => uniforms.wxSun.value as T.Vector3,
  before?: (renderer: T.WebGLRenderer, camera: T.Camera) => void) {
  const skyOpts: T.RenderTargetOptions = {
    format: T.RGBAFormat,
    type: T.HalfFloatType,
    depthBuffer: false,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  }
  // The colour of the cloud, and beside it where it stands.
  const placed = () => {
    const target = new T.WebGLRenderTarget(1, 1, { ...skyOpts, count: 2 }), at = target.textures[1]
    at.format = T.RGFormat
    at.type = T.FloatType
    at.minFilter = at.magFilter = T.NearestFilter
    return target
  }
  const sparse = placed(), phase = new T.Vector2()
  let skyRead = new T.WebGLRenderTarget(1, 1, skyOpts)
  let skyWrite = new T.WebGLRenderTarget(1, 1, skyOpts)
  const sceneFresh = placed()
  let sceneRead = placed(), sceneWrite = placed(), sceneFrame = -1
  uniforms.wxSkyCloud.value = skyRead.texture

  const camPos = new T.Vector3()
  const camRight = new T.Vector3(), camUp = new T.Vector3(), camFwd = new T.Vector3()
  const frustum = new T.Vector4()
  const prevPos = new T.Vector3()
  const prevRight = new T.Vector3(), prevUp = new T.Vector3(), prevFwd = new T.Vector3()
  const prevFrustum = new T.Vector4(), skyFrustum = new T.Vector4()
  const camDelta = new T.Vector3()
  const prevDrift = new T.Vector2(), driftDelta = new T.Vector2()
  const skyTexel = new T.Vector2(), slabRel = new T.Vector2(), sceneJitter = new T.Vector2()
  const clipPlanes = new T.Vector2()
  let minBound = 0

  const quad = new FullScreenQuad()
  const shadow = cloudShadow(uniforms, quad)
  const ridges = landShade(uniforms, quad, source)
  const compositeSlab = new T.Vector2()
  const halfTexel = new T.Vector2()
  const skyUniforms: Record<string, T.IUniform> = {
    ...uniforms,
    wxCamPos: { value: camPos },
    wxCamRight: { value: camRight },
    wxCamUp: { value: camUp },
    wxCamFwd: { value: camFwd },
    wxFrustum: { value: frustum },
    wxPrevRight: { value: prevRight },
    wxPrevUp: { value: prevUp },
    wxPrevFwd: { value: prevFwd },
    wxPrevFrustum: { value: prevFrustum },
    wxCamDelta: { value: camDelta },
    wxDriftDelta: { value: driftDelta },
    wxSkyTexel: { value: skyTexel },
    wxSlabRel: { value: slabRel },
    wxHistoryValid: { value: 0 },
    wxHistoryBlend: { value: 0.12 },
    wxPrevCloud: { value: skyRead.texture },
    wxSparse: { value: sparse.texture },
    wxSparseAt: { value: sparse.textures[1] },
    wxTurn: { value: phase },
  }
  const skyPass = (fragmentShader: string) => new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader, uniforms: skyUniforms, depthTest: false, depthWrite: false, toneMapped: false,
  })
  const sparseMat = skyPass(sparseFrag), rebuildMat = skyPass(rebuildFrag)
  const settleMat = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: settleFrag, depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: {
      ...skyUniforms,
      wxSkyTexel: { value: halfTexel },
      wxHistoryValid: { value: 0 },
      wxPrevCloud: { value: null as T.Texture | null },
      wxPrevAt: { value: null as T.Texture | null },
      wxFresh: { value: sceneFresh.texture },
      wxFreshAt: { value: sceneFresh.textures[1] },
    },
  })

  const sceneDepthUniform = { value: null as T.DepthTexture | null }
  const sceneMat = new T.ShaderMaterial({
    vertexShader: fullscreen,
    fragmentShader: sceneFrag,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      ...uniforms,
      wxCamPos: { value: camPos },
      wxCamRight: { value: camRight },
      wxCamUp: { value: camUp },
      wxCamFwd: { value: camFwd },
      wxFrustum: { value: frustum },
      wxSlabRel: { value: slabRel },
      wxSceneJitter: { value: sceneJitter },
      wxMinBound: { value: 0 },
      wxHasSky: { value: 0 },
      sceneDepth: sceneDepthUniform,
      clipPlanes: { value: clipPlanes },
      contactRange: { value: 130 },
    },
  })

  let qW = 0, qH = 0, frame = 0, hasHistory = false
  let prevBase = 0, prevCover = 0, prevStratus = 0, prevSnow = 0, prevPool = 0, prevLightG = 0

  function ensureSize(worldW: number, worldH: number) {
    const w = Math.max(1, worldW), h = Math.max(1, worldH)
    const halfW = Math.ceil(w / 2), halfH = Math.ceil(h / 2)
    if (w === qW && h === qH) return
    qW = w
    qH = h
    skyRead.setSize(w, h)
    skyWrite.setSize(w, h)
    for (const target of [sparse, sceneFresh, sceneRead, sceneWrite]) target.setSize(halfW, halfH)
    skyTexel.set(1 / w, 1 / h)
    halfTexel.set(1 / halfW, 1 / halfH)
    sceneFrame = -1
    hasHistory = false
  }

  function loadCamera(camera: T.PerspectiveCamera, jitter?: T.Vector2) {
    camera.updateMatrixWorld()
    const e = camera.matrixWorld.elements
    camRight.set(e[0], e[1], e[2])
    camUp.set(e[4], e[5], e[6])
    camFwd.set(-e[8], -e[9], -e[10])
    camPos.set(e[12], e[13], e[14])
    const p = camera.projectionMatrix.elements
    frustum.set(2 / p[0], 2 / p[5], (p[8] - 1) / p[0], (p[9] - 1) / p[5])
    if (jitter) {
      frustum.z += jitter.x * frustum.x
      frustum.w += jitter.y * frustum.y
    }
    clipPlanes.set(camera.near, camera.far)
    const bounds = uniforms.wxSpan.value as T.Vector4
    slabRel.set(bounds.x - camPos.y, bounds.y - camPos.y)
    const maxX = Math.max(Math.abs(frustum.z), Math.abs(frustum.x + frustum.z))
    const maxY = Math.max(Math.abs(frustum.w), Math.abs(frustum.y + frustum.w))
    const maxRayLen = Math.hypot(maxX, maxY, 1)
    // Keep the actual march slab intact. Only widen the composite bounds
    // so rays below the cloud layer can see rain, mist and sunbeams.
    compositeSlab.copy(slabRel)
    const fall = uniforms.wxFall.value as T.Vector4
    if (bounds.w + fall.w + uniforms.wxPooling.value > 0)
      compositeSlab.x = Math.min(slabRel.x, -20 - camPos.y)
    const gap = compositeSlab.x > 0 ? compositeSlab.x : compositeSlab.y < 0 ? -compositeSlab.y : 0
    minBound = gap > 0 ? (gap / maxRayLen) * 0.98 : 0
    sceneMat.uniforms.wxMinBound.value = minBound
  }

  function renderSky(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, worldW: number, worldH: number) {
    if (disabled) return
    ensureSize(worldW, worldH)
    prevPos.copy(camPos)
    prevRight.copy(camRight)
    prevUp.copy(camUp)
    prevFwd.copy(camFwd)
    prevFrustum.copy(skyFrustum)
    loadCamera(camera)
    skyFrustum.copy(frustum)
    const deck = uniforms.wxDeck.value as T.Vector4
    const drift = uniforms.wxDrift.value as T.Vector2
    const snow = uniforms.wxSnow.value as number
    const pool = uniforms.wxPooling.value as number
    const lightG = (uniforms.wxLight.value as T.Color).g
    const valid =
      hasHistory &&
      camPos.distanceToSquared(prevPos) < 2500 &&
      Math.abs(deck.x - prevBase) < 25 &&
      Math.abs(deck.z - prevCover) < 0.06 &&
      Math.abs(deck.w - prevStratus) < 0.06 &&
      Math.abs(snow - prevSnow) < 0.05 &&
      Math.abs(pool - prevPool) < 0.05 &&
      Math.abs(lightG - prevLightG) < 0.05 &&
      Math.abs(frustum.y - prevFrustum.y) < 0.08
    if (valid) {
      camDelta.subVectors(camPos, prevPos)
      driftDelta.subVectors(drift, prevDrift)
      const turn = 1 - Math.max(0, camFwd.dot(prevFwd))
      skyUniforms.wxHistoryBlend.value = T.MathUtils.lerp(0.12, 0.42, T.MathUtils.smoothstep(turn, 0.0005, 0.008))
    } else {
      skyUniforms.wxHistoryBlend.value = 0.12
    }
    skyUniforms.wxHistoryValid.value = valid ? 1 : 0
    skyUniforms.wxPrevCloud.value = skyRead.texture

    frame = (frame + 1) & 1023
    // Each pixel is marched every fourth frame. Step the offset once a round, so that its own
    // samples fill the gaps between them evenly.
    uniforms.wxJitter.value = ((frame >> 2) * 0.61803398875) % 1
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      phase.fromArray(refreshOrder[frame & 3])
      quad.material = sparseMat
      renderer.setRenderTarget(sparse)
      quad.render(renderer)
      quad.material = rebuildMat
      renderer.setRenderTarget(skyWrite)
      quad.render(renderer)
    } finally {
      renderer.autoClear = prevClear
      renderer.setRenderTarget(prevTarget)
      uniforms.wxJitter.value = 0
    }
    const tmp = skyRead
    skyRead = skyWrite
    skyWrite = tmp

    prevDrift.copy(drift)
    prevBase = deck.x
    prevCover = deck.z
    prevStratus = deck.w
    prevSnow = snow
    prevPool = pool
    prevLightG = lightG
    hasHistory = true

    uniforms.wxSkyCloud.value = skyRead.texture
    uniforms.wxInvRes.value.set(1 / Math.max(1, worldW), 1 / Math.max(1, worldH))
    uniforms.wxUseCloudMap.value = 1
    uniforms.wxPostCloud.value = deck.z > 0.001 || deck.w > 0.001 ? 1 : 0
    sceneMat.uniforms.wxHasSky.value = 1
  }

  function renderScene(
    renderer: T.WebGLRenderer,
    camera: T.PerspectiveCamera,
    depthTexture: T.DepthTexture,
    worldW: number,
    worldH: number,
    jitter?: T.Vector2,
  ) {
    if (disabled) return false
    const deck = uniforms.wxDeck.value as T.Vector4
    if (deck.z <= 0.001 && deck.w <= 0.001 && uniforms.wxPooling.value <= 0) return false
    ensureSize(worldW, worldH)
    loadCamera(camera, jitter)
    sceneJitter.set(jitter?.x ?? 0, jitter?.y ?? 0)
    sceneDepthUniform.value = depthTexture
    uniforms.wxJitter.value = (frame * 0.61803398875) % 1
    const { uniforms: settle } = settleMat
    settle.wxHistoryValid.value = skyUniforms.wxHistoryValid.value && ((sceneFrame + 1) & 1023) === frame ? 1 : 0
    settle.wxPrevCloud.value = sceneRead.texture
    settle.wxPrevAt.value = sceneRead.textures[1]
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      quad.material = sceneMat
      renderer.setRenderTarget(sceneFresh)
      quad.render(renderer)
      quad.material = settleMat
      renderer.setRenderTarget(sceneWrite)
      quad.render(renderer)
    } finally {
      renderer.autoClear = prevClear
      renderer.setRenderTarget(prevTarget)
      uniforms.wxJitter.value = 0
    }
    const swap = sceneRead
    sceneRead = sceneWrite
    sceneWrite = swap
    sceneFrame = frame
    return true
  }

  function resetFlags() {
    uniforms.wxUseCloudMap.value = 0
    uniforms.wxPostCloud.value = 0
    sceneMat.uniforms.wxHasSky.value = 0
  }

  function dispose() {
    shadow.dispose()
    ridges.dispose()
    for (const r of [skyRead, skyWrite, sparse, sceneFresh, sceneRead, sceneWrite, sparseMat, rebuildMat, sceneMat, settleMat, quad]) r.dispose()
  }

  return {
    renderShadow(renderer: T.WebGLRenderer, camera: T.Camera) {
      before?.(renderer, camera)
      shadow.render(renderer, camera)
      ridges.render(renderer)
    },
    renderSky,
    renderScene,
    resetFlags,
    dispose,
    get sceneTexture() { return sceneRead.texture },
    // Above a snowy deck a far opaque sky ray can still have a clear
    // foreground ridge. Only collapse depth while immersed in the cloud.
    get whiteout() {
      const deck = uniforms.wxDeck.value as T.Vector4
      const inside = Math.min(camPos.y - deck.x, deck.x + deck.y - camPos.y)
      return uniforms.wxSnow.value * T.MathUtils.smoothstep(inside, 40, 180)
    },
    get skyTexture() { return skyRead.texture },
    get camPos() { return camPos },
    get camRight() { return camRight },
    get camUp() { return camUp },
    get camFwd() { return camFwd },
    get slabRel() { return compositeSlab },
    get minBound() { return minBound },
    get deck() { return uniforms.wxDeck.value as T.Vector4 },
    get solarElevation() { return (uniforms.wxSun.value as T.Vector3).y },
    get haze() { return uniforms.wxHaze.value as T.Vector4 },
    async precompile(renderer: T.WebGLRenderer) {
      if (disabled || !renderer.compileAsync) return
      const prevTarget = renderer.getRenderTarget?.() ?? null
      const plane = new T.PlaneGeometry(2, 2)
      const mesh = new T.Mesh(plane, sparseMat)
      const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
      try {
        const passes: [T.ShaderMaterial, T.WebGLRenderTarget][] = [
          [sparseMat, sparse], [rebuildMat, skyWrite], [sceneMat, sceneFresh], [settleMat, sceneWrite],
        ]
        for (const [mat, target] of passes) {
          mesh.material = mat
          renderer.setRenderTarget(target)
          await renderer.compileAsync(mesh, ortho)
        }
      } finally {
        renderer.setRenderTarget(prevTarget)
        plane.dispose()
      }
    },
  }
}
