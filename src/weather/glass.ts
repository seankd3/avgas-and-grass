import * as T from 'three'
import type { Atmosphere } from './atmosphere'

// The cockpit batches all its plexiglass into one mesh. Use that exact
// geometry, so a head turn, zoom or strut crossing never shifts the mask.
export function windshield(field: T.Texture, weather: Atmosphere) {
  const wet = new T.Vector4(),
    flow = new T.Vector3()
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: { wet: { value: wet }, flow: { value: flow }, grain: { value: field } },
    vertexShader: `
      varying vec2 pane;
      varying vec3 local, face;
      void main(){
        pane=uv; local=position; face=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform vec4 wet; // film, slush, airframe ice, condensation
      uniform vec3 flow; // clock, integrated flow, ram air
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
        float phase=fract(flow.x*(.19+.29*seed.y)+seed.z);
        vec2 p=fract(st)-.5-(seed.xy-.5)*.51;
        p.y-=run*(phase*phase-.25)*.20;
        p.x+=.035*sin(p.y*7.+seed.z*28.);
        float radius=.034+.125*seed.z*seed.z;
        p.y/=1.+abs(run)*.56;
        float d=length(p)/radius;
        float a=(1.-smoothstep(.74,1.18,d))*smoothstep(.0,.11,phase)*(1.-smoothstep(.74,1.,phase));
        float glint=1.-smoothstep(.08,.48,length(p/radius-vec2(-.31,.37)));
        float reflectance=clamp(.34-.66*p.y/radius+glint,0.,1.);
        float trail=(1.-smoothstep(.013,.041,abs(p.x)))*smoothstep(0.,.22,-p.y*run)*seed.z;
        return vec3(reflectance,a,trail)*smoothstep(seed.x*.88,seed.x*.88+.12,strength);
      }
      void main(){
        bool side=abs(face.x)>.8;
        bool roof=abs(face.y)>.85;
        vec2 st=roof ? local.xz : side ? vec2(local.y,local.z) : local.xy;
        float ram=flow.z;
        float speed=side||roof ? .2+ram : ram*1.6-.38;
        float border=min(min(pane.x,1.-pane.x),min(pane.y,1.-pane.y));
        vec4 coarse=texture2D(grain,st*.87);
        vec4 fine=texture2D(grain,st*4.7);
        float edge=border+.21*(coarse.b-.5)+.085*(fine.b-.5);
        float water=wet.x+.48*wet.y;
        vec2 path=st;
        path.x-=side||roof ? .0 : st.x*st.y*ram*.36;
        path.y-=flow.y*(side||roof ? 1.33 : 1.);
        path.x+=.007*(coarse.b-.5);
        vec3 drops=beads(st*57.,speed,water);
        vec3 moving=beads(path*vec2(30.,23.-ram*10.),speed,water);
        vec2 run=path*vec2(3.8,.29);
        float streams=texture2D(grain,run).b;
        float rivulet=smoothstep(.61,.76,streams)*water*(.26+ram*.74);
        float packed=wet.y*(1.-smoothstep(.01,.23,edge))*(1.-.35*ram);
        float slush=wet.y*smoothstep(.54,.76,streams+.38*(fine.b-.5));
        float crystals=texture2D(grain,st*vec2(7.,22.)+coarse.rg*.024).b;
        float iceEdge=edge+.16*(crystals-.5);
        float frost=sqrt(wet.z)*(1.-smoothstep(.01,.14+.51*wet.z,iceEdge))*(.45+crystals);
        float fog=wet.w*(1.-smoothstep(.01,.48,edge));
        float crust=clamp(packed+slush+frost,0.,1.);
        float opacity=.29*fog+.89*crust+.16*rivulet+.19*(drops.z+moving.z);
        vec3 tint=mix(vec3(.74,.85,.9),vec3(.98),fine.a);
        float bead=max(drops.y,moving.y);
        float light=drops.y>moving.y ? drops.x : moving.x;
        tint=mix(tint,mix(vec3(.055,.095,.12),vec3(1.),light),bead);
        gl_FragColor=vec4(tint,clamp(opacity+bead*.69,0.,.96));
      }`,
  })
  let aircraft: T.Object3D | undefined, pane: T.Mesh | undefined
  let last = 0
  return (root?: T.Object3D) => {
    if (root && aircraft !== root) {
      aircraft = root
      pane?.removeFromParent()
      pane = undefined
      let glazing: T.Mesh | undefined
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const m = o.material
        if (m instanceof T.MeshStandardMaterial && m.transparent && m.envMap && m.map && m.forceSinglePass) {
          glazing = o
        }
      })
      if (glazing) {
        pane = new T.Mesh(glazing.geometry, material)
        pane.renderOrder = 8
        glazing.add(pane)
      }
    }
    const dt = weather.time - last
    last = weather.time
    const ram = Math.min(1, weather.speed / 34)
    flow.set(weather.time, flow.y + dt * (0.49 * ram - 0.095), ram)
    wet.set(weather.film, weather.slush, weather.icing, weather.condensation)
    if (pane) pane.visible = !!root && wet.lengthSq() > 0.00001
  }
}
