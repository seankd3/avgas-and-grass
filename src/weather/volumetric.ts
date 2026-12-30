import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { depth } from '../render/post/occlusion'
import { air } from './fog'
import { cloudShadow, shadowSampling } from './cloudShadow'
import { bows } from '../sky/optics'
import { landShade } from './landShade'

// Samples of falling rain along one view ray.
const curtainSteps = 10

// Integrate only the visible air below the base. The same premultiplied
// transform works over both sky radiance and the depth-clipped scene.
const valley = /* glsl */ `
  ${shadowSampling}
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
    float tau=0., light=0.;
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
        // Rain slants downwind from the part of the deck that dropped it.
        vec2 source=p.xz-wxFall.xy*(here.r-p.y)-wxDrift;
        float shower=wxShower(wxRank(source,1.));
        float streak=textureLod(wxField,source/850.,1.5).b;
        float ground=smoothstep(-20.,min(160.,.45*here.r),p.y);
        float veil=.00064*here.b*(2.5*shower-1.5)*(.35+smoothstep(.32,.68,streak))*ground*(1.-smoothstep(4500.,9600.,t));
        // The air here is already hazed for the weather here. Add what stands ahead beyond it.
        veil+=max(0.,here.a-wxHaze.x)*shower*(.7+.6*streak);
        tau+=width*below*smoothstep(50.,360.,t)*veil;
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
    float opacity=visible*(1.-exp(-tau));
    vec3 veil=wxLight*wxAir*mix(vec3(.40,.49,.61),vec3(.96),wxThick.z);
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
const skyFrag = /* glsl */ `
  ${skyView}
  ${skyRay}
  ${history}
  void main(){
    bool hitSlab;
    float hitT;
    vec4 curr=wxSkyRay(vUv,hitSlab,hitT);
    if(hitSlab && wxHistoryValid>.5){
      vec3 d=normalize(wxCamRight*(vUv.x*wxFrustum.x+wxFrustum.z)+wxCamUp*(vUv.y*wxFrustum.y+wxFrustum.w)+wxCamFwd);
      vec3 last=wxLastSeen(d,hitT);
      if(last.z>.5){
        float movePx=length((last.xy-vUv)/wxSkyTexel);
        vec4 prev=wxRemember(last.xy,movePx);
        float motionBoost=smoothstep(.25,3.,movePx)*.18;
        float shock=smoothstep(.35,1.2,length(curr-prev))*.25;
        float alpha=clamp(wxHistoryBlend+motionBoost+shock,wxHistoryBlend,.55);
        curr=mix(prev,curr,alpha);
      }
    }
    gl_FragColor=curr;
  }
