import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { depth } from '../render/post/occlusion'
import { air, sunReached } from './fog'
import { cloudShadow, shadowSampling } from './cloudShadow'
import { bows } from '../sky/optics'
import { landShade } from './landShade'

// Samples of falling rain along one view ray.
const curtainSteps = 10

// Integrate only the visible air below the base. The same premultiplied
// transform works over both sky radiance and the depth-clipped scene.
const valley = /* glsl */ `
  ${shadowSampling}
  ${sunReached}
  ${bows}
  vec4 wxValley(vec4 background,vec3 d,float limit,float mu,float cloudTrans){
    float forwardLight=wxFall.w*smoothstep(.50,.97,mu);
    if(max(wxFall.z,wxSpan.w)+forwardLight<=0.) return background;
    vec2 span=wxInterval(-20.,wxSpan.z+100.,d.y,min(limit,23000.));
    float len=span.y-span.x;
    if(len<1.) return background;
    // Looking down through a gap, the deck is in front of the curtain.
    // Gate its contribution by the remaining light through that deck.
    float visible=mix(1.,cloudTrans,smoothstep(0.,60.,cameraPosition.y-wxDeck.x));
    float tau=0., light=0., opacity=0.;
    if(max(wxFall.z,wxSpan.w)>0.){
      float from=span.x;
      // Concentrate samples close to the observer in short visibility.
      for(int i=0;i<${curtainSteps};i++){
        if(from>=span.y) break;
        // The same places on every ray, wherever it ends. Steps that followed the land or the sea
        // slid over the rain and drew it out into bands.
        float to=min(span.y,span.x+23000.*pow(float(i+1)/${curtainSteps}.,1.8)), width=to-from, t=.5*(from+to);
        from=to;
        vec3 p=cameraPosition+t*d;
        vec4 here=wxHere(p.xz);
        float below=1.-smoothstep(here.r-20.,here.r+100.,p.y);
        if(here.b*below<=0.) continue;
        // Rain slants downwind from the part of the deck that dropped it.
        vec2 source=p.xz-wxFall.xy*(here.r-p.y)-wxDrift;
        // Read no finer than the steps, or a far shower breaks up into upright bars. Single streaks
        // show only close by. From afar a shower is one soft shaft under its own cloud, which frays
        // and dries as it falls.
        float shower=wxShower(wxRank(source,max(1.,log2(width/60.))));
        float near=1.-smoothstep(900.,2000.,t), far=smoothstep(2000.,3600.,t);
        float grey=textureLod(wxField,source/(t<2000. ? 850. : 5200.),1.5).b;
        float streak=mix(.5,grey,near), seen=inversesqrt(1.+width/220.);
        float ground=smoothstep(-20.,min(160.,.45*here.r),p.y)*mix(1.,smoothstep(-.35,.55,clamp(p.y/here.r,0.,1.)+1.6*(grey-.5)),far);
        float veil=.00064*here.b*(2.5*shower-1.5)*(.35+mix(.5,smoothstep(.32,.68,streak),seen))*ground*(1.-smoothstep(4500.,9600.,t));
        // The air here is already hazed for the weather here. Add what stands ahead beyond it.
        veil+=max(0.,here.a-wxHaze.x)*shower*(1.+.6*seen*(streak-.5));
        float more=width*below*smoothstep(50.,360.,t)*veil;
        // It stands behind the air between, and thick air here hides it.
        opacity+=exp(-tau-wxHaze.x*(t-span.x))*(1.-exp(-more));
        tau+=more;
      }
    }
    if(forwardLight>0.){
      float reach=min(len,9600.);
      for(int i=0;i<4;i++){
        float t=span.x+reach*(float(i)+.5)*.25;
        light+=smoothstep(50.,360.,t)*(1.-smoothstep(4500.,9600.,t))*smoothstep(.42,.99,wxThroughCloud(cameraPosition+t*d));
      }
      light*=reach;
    }
    opacity*=visible;
    vec3 veil=wxLight*wxAir*mix(vec3(.40,.46,.54),vec3(.96),wxThick.z);
    float dawnShaft=1.+1.35*wxGrazing()*pow(mu,4.);
    vec3 shaftTint=mix(vec3(1.,.82,.58),vec3(1.,.74,.44),wxGrazing());
    vec3 shaft=wxLight*shaftTint*visible*forwardLight*light*.0000019*dawnShaft;
    if(max(wxFall.z,wxSpan.w)>0.) shaft+=visible*wxBow(d,span);
    return vec4(mix(background.rgb,veil,opacity)+shaft,background.a*(1.-opacity));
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
    if(cloud.a<1.) cloud.rgb*=wxCloudBow(d,cloud.a,hitT);
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(wxReach,d.y);
    vec3 scatter=haze*(1.-aerial)*cloud.a;
    if(cloud.a<1.) scatter+=mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(max(deck.x,hitT),d.y));
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,path,low);
    wxApplySnow(eye,d,low,tau);
    float lowTrans=exp(-tau);
    float trans=aerial*cloud.a*lowTrans;
    vec4 curr=vec4(wxLight*mix(haze,scatter,lowTrans),trans);
    curr=wxValley(curr,d,path,mu,cloud.a);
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
    // Hold it between the four texels it stands among. The filter overshoots, and a sky that drifts
    // a tenth of a pixel a frame would feed the overshoot back until it stood out as crumbs.
    ivec2 at=ivec2(corner), end=textureSize(wxPrevCloud,0)-1;
    vec4 a=texelFetch(wxPrevCloud,clamp(at,ivec2(0),end),0), b=texelFetch(wxPrevCloud,clamp(at+ivec2(1,0),ivec2(0),end),0);
    vec4 c=texelFetch(wxPrevCloud,clamp(at+ivec2(0,1),ivec2(0),end),0), d=texelFetch(wxPrevCloud,clamp(at+1,ivec2(0),end),0);
    return clamp(outC,min(min(a,b),min(c,d)),max(max(a,b),max(c,d)));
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
    return vec3(uv,uv.x>=0. && uv.x<=1. && uv.y>=0. && uv.y<=1. ? 1. : 0.);
  }
  vec4 wxRemember(vec2 uv,float movePx){
    return movePx<.05 ? textureLod(wxPrevCloud,uv,0.) : wxHistorySample(uv,.5*wxSkyTexel,1.-.5*wxSkyTexel);
  }
  // 0 in a still view, 1 on the move. Straight ahead nothing shifts, yet the eye still nears the
  // cloud there. Count its step as if seen from the side, or old light hangs ahead as a pale disc.
  float wxMoving(float movePx,float far){
    return smoothstep(.25,3.,max(movePx,length(wxCamDelta)/(max(far,1.)*wxSkyTexel.y*wxFrustum.y)));
  }
`
/** Passes drawn at once after a cut, or a sudden change seen by an eye at rest. The title and a paused game may show that one frame for minutes. */
export const settlePasses = 12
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
    vec2 middle=.5*(vec2(px)-wxTurn)+.5;
    vec4 around=textureLod(wxSparse,middle/vec2(size),0.);
    vec3 d=normalize(wxCamRight*(vUv.x*wxFrustum.x+wxFrustum.z)+wxCamUp*(vUv.y*wxFrustum.y+wxFrustum.w)+wxCamFwd);
    float far=texelFetch(wxSparseAt,min(block,size-1),0).r;
    vec3 last=wxLastSeen(d,far);
    // Sky new to the view, or a jump in the light, has nothing to carry forward. Bare rays would
    // stay on as square crumbs.
    if(wxHistoryValid<.5 || last.z<.5){
      gl_FragColor=vec4(0.);
      for(int i=0;i<4;i++) gl_FragColor+=.25*textureLod(wxSparse,(middle+.6*vec2(ivec2(i&1,i>>1)*2-1))/vec2(size),0.);
      return;
    }
    vec4 lo=fresh, hi=fresh, soft=vec4(0.);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
      vec4 near=texelFetch(wxSparse,clamp(block+ivec2(x,y),ivec2(0),size-1),0);
      lo=min(lo,near);
      hi=max(hi,near);
      soft+=near/float(4<<(x*x+y*y));
    }
    float movePx=length((last.xy-vUv)/wxSkyTexel);
    float moving=wxMoving(movePx,far);
    // Where neighbours differ by a few hundredths there is no shape to blur, only grain.
    vec4 spread=hi-lo;
    float quiet=moving*(1.-smoothstep(.04,.14,max(spread.g/(hi.g+.05),spread.a)));
    // In a still view nothing can trail, and a thin edge may slip between all nine rays at once.
    lo-=.25*(1.-moving);
    hi+=.25*(1.-moving);
    vec4 old=wxRemember(last.xy,movePx);
    old=vec4(wxHeld(old.r,lo.r,hi.r),wxHeld(old.g,lo.g,hi.g),wxHeld(old.b,lo.b,hi.b),wxHeld(old.a,lo.a,hi.a));
    // Share the grain of single rays out among neighbours, most on the move, when there is no time
    // to average it away.
    gl_FragColor=marched ? mix(old,mix(fresh,soft,.4+.4*moving+.2*quiet),wxHistoryBlend+.24*moving)
      : mix(old,mix(around,soft,.7*quiet),.12*moving+.24*quiet);
  }
