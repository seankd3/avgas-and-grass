import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { depth } from '../render/post/occlusion'
import { air } from './fog'
import { cloudShadow, shadowSampling } from './cloudShadow'
import { landShade } from './landShade'

// Integrate only the visible air below the base. The same premultiplied
// transform works over both sky radiance and the depth-clipped scene.
const valley = /* glsl */ `
  ${shadowSampling}
  uniform vec4 wxFall; // horizontal fall slope, precipitation, shaft strength
  vec4 wxValley(vec4 background,vec3 d,float limit,float mu,float cloudTrans){
    float forwardLight=wxFall.w*smoothstep(.50,.97,mu);
    if(wxFall.z+forwardLight<=0.) return background;
    vec2 span=wxInterval(-20.,wxDeck.x,d.y,min(limit,9600.));
    float len=span.y-span.x;
    if(len<1.) return background;
    // Looking down through a gap, the deck is in front of the curtain.
    // Gate its contribution by the remaining light through that deck.
    float visible=mix(1.,cloudTrans,smoothstep(0.,60.,cameraPosition.y-wxDeck.x));
    float rain=0., light=0.;
    // Concentrate samples close to the observer in short visibility.
    float reach=min(len,9600./(1.+5.*wxFall.z));
    for(int i=0;i<4;i++){
      float t=span.x+reach*(float(i)+.5)*.25;
      vec3 p=cameraPosition+t*d;
      float weight=smoothstep(50.,360.,t)*(1.-smoothstep(4500.,9600.,t));
      if(wxFall.z>0.){
        vec2 source=p.xz-wxFall.xy*(wxDeck.x-p.y);
        float core=wxColumn(source).g;
        float streak=textureLod(wxField,(source-wxDrift)/850.,1.5).b;
        float ground=smoothstep(-20.,min(160.,.45*wxDeck.x),p.y);
        rain+=weight*ground*core*(.35+smoothstep(.32,.68,streak));
      }
      if(forwardLight>0.) light+=weight*smoothstep(.42,.99,wxThroughCloud(p));
    }
    float opacity=visible*(1.-exp(-rain*wxFall.z*reach*.00016));
    vec3 veil=wxLight*wxAir*mix(vec3(.40,.49,.61),vec3(.96),wxSnow);
    float dawnShaft=1.+1.35*wxGrazing()*pow(mu,4.);
    vec3 shaftTint=mix(vec3(1.,.82,.58),vec3(1.,.74,.44),wxGrazing());
    vec3 shaft=wxLight*shaftTint*visible*forwardLight*light*reach*.0000019*dawnShaft;
    return vec4(mix(background.rgb,veil,opacity)+shaft,background.a*(1.-opacity));
  }
`

export type VolumetricClouds = ReturnType<typeof createVolumetricClouds>

