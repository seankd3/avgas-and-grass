import * as T from 'three'
import type { Atmosphere } from './atmosphere'

// Draw after the world and sky (5) but before the solid airframe. Custom
// blending keeps weather in the depth-tested opaque queue. The aircraft
// then masks the exact covered samples, including wings *behind* the panes.
// No stencil attachment or renderer recreation on hot reload.
export const weatherBlend = {
  blending: T.CustomBlending,
  blendSrc: T.SrcAlphaFactor,
  blendDst: T.OneMinusSrcAlphaFactor,
  blendSrcAlpha: T.OneFactor,
  depthWrite: false,
}

// The fuel sight tubes share the window material after bake(). Only the
// flat sheets span a full unit UV square with two triangles.
function windows(source: T.BufferGeometry) {
  const uv = source.getAttribute('uv')
  const indices: number[] = []
  for (let k = 0; k < uv.count; k += 3) {
    const u = uv.getX(k),
      v = uv.getY(k)
    const area = (uv.getX(k + 1) - u) * (uv.getY(k + 2) - v) - (uv.getX(k + 2) - u) * (uv.getY(k + 1) - v)
    if (Math.abs(area) === 1) indices.push(k, k + 1, k + 2)
  }
  const panes = source.clone()
  panes.setIndex(indices)
  return panes
}