`

// Quarter refresh, off unless asked for with ?clouds=quarter. One pixel of every 2 by 2 block is
// marched each frame, in an order that jumps across the block, and the rest are carried forward.
export const refreshOrder = [[0, 0], [1, 1], [1, 0], [0, 1]] as const
const sparseFrag = /* glsl */ `
  ${skyView}
  ${skyRay}
  uniform vec2 wxTurn;
  void main(){
    bool hitSlab;
    float hitT;
    gl_FragColor=wxSkyRay((2.*floor(gl_FragCoord.xy)+wxTurn+.5)*wxSkyTexel,hitSlab,hitT);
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
  uniform sampler2D wxSparse;
  uniform vec2 wxTurn;
  void main(){
    ivec2 px=ivec2(gl_FragCoord.xy), block=px/2, size=textureSize(wxSparse,0);
    vec4 fresh=texelFetch(wxSparse,min(block,size-1),0);
    bool marched=px==2*block+ivec2(wxTurn);
    vec4 around=textureLod(wxSparse,(.5*(vec2(px)-wxTurn)+.5)/vec2(size),0.);
    vec3 ray=wxCamRight*(vUv.x*wxFrustum.x+wxFrustum.z)+wxCamUp*(vUv.y*wxFrustum.y+wxFrustum.w)+wxCamFwd;
    vec3 d=normalize(ray);
    vec2 span, kinds;
    wxDeckSpan(d,span,kinds);
    vec3 last=wxLastSeen(d,clamp(mix(span.x,span.y,.25),100.,wxReach));
    if(last.z<.5){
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
    vec4 old=wxRemember(last.xy,movePx);
    old=vec4(wxHeld(old.r,lo.r,hi.r),wxHeld(old.g,lo.g,hi.g),wxHeld(old.b,lo.b,hi.b),wxHeld(old.a,lo.a,hi.a));
    float moving=smoothstep(.25,3.,movePx);
    gl_FragColor=marched ? mix(old,fresh,max(wxHistoryBlend,.34)+.2*moving) : mix(old,around,.05+.15*moving);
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
  void main(){
    float z=distanceAt(vUv);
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
    if(min(limit,bound.y)<=bound.x){
      gl_FragColor=wxValley(vec4(0.,0.,0.,1.),d,limit,mu,1.);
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
    if(wxHasSky>.5 && limit>=bound.y && wxSnow<=.001 && (wxSpan.w<=0. || d.y>=0. || limit>=23000.)){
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
    gl_FragColor=wxValley(vec4(inscatter*blend,mix(1.,trans,blend)),d,path,mu,cloud.a);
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
  const sceneOpts: T.RenderTargetOptions = {
    format: T.RGBAFormat,
    type: T.HalfFloatType,
    depthBuffer: false,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  }
  const sparse = new T.WebGLRenderTarget(1, 1, skyOpts), phase = new T.Vector2()
  let skyRead = new T.WebGLRenderTarget(1, 1, skyOpts)
  let skyWrite = new T.WebGLRenderTarget(1, 1, skyOpts)
  const sceneTarget = new T.WebGLRenderTarget(1, 1, sceneOpts)
  uniforms.wxSkyCloud.value = skyRead.texture

  const camPos = new T.Vector3()
  const camRight = new T.Vector3(), camUp = new T.Vector3(), camFwd = new T.Vector3()
  const frustum = new T.Vector4()
  const prevPos = new T.Vector3()
  const prevRight = new T.Vector3(), prevUp = new T.Vector3(), prevFwd = new T.Vector3()
  const prevFrustum = new T.Vector4()
  const camDelta = new T.Vector3()
  const prevDrift = new T.Vector2(), driftDelta = new T.Vector2()
  const skyTexel = new T.Vector2(), slabRel = new T.Vector2(), sceneJitter = new T.Vector2()
  const clipPlanes = new T.Vector2()
  let minBound = 0

  const quad = new FullScreenQuad()
  const shadow = cloudShadow(uniforms, quad)
  const ridges = landShade(uniforms, quad, source)
  const compositeSlab = new T.Vector2()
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
    wxHistoryBlend: { value: 0.16 },
    wxPrevCloud: { value: skyRead.texture },
    wxSparse: { value: sparse.texture },
    wxTurn: { value: phase },
  }
  const skyPass = (fragmentShader: string) => new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader, uniforms: skyUniforms, depthTest: false, depthWrite: false, toneMapped: false,
  })
  const skyMat = skyPass(skyFrag)
  // Built on first use, so the ordinary sky never pays to compile them.
  let sparseMat: T.ShaderMaterial | undefined, rebuildMat: T.ShaderMaterial | undefined
  let quarter = false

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
  let prevBase = 0, prevCover = 0, prevStratus = 0, prevSnow = 0, prevLightG = 0

  function ensureSize(worldW: number, worldH: number) {
    const w = Math.max(1, Math.ceil(worldW / 2))
    const h = Math.max(1, Math.ceil(worldH / 2))
    if (w === qW && h === qH) return
    qW = w
    qH = h
    skyRead.setSize(w, h)
    skyWrite.setSize(w, h)
    sparse.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    sceneTarget.setSize(w, h)
    skyTexel.set(1 / w, 1 / h)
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
    loadCamera(camera)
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
    if (valid) {
      camDelta.subVectors(camPos, prevPos)
      driftDelta.subVectors(drift, prevDrift)
      const turn = 1 - Math.max(0, camFwd.dot(prevFwd))
      skyUniforms.wxHistoryBlend.value = T.MathUtils.lerp(0.16, 0.42, T.MathUtils.smoothstep(turn, 0.0005, 0.008))
    } else {
      skyUniforms.wxHistoryBlend.value = 0.16
    }
    skyUniforms.wxHistoryValid.value = valid ? 1 : 0
    skyUniforms.wxPrevCloud.value = skyRead.texture

    frame = (frame + 1) & 1023
    uniforms.wxJitter.value = (frame * 0.61803398875) % 1
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      // A cut or a jump in the light has nothing to carry forward, so march that frame whole.
      if (quarter && valid) {
        phase.fromArray(refreshOrder[frame & 3])
        quad.material = sparseMat ??= skyPass(sparseFrag)
        renderer.setRenderTarget(sparse)
        quad.render(renderer)
        quad.material = rebuildMat ??= skyPass(rebuildFrag)
      } else quad.material = skyMat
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

    prevPos.copy(camPos)
    prevRight.copy(camRight)
    prevUp.copy(camUp)
    prevFwd.copy(camFwd)
    prevFrustum.copy(frustum)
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
    if (deck.z <= 0.001 && deck.w <= 0.001) return false
    ensureSize(worldW, worldH)
    loadCamera(camera, jitter)
    sceneJitter.set(jitter?.x ?? 0, jitter?.y ?? 0)
    sceneDepthUniform.value = depthTexture
    uniforms.wxJitter.value = 0
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      quad.material = sceneMat
      renderer.setRenderTarget(sceneTarget)
      quad.render(renderer)
    } finally {
      renderer.autoClear = prevClear
      renderer.setRenderTarget(prevTarget)
    }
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
    for (const r of [skyRead, skyWrite, sparse, sceneTarget, skyMat, sparseMat, rebuildMat, sceneMat, quad]) r?.dispose()
  }

  return {
    renderShadow(renderer: T.WebGLRenderer, camera: T.Camera) {
      before?.(renderer, camera)
      shadow.render(renderer, camera)
      ridges.render(renderer)
    },
    renderSky,
    /** March a quarter of the sky each frame and carry the rest forward. */
    get quarter() { return quarter },
    set quarter(on: boolean) { quarter = on },
    renderScene,
    resetFlags,
    dispose,
    get sceneTexture() { return sceneTarget.texture },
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
      const mesh = new T.Mesh(plane, skyMat)
      const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
      try {
        const passes: [T.ShaderMaterial, T.WebGLRenderTarget][] = [
          [skyMat, skyWrite],
          [sceneMat, sceneTarget],
        ]
        if (quarter) {
          passes.push([sparseMat ??= skyPass(sparseFrag), sparse], [rebuildMat ??= skyPass(rebuildFrag), skyWrite])
        }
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