// Outputs pre-multiplied sky atmosphere (rgb = wxLight * inscatter, a = trans)
// so the full-res sky dome resolves in one bilinear fetch: sky * c.a + c.rgb.
const skyFrag = /* glsl */ `
  // WX_VOL_PASS
  uniform vec3 wxCamPos, wxCamRight, wxCamUp, wxCamFwd;
  uniform vec4 wxFrustum;
  uniform vec3 wxPrevRight, wxPrevUp, wxPrevFwd, wxCamDelta;
  uniform vec4 wxPrevFrustum;
  uniform vec2 wxDriftDelta, wxSkyTexel, wxSlabRel;
  uniform float wxHistoryValid, wxHistoryBlend;
  uniform sampler2D wxPrevCloud;
  varying vec2 vUv;
  #define cameraPosition wxCamPos
  ${air}
  ${valley}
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
  void main(){
    vec3 viewRay=vec3(vUv*wxFrustum.xy+wxFrustum.zw,-1.);
    vec3 d=normalize(wxCamRight*viewRay.x+wxCamUp*viewRay.y+wxCamFwd);
    float sdy=abs(d.y)<1e-6 ? 1e-6 : d.y;
    vec2 dt=wxSlabRel/sdy;
    vec2 bound=clamp(vec2(min(dt.x,dt.y),max(dt.x,dt.y)),0.,26000.);
    bool hitSlab=bound.y>bound.x && (wxDeck.z>.001 || wxDeck.w>.001);
    vec3 eye=cameraPosition-vec3(wxDrift.x,0.,wxDrift.y);
    float mu=max(0.,dot(d,wxSun));
    float sunward=pow(mu,5.);
    float base=wxDeck.x;
    float rim=wxRim();
    vec2 deck=vec2(0.);
    float path=26000., hitT=26000.;
    vec4 cloud=vec4(0.,0.,0.,1.);
    if(hitSlab) cloud=wxMarch(eye,d,26000.,mu,sunward,rim,deck,path,hitT);
    vec3 haze=wxAirColor(sunward);
    float aerial=wxAerial(26000.,d.y);
    vec3 scatter=haze*(1.-aerial)*cloud.a;
    if(cloud.a<1.) scatter+=mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(deck.x,d.y));
    vec2 low;
    float tau=wxLowTau(eye,d,base,rim,path,low);
    wxApplySnow(eye,d,low,haze,tau);
    float lowTrans=exp(-tau);
    float trans=aerial*cloud.a*lowTrans;
    vec4 curr=vec4(wxLight*mix(haze,scatter,lowTrans),trans);
    curr=wxValley(curr,d,path,mu,cloud.a);
    if(hitSlab && wxHistoryValid>.5){
      vec3 rel=d*hitT+wxCamDelta-vec3(wxDriftDelta.x,0.,wxDriftDelta.y);
      float pz=dot(rel,wxPrevFwd);
      if(pz>1.){
        vec2 prevUv=vec2(
          (dot(rel,wxPrevRight)/pz-wxPrevFrustum.z)/wxPrevFrustum.x,
          (dot(rel,wxPrevUp)/pz-wxPrevFrustum.w)/wxPrevFrustum.y
        );
        vec2 lo=.5*wxSkyTexel, hi=1.-lo;
        if(prevUv.x>=lo.x && prevUv.x<=hi.x && prevUv.y>=lo.y && prevUv.y<=hi.y){
          vec2 prevPx=prevUv/wxSkyTexel, curPx=vUv/wxSkyTexel;
          float movePx=length(prevPx-curPx);
          vec4 prev=movePx<.05 ? textureLod(wxPrevCloud,prevUv,0.) : wxHistorySample(prevUv,lo,hi);
          float motionBoost=smoothstep(.25,3.,movePx)*.18;
          float shock=smoothstep(.35,1.2,length(curr-prev))*.25;
          float alpha=clamp(wxHistoryBlend+motionBoost+shock,wxHistoryBlend,.55);
          curr=mix(prev,curr,alpha);
        }
      }
    }
    gl_FragColor=curr;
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
    vec2 bound=clamp(vec2(min(dt.x,dt.y),max(dt.x,dt.y)),0.,26000.);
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
    if(wxHasSky>.5 && limit>=bound.y && wxSnow<=.001 && (wxFall.z<=0. || d.y>=0. || limit>=9600.)){
      vec2 skyUv=clamp(vUv+wxSceneJitter,vec2(0.),vec2(1.));
      vec4 sc=textureLod(wxSkyCloud,skyUv,0.);
      float denom=wxAerial(26000.,d.y)*exp(-tau0);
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
    vec4 cloud=wxMarch(eye,d,limit,mu,sunward,rim,deck,path,hitT);
    vec2 lowFull;
    float tauFull=wxLowTau(eye,d,base,rim,path,lowFull);
    vec3 haze0=haze, hazeFull=haze;
    wxApplySnow(eye,d,low0,haze0,tau0);
    wxApplySnow(eye,d,lowFull,hazeFull,tauFull);
    float t0=exp(-tau0);
    float tFull=exp(-tauFull);
    float t1=clamp(t0>1e-6 ? tFull/t0 : 0.,0.,1.);
    vec3 cloudLit=cloud.a<1. ? mix(haze*(1.-cloud.a),cloud.rgb,wxAerial(deck.x,d.y)) : vec3(0.);
    float trans=cloud.a*t1;
    vec3 inscatter=wxLight*(cloudLit*tFull+hazeFull*(1.-tFull)-haze0*(1.-t0)*trans);
    float blend=smoothstep(4.,9.,limit);
    gl_FragColor=wxValley(vec4(inscatter*blend,mix(1.,trans,blend)),d,path,mu,cloud.a);
  }
`

export function createVolumetricClouds(uniforms: Record<string, T.IUniform>, disabled = false, source = () => uniforms.wxSun.value as T.Vector3) {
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
  const skyMat = new T.ShaderMaterial({
    vertexShader: fullscreen,
    fragmentShader: skyFrag,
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
  let prevBase = 0, prevCover = 0, prevStratus = 0, prevSnow = 0, prevLightG = 0

  function ensureSize(worldW: number, worldH: number) {
    const w = Math.max(1, Math.ceil(worldW / 2))
    const h = Math.max(1, Math.ceil(worldH / 2))
    if (w === qW && h === qH) return
    qW = w
    qH = h
    skyRead.setSize(w, h)
    skyWrite.setSize(w, h)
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
    const haze = uniforms.wxHaze.value as T.Vector4
    const rim = Math.min(240, deck.y * 0.55, Math.max(16 + 48 * haze.y * haze.y, 0.28 * deck.x))
    const pad = deck.w > 0 ? 1.8 * rim : 0
    slabRel.set(deck.x - pad - camPos.y, deck.x + deck.y + pad - camPos.y)
    const maxX = Math.max(Math.abs(frustum.z), Math.abs(frustum.x + frustum.z))
    const maxY = Math.max(Math.abs(frustum.w), Math.abs(frustum.y + frustum.w))
    const maxRayLen = Math.hypot(maxX, maxY, 1)
    // Keep the actual march slab intact. Only widen the composite bounds
    // so terrain rays that never enter cloud can still see falling rain.
    compositeSlab.copy(slabRel)
    const fall = uniforms.wxFall.value as T.Vector4
    if (camPos.y < deck.x && fall.z + fall.w > 0) compositeSlab.x = Math.min(slabRel.x, -20 - camPos.y)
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
      skyMat.uniforms.wxHistoryBlend.value = T.MathUtils.lerp(0.16, 0.42, T.MathUtils.smoothstep(turn, 0.0005, 0.008))
    } else {
      skyMat.uniforms.wxHistoryBlend.value = 0.16
    }
    skyMat.uniforms.wxHistoryValid.value = valid ? 1 : 0
    skyMat.uniforms.wxPrevCloud.value = skyRead.texture

    frame = (frame + 1) & 1023
    uniforms.wxJitter.value = (frame * 0.61803398875) % 1
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      quad.material = skyMat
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
    for (const r of [skyRead, skyWrite, sceneTarget, skyMat, sceneMat, quad]) r.dispose()
  }

  return {
    renderShadow(renderer: T.WebGLRenderer, camera: T.Camera) {
      shadow.render(renderer, camera)
      ridges.render(renderer)
    },
    renderSky,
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
  }
}