export function windshield(field: T.Texture, weather: Atmosphere, incident = new T.Color()) {
  const wet = new T.Vector4(),
    flow = new T.Vector4()
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: { incident: { value: incident }, wet: { value: wet }, flow: { value: flow }, grain: { value: field } },
    vertexShader: `
      varying vec2 pane;
      varying vec3 local, face;
      void main(){
        pane=uv; local=position; face=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform vec3 incident;
      uniform vec4 wet; // film, slush, airframe ice, condensation
      uniform vec4 flow; // clock, forward glass travel, ram air, side travel
      uniform sampler2D grain;
      varying vec2 pane;
      varying vec3 local, face;
      vec3 hash(vec2 id){
        vec3 a=fract(id.xyx*vec3(.1031,.1030,.0973));
        a+=dot(a,a.yzx+33.33);
        return fract((a.xxy+a.yzz)*a.zyx);
      }
      // Each bead swells, runs, then leaves tiny satellites in its wake.
      vec3 beads(vec2 st, float run, float strength){
        vec2 id=floor(st);
        vec3 seed=hash(id);
        float mask=smoothstep(seed.x*.88,seed.x*.88+.12,strength);
        if(mask<=0.) return vec3(0.);
        float phase=fract(flow.x*(.12+.37*seed.y)+seed.z);
        float mass=seed.z*seed.z*smoothstep(.0,.46,phase);
        vec2 p=fract(st)-.5-(seed.xy-.5)*.57;
        p.y-=run*(phase*phase-.25)*(.08+.16*mass);
        p.x+=.035*sin(p.y*7.+seed.z*28.);
        float radius=.028+.147*mass;
        p.y/=1.+abs(run)*mass*.62;
        vec2 pr=p/radius;
        float d2=dot(pr,pr);
        float a=d2<1.393 ? (1.-smoothstep(.74,1.18,sqrt(d2)))*smoothstep(.0,.11,phase)*(1.-smoothstep(.74,1.,phase)) : 0.;
        float glint=d2<.93 ? 1.-smoothstep(.08,.48,length(pr-vec2(-.31,.37))) : 0.;
        float reflectance=clamp(.34-.66*pr.y+glint,0.,1.);
        float trail=0.;
        if(abs(p.x)<.034 && abs(p.y)<.43 && p.y*run<0.){
          trail=(1.-smoothstep(.009,.034,abs(p.x)))*smoothstep(0.,.22,-p.y*run)*mass*(1.-smoothstep(.19,.43,abs(p.y)));
        }
        return vec3(reflectance,a,trail)*mask;
      }
      void main(){
        bool side=abs(face.x)>.8;
        bool roof=abs(face.y)>.85;
        vec2 st=roof ? local.xz : side ? local.zy : local.xy;
        if(side && local.x<0.) st.x+=2.73;
        float ram=flow.z;
        float speed=roof ? ram : mix(-.48,1.15,ram);
        vec4 coarse=texture2D(grain,st*.87);
        vec4 fine=texture2D(grain,st*4.7);
        float water=wet.x+.48*wet.y;
        float edge=0.;
        if(wet.z>.001 || wet.w>.001 || wet.y>.001){
          float border=min(min(pane.x,1.-pane.x),min(pane.y,1.-pane.y));
          edge=border+.21*(coarse.b-.5)+.085*(fine.b-.5);
        }
        float frost=0.;
        if(wet.z>.001){
          float crystals=texture2D(grain,st*vec2(7.,22.)+coarse.rg*.024).b;
          float iceEdge=edge+.16*(crystals-.5);
          frost=sqrt(wet.z)*(1.-smoothstep(.01,.14+.51*wet.z,iceEdge))*(.45+crystals);
        }
        float fog=wet.w>.001 ? wet.w*(1.-smoothstep(.01,.48,edge)) : 0.;
        vec3 tint=mix(vec3(.74,.85,.9),vec3(.98),fine.a);
        float crust=frost, liquid=0.;
        // Dry frost and condensation cover the full forward view but
        // need none of the bead tracing or moving liquid textures.
        if(water>.001){
          // Gravity drains parked panes. In flight the streamlines diverge
          // towards the posts and pass aft along both sides and the roof.
          vec2 path=st;
          if(side){
            // Integrate gravity and ram air independently so the pattern
            // keeps sliding continuously through taxi and takeoff.
            path=vec2(st.y+.048*flow.x,st.x-flow.w);
          }else{
            path.x*=exp(-.78*ram*(st.y-.34));
            path.y-=roof ? flow.w : flow.y;
          }
          path.x+=.013*(coarse.b-.5)+.003*(fine.b-.5);
          float exposure=side ? .48 : roof ? .73 : 1.;
          float strength=water*exposure;
          vec3 drops=beads(st*(side ? 38. : 61.),speed,strength);
          vec3 moving=beads(path*vec2(side ? 23. : 33.,25.-ram*11.),speed,strength);
          float rivulet=0.;
          if(wet.y>.001 || strength*(.2+.8*ram)>.001){
            vec2 run=path*vec2(3.8,.29);
            float streams=texture2D(grain,run).b;
            // Flow gathers into broken, tapering threads with a lit meniscus.
            if(strength*(.2+.8*ram)>.001){
              float gather=texture2D(grain,path*vec2(.91,.42)).b;
              float width=(.008+.064*gather)*strength;
              float ridge=abs(streams-.61);
              rivulet=(1.-smoothstep(width*.32,width+.012,ridge))*smoothstep(.46,.68,gather);
              rivulet*=strength*(.2+.8*ram);
              moving.y=clamp(moving.y+rivulet*max(moving.z,.22),0.,1.);
              moving.x=mix(moving.x,smoothstep(.57,.64,streams),rivulet);
            }
            if(wet.y>.001){
              float packed=wet.y*(1.-smoothstep(.01,.23,edge))*(1.-.35*ram);
              float slush=wet.y*smoothstep(.54,.76,streams+.38*(fine.b-.5));
              crust+=packed+slush;
            }
          }
          float bead=max(drops.y,moving.y);
          float light=drops.y>moving.y ? drops.x : moving.x;
          tint=mix(tint,mix(vec3(.055,.095,.12),vec3(1.),light),bead);
          liquid=.16*rivulet+.19*(drops.z+moving.z)+bead*.69;
        }
        float opacity=.29*fog+.89*clamp(crust,0.,1.)+liquid;
        // This layer blends after the world tone curve, in display space.
        tint*=sqrt(clamp(incident,vec3(.0),vec3(1.)));
        gl_FragColor=vec4(tint,clamp(opacity,0.,.96));
      }`,
  })
  let aircraft: T.Object3D | undefined
  const panes: T.Mesh[] = []
  const opaque = new Map<T.Mesh, number>()
  let masked = false
  function mask(active: boolean) {
    if (active === masked) return
    for (const [mesh, order] of opaque) mesh.renderOrder = active ? 8 + order : order
    masked = active
  }
  let last = 0
  return (root?: T.Object3D) => {
    if (root && aircraft !== root) {
      mask(false)
      opaque.clear()
      aircraft = root
      for (const pane of panes) {
        pane.geometry.dispose()
        pane.removeFromParent()
      }
      panes.length = 0
      const glazing: T.Mesh[] = []
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const m = o.material
        if (!m.transparent) opaque.set(o, o.renderOrder)
        if (m instanceof T.MeshStandardMaterial && m.transparent && m.envMap && m.map && m.forceSinglePass) {
          glazing.push(o)
        }
      })
      for (const sheet of glazing) {
        const pane = new T.Mesh(windows(sheet.geometry), material)
        panes.push(pane)
        pane.renderOrder = 7
        sheet.add(pane)
      }
    }
    const dt = weather.time - last
    last = weather.time
    const ram = Math.min(1, weather.speed / 34)
    flow.set(weather.time, flow.y + dt * (0.49 * ram - 0.095), ram, flow.w + dt * ram * 0.58)
    wet.set(weather.film, weather.slush, weather.icing, weather.condensation)
    mask(!!root && (wet.lengthSq() > 0.00001 || weather.conditions.rain + weather.conditions.snow > 0.002))
    for (const pane of panes) pane.visible = !!root && wet.lengthSq() > 0.00001
  }
}