`

// Computes the exact C0-continuous delta from airSurface (which already applied
// aerial, clearAir, and low-altitude tau up to bound.x) to full wxIntegrate.
const sceneFrag = /* glsl */ `
  // WX_VOL_PASS
  uniform vec3 wxCamPos, wxCamRight, wxCamUp, wxCamFwd;
  uniform vec4 wxFrustum;
  uniform vec2 wxSlabRel;
  uniform float wxMinBound;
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
    vec3 toDeck=wxDeckRay(d);
    float sdy=abs(toDeck.y)<1e-6 ? 1e-6 : toDeck.y;
    vec2 dt=wxSlabRel/sdy;
    vec2 bound=clamp(vec2(min(dt.x,dt.y),max(dt.x,dt.y)),0.,wxReach);
    float mu=max(0.,dot(d,wxSun));
    if(min(limit,bound.y)<=bound.x){
      gl_FragColor=wxValley(vec4(0.,0.,0.,1.),d,limit,mu,1.);
      return;
    }
    float base=wxDeck.x;
    float rim=wxRim();
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float sunward=pow(mu,5.);
    vec3 haze=wxAirColor(sunward*mix(1.,wxSunReach(d,limit),wxDrawnLand(limit)));
    vec2 low0;
    float tau0=wxLowTau(eye,d,base,rim,bound.x,low0);
    vec2 deck;
    float path, hitT;
    vec4 cloud=wxMarch(eye,toDeck,limit,mu,sunward,deck,path,hitT);
    wxWhere.r=min(hitT,limit);
    vec2 lowFull;
    float tauFull=wxLowTau(eye,d,base,rim,path,lowFull);
    wxApplySnow(eye,d,low0,tau0);
    wxApplySnow(eye,d,lowFull,tauFull);
    float t0=exp(-tau0);
    float tFull=exp(-tauFull);
    float t1=clamp(t0>1e-6 ? tFull/t0 : 0.,0.,1.);
    vec3 cloudLit=cloud.a<1. ? mix(haze*(1.-cloud.a),cloud.rgb*wxCloudBow(d,cloud.a,hitT),wxAerial(max(deck.x,hitT),d.y)) : vec3(0.);
    float trans=cloud.a*t1;
    vec3 inscatter=wxLight*(cloudLit*tFull+haze*(1.-tFull-(1.-t0)*trans));
    float blend=smoothstep(4.,9.,limit);
    gl_FragColor=wxValley(vec4(inscatter*blend,mix(1.,trans,blend)),d,path,mu,cloud.a);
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
    if(at.x<0.) return;
    vec4 lo=fresh, hi=fresh, soft=.25*fresh;
    float weight=.25;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
      ivec2 q=clamp(px+ivec2(x,y),ivec2(0),end);
      if((x==0 && y==0) || abs(texelFetch(wxFreshAt,q,0).g-at.y)>.12*at.y+12.) continue;
      vec4 near=texelFetch(wxFresh,q,0);
      lo=min(lo,near);
      hi=max(hi,near);
      float w=1./float(4<<(x*x+y*y));
      soft+=w*near;
      weight+=w;
    }
    soft/=weight;
    // Land new to the view has nothing to settle with. Bare grain would stay fixed on the screen.
    gl_FragColor=soft;
    if(wxHistoryValid<.5) return;
    vec3 ray=wxCamRight*(vUv.x*wxFrustum.x+wxFrustum.z)+wxCamUp*(vUv.y*wxFrustum.y+wxFrustum.w)+wxCamFwd;
    vec3 last=wxLastSeen(normalize(ray),at.x);
    if(last.z<.5) return;
    // The land seen through that place last frame has to be the land seen now.
    float land=dot(ray*at.y+wxCamDelta,wxPrevFwd);
    float room=.06*land+12.;
    ivec2 there=clamp(ivec2(last.xy/wxSkyTexel),ivec2(0),end);
    if(abs(texelFetch(wxPrevAt,there,0).g-land)>room) return;
    // Beside the edge of that land a filtered read would mix in the empty sky, a little more each
    // frame, until the ridge stood out of the cloud that hides it. Take the one texel there.
    vec2 corner=last.xy/wxSkyTexel-.5;
    bool inside=true;
    for(int i=0;i<4;i++)
      inside=inside && abs(texelFetch(wxPrevAt,clamp(ivec2(floor(corner))+ivec2(i&1,i>>1),ivec2(0),end),0).g-land)<=room;
    float movePx=length((last.xy-vUv)/wxSkyTexel), moving=wxMoving(movePx,at.x);
    lo-=.25*(1.-moving);
    hi+=.25*(1.-moving);
    vec4 old=inside ? wxRemember(last.xy,movePx) : texelFetch(wxPrevCloud,there,0);
    old=vec4(wxHeld(old.r,lo.r,hi.r),wxHeld(old.g,lo.g,hi.g),wxHeld(old.b,lo.b,hi.b),wxHeld(old.a,lo.a,hi.a));
    gl_FragColor=mix(old,mix(fresh,soft,.4+.4*moving),.07+.23*moving);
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
  const skyTexel = new T.Vector2(), slabRel = new T.Vector2()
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
      wxMinBound: { value: 0 },
      sceneDepth: sceneDepthUniform,
      clipPlanes: { value: clipPlanes },
      contactRange: { value: 130 },
    },
  })

  let qW = 0, qH = 0, frame = 0, drawn = false, hasHistory = false, still = 0
  let prevBase = 0, prevCover = 0, prevStratus = 0, prevSnow = 0, prevLightG = 0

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
    const deck = uniforms.wxDeck.value as T.Vector4
    const bounds = uniforms.wxSpan.value as T.Vector4
    slabRel.set(bounds.x - camPos.y, bounds.y - camPos.y)
    const maxX = Math.max(Math.abs(frustum.z), Math.abs(frustum.x + frustum.z))
    const maxY = Math.max(Math.abs(frustum.w), Math.abs(frustum.y + frustum.w))
    const maxRayLen = Math.hypot(maxX, maxY, 1)
    // Keep the actual march slab intact. Only widen the composite bounds
    // so terrain rays that never enter cloud can still see falling rain.
    compositeSlab.copy(slabRel)
    const fall = uniforms.wxFall.value as T.Vector4
    if (camPos.y < Math.max(deck.x, bounds.z) && bounds.w + fall.w > 0) compositeSlab.x = Math.min(slabRel.x, -20 - camPos.y)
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
    const lightG = (uniforms.wxLight.value as T.Color).g
    const valid =
      hasHistory &&
      camPos.distanceToSquared(prevPos) < 2500 &&
      Math.abs(deck.x - prevBase) < 25 &&
      Math.abs(deck.z - prevCover) < 0.06 &&
      Math.abs(deck.w - prevStratus) < 0.06 &&
      Math.abs(snow - prevSnow) < 0.05 &&
      Math.abs(lightG - prevLightG) < 0.05 &&
      Math.abs(frustum.y - prevFrustum.y) < 0.08
    // On the move, a jump in the light or the lens settles over the next frames, hidden by the
    // movement. Nor may a zoom at rest settle anew on every frame.
    const moved = camPos.distanceToSquared(prevPos)
    const atOnce = !drawn || moved >= 2500 || (skyUniforms.wxHistoryValid.value > 0 && moved < 1e-4 && camFwd.dot(prevFwd) > 1 - 1e-7)
    drawn = true
    if (valid) {
      camDelta.subVectors(camPos, prevPos)
      driftDelta.subVectors(drift, prevDrift)
      const turn = 1 - Math.max(0, camFwd.dot(prevFwd))
      still = turn < 1e-7 && camDelta.lengthSq() < 0.01 ? Math.min(still + 1, 80) : 0
      // Remember longer the longer the eye rests.
      skyUniforms.wxHistoryBlend.value = T.MathUtils.lerp(T.MathUtils.lerp(0.12, 0.05, still / 80), 0.42,
        T.MathUtils.smoothstep(turn, 0.0005, 0.008))
    } else still = 0
    skyUniforms.wxHistoryValid.value = valid ? 1 : 0
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      for (let pass = !valid && atOnce ? 0 : settlePasses - 1; pass < settlePasses; pass++) {
        if (!valid && atOnce && pass) {
          // The same view again, averaged plainly with what is there.
          camDelta.setScalar(0)
          driftDelta.set(0, 0)
          prevRight.copy(camRight)
          prevUp.copy(camUp)
          prevFwd.copy(camFwd)
          prevFrustum.copy(frustum)
          skyUniforms.wxHistoryValid.value = 1
          skyUniforms.wxHistoryBlend.value = 1 / (1 + (pass >> 2))
        }
        frame = (frame + 1) & 1023
        // Each pixel is marched every fourth pass. Step the offset once a round, so that its own
        // samples fill the gaps between them evenly.
        uniforms.wxJitter.value = ((frame >> 2) * 0.61803398875) % 1
        phase.fromArray(refreshOrder[frame & 3])
        skyUniforms.wxPrevCloud.value = skyRead.texture
        quad.material = sparseMat
        renderer.setRenderTarget(sparse)
        quad.render(renderer)
        quad.material = rebuildMat
        renderer.setRenderTarget(skyWrite)
        quad.render(renderer)
        const tmp = skyRead
        skyRead = skyWrite
        skyWrite = tmp
      }
    } finally {
      renderer.autoClear = prevClear
      renderer.setRenderTarget(prevTarget)
      uniforms.wxJitter.value = 0
    }
    prevDrift.copy(drift)
    prevBase = deck.x
    prevCover = deck.z
    prevStratus = deck.w
    prevSnow = snow
    prevLightG = lightG
    hasHistory = true

    uniforms.wxSkyCloud.value = skyRead.texture
    uniforms.wxInvRes.value.set(1 / Math.max(1, worldW), 1 / Math.max(1, worldH))
    uniforms.wxUseCloudMap.value = 1
    uniforms.wxPostCloud.value = deck.z > 0.001 || deck.w > 0.001 ? 1 : 0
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
    if (deck.z <= 0.001 && deck.w <= 0.001) return false
    ensureSize(worldW, worldH)
    loadCamera(camera, jitter)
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
