import * as T from 'three'
import type { Atmosphere } from './atmosphere'
import { dropClock } from './wetSurface'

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
    impact = new T.Vector2(),
    velocity = new T.Vector3(),
    flow = new T.Vector4(),
    streak = new T.Vector2()
  let air: ReturnType<Atmosphere['sample']> | undefined
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: {
      incident: { value: incident },
      wet: { value: wet },
      impact: { value: impact },
      velocity: { value: velocity },
      flow: { value: flow },
      streak: { value: streak },
      grain: { value: field },
      mud: { value: 0 },
    },
    vertexShader: `
      varying vec2 pane;
      varying vec3 local, face, world, up;
      void main(){
        pane=uv; local=position; face=normal;
        up=vec3(0.,1.,0.)*mat3(modelMatrix);
        vec4 at=modelMatrix*vec4(position,1.);
        world=at.xyz;
        gl_Position=projectionMatrix*viewMatrix*at;
      }`,
    fragmentShader: `
      uniform vec3 incident;
      uniform vec4 wet; // film, slush, airframe ice, condensation
      uniform vec2 impact; // rain and snow striking the pane now
      uniform vec3 velocity; // signed travel per second across, up and aft
      uniform vec4 flow; // clock, forward glass travel, ram air, side travel
      uniform float mud; // thrown up by the wheels
      uniform vec2 streak; // local rainfall, integrated crossflow travel
      uniform sampler2D grain;
      varying vec2 pane;
      varying vec3 local, face, world, up;
      vec3 hash(vec2 id){
        vec3 a=fract(id.xyx*vec3(.1031,.1030,.0973));
        a+=dot(a,a.yzx+33.33);
        return fract((a.xxy+a.yzz)*a.zyx);
      }
      // A drop is a strong little lens. It shows the view upside down: sky along the bottom, land
      // above it, a dark lip where it curls over, and the brightest of the sky as a soft spot.
      float dropLight(vec2 lens, float dNorm, vec2 sky, float own){
        float h=dot(lens,sky);
        float view=mix(.98,.3,smoothstep(-.34,.3,h+.24*(own-.5)));
        float lip=smoothstep(.6,1.,dNorm)*(.3+.7*smoothstep(-.5,.4,h));
        vec2 spec=lens-(.3+.25*own)*sky+(.5*own-.25)*vec2(sky.y,-sky.x);
        float glint=1.-smoothstep(.0,.05+.09*own,dot(spec,spec));
        return view*(1.-.62*lip)+.55*own*glint;
      }
      // How far the outline of a drop bulges in the direction of p. Water never sits in a true circle.
      float outline(vec2 p, float invLength, vec3 own){
        vec2 n=p*invLength;
        vec2 two=vec2(n.x*n.x-n.y*n.y,2.*n.x*n.y);
        return 1.+.26*dot(own.xy-.5,two)+.17*(own.z-.5)*(n.x*two.x-n.y*two.y);
      }
      // Small pinned drops with no wake. Reject outside the cell's
      // maximum radius before computing phase, fade, sqrt, or drop optics.
      vec2 staticBeads(vec2 st, float aa, vec2 sky, float strength, float size){
        vec2 cell=floor(st);
        vec3 seed=hash(cell);
        // When one dries up or is carried off, the next lands somewhere else in another shape.
        float clock=flow.x*(.06+.2*seed.y)+seed.z, phase=fract(clock);
        vec3 born=hash(cell+17.*(1.+mod(floor(clock),53.)));
        float mask=smoothstep(born.x*.91,born.x*.91+.09,strength);
        if(mask<=0.) return vec2(0.);
        float capacity=born.y*born.y;
        vec2 centre=fract(born.xz*vec2(7.17,11.19))-.5;
        vec2 p=(fract(st)-.5)-centre*(.66-.38*capacity);
        float d2=dot(p,p);
        float mass=capacity*smoothstep(.0,.36,phase);
        float radius=(.044+.135*mass)*size;
        float rAa=1.32*radius+aa;
        if(d2>rAa*rAa) return vec2(0.);
        float fade=smoothstep(.0,.06,phase)*(1.-smoothstep(.82,1.,phase));
        float d=sqrt(d2);
        radius*=outline(p,1./max(d,1e-4),born.zxy);
        float invR=1./radius;
        float coverage=1.-smoothstep(radius-aa,radius+aa,d);
        return vec2(dropLight(p*invR,d*invR,sky,born.y),coverage*fade*mask);
      }
      // Running drops pull out a narrow neck along their trajectory, with the
      // heavy end leading the flow. Reject pixels outside the transverse bound
      // before computing phase, tail, sqrt, or drop optics.
      vec3 movingBeads(vec2 st, float aa, vec2 axis, float runBase, vec2 sky, float strength, float size){
        vec3 seed=hash(floor(st));
        float mask=smoothstep(seed.x*.91,seed.x*.91+.09,strength);
        if(mask<=0.) return vec3(0.);
        float capacity=seed.y*seed.y;
        vec2 cell=fract(st)-.5;
        vec2 centre=fract(seed.xz*vec2(7.17,11.19))-.5;
        vec2 p=cell-centre*(.66-.38*capacity);
        float across=dot(p,vec2(axis.y,-axis.x));
        float maxR=(.044+.119*capacity)*size+aa;
        if(abs(across)>maxR) return vec3(0.);
        float along=dot(p,axis);
        if(along>maxR*1.45) return vec3(0.);
        float phase=fract(flow.x*(.13+.29*seed.y)+seed.z);
        float mass=capacity*smoothstep(.0,.36,phase);
        float radius=(.044+.119*mass)*size;
        float run=runBase*mass;
        float tail=0.;
        if(run>.001 && along<0. && along>-.48){
          float taper=1.-smoothstep(0.,.48,-along);
          float width=(.011+.023*taper)*size;
          if(abs(across)<width+aa){
            tail=(1.-smoothstep(0.,width+aa,abs(across)))*taper*run;
            tail*=1.-smoothstep(.38,.5,max(abs(cell.x),abs(cell.y)));
          }
        }
        p-=axis*along*run*(.29-.15*clamp(along/radius,-1.,1.));
        float d2=dot(p,p);
        float rAa=1.32*radius+aa;
        if(d2>rAa*rAa){
          if(tail<=0.) return vec3(0.);
          float fade=smoothstep(.0,.06,phase)*(1.-smoothstep(.82,1.,phase));
          return vec3(0.,0.,tail*fade*mask);
        }
        float fade=smoothstep(.0,.06,phase)*(1.-smoothstep(.82,1.,phase));
        float d=sqrt(d2);
        radius*=outline(p,1./max(d,1e-4),seed.zxy);
        float invR=1./radius;
        float coverage=1.-smoothstep(radius-aa,radius+aa,d);
        return vec3(dropLight(p*invR,d*invR,sky,seed.y),coverage*fade*mask,tail*fade*mask);
      }
      void main(){
        bool side=abs(face.x)>.8;
        bool roof=abs(face.y)>.85;
        vec2 st=roof ? local.xz : side ? local.zy : local.xy;
        if(side && local.x<0.) st.x+=2.73;
        float ram=flow.z;
        vec4 coarse=texture2D(grain,st*.87);
        vec4 fine=texture2D(grain,st*4.7);
        float water=max(wet.x,.62*impact.x)+.32*wet.y;
        vec2 sill=min(pane,1.-pane);
        float border=min(sill.x,sill.y);
        float edge=border+.21*(coarse.b-.5)+.085*(fine.b-.5);
        vec3 tint=mix(vec3(.86,.88,.89),vec3(.97),fine.a);
        float crust=0., liquid=0.;
        if(wet.z>.001){
          // Frost fans out from the seals. Neighbouring patches lean in
          // different directions. Only the corner band samples both axes.
          vec2 warp=coarse.rg*.055;
          float lean=12.*(coarse.b-.5);
          vec2 uvH=vec2(pane.x*19.+lean*sill.y,sill.y*3.)+warp;
          vec2 uvV=vec2(pane.y*19.-lean*sill.x,sill.x*3.)+warp;
          vec2 dHx=dFdx(uvH), dHy=dFdy(uvH), dVx=dFdx(uvV), dVy=dFdy(uvV);
          float meet=smoothstep(-.11,.11,sill.y-sill.x+.14*(coarse.b-.5));
          float feathers=meet<=0. ? textureGrad(grain,uvH,dHx,dHy).b
            : meet>=1. ? textureGrad(grain,uvV,dVx,dVy).b
            : clamp(.5+(mix(textureGrad(grain,uvH,dHx,dHy).b,textureGrad(grain,uvV,dVx,dVy).b,meet)-.5)*inversesqrt(meet*meet+(1.-meet)*(1.-meet)),0.,1.);
          float reach=(.03+.4*wet.z)*(.3+1.55*smoothstep(.28,.72,coarse.r));
          float front=edge/max(reach,.001)+.9*(feathers-.5);
          float frost=(1.-smoothstep(.55,1.15,front))*(.41+.58*smoothstep(.31,.7,feathers));
          float rime=(1.-smoothstep(.006,.022+.03*wet.z,border+.012*(fine.b-.5)))*(.62+.38*smoothstep(.3,.62,fine.a));
          crust=sqrt(wet.z)*max(rime,frost);
          tint=mix(vec3(.8,.84,.87),vec3(.97,.98,1.),clamp(.35*feathers+.65*rime+.3*fine.a,0.,1.));
        }
        if(impact.y>.001){
          // Flakes break apart on contact. The frame catches fragments
          // while the centre stays swept. Persistent ice still needs wet.z.
          float shelter=1.-smoothstep(.018,.15,edge);
          float flakes=smoothstep(.58,.79,fine.b+.24*(fine.a-.5)+.16*(coarse.b-.5));
          float powder=shelter*(.16+.55*smoothstep(.39,.68,fine.b)+.18*coarse.a);
          crust=max(crust,impact.y*(powder+.43*flakes));
        }
        float fog=wet.w>.001 ? wet.w*(1.-smoothstep(.01,.48,edge+.12*(coarse.b-.5))) : 0.;
        // Dry frost and condensation cover the full forward view but
        // need none of the bead tracing or moving liquid textures.
        if(water>.001){
          // Gravity drains parked panes. In flight the streamlines diverge
          // towards the posts and pass aft along both sides and the roof.
          vec2 path=st;
          vec2 motion=roof ? velocity.xz : velocity.xy;
          vec2 sky=roof ? up.xz : side ? up.zy : up.xy;
          float warp=.013*(coarse.b-.5)+.003*(fine.b-.5);
          if(side){
            motion=vec2(velocity.z,-.048);
            path=vec2(st.x-flow.w,st.y+.048*flow.x+warp);
          }else{
            float spread=roof ? 0. : .78*ram;
            path.x=(spread>0. ? st.x*exp(-spread*(st.y-.55)) : st.x)+streak.y+warp;
            path.y-=roof ? flow.w : flow.y;
            motion.x+=spread*st.x*motion.y;
          }
          float exposure=side ? .53 : roof ? .73 : 1.;
          float damp=smoothstep(.3,.7,coarse.b);
          float strength=min(1.,water*exposure*(.68+.7*damp)*(.89+.26*streak.x));
          float size=.83+.33*damp;
          // Pinned spray and the larger droplets coalescing into streams.
          float dropScale=side ? 43. : 55.;
          float moveScale=side ? 21. : 26.;
          float aaDrops=clamp(.48*dropScale*length(fwidth(st)),.012,.11);
          float aaMove=clamp(.48*length(fwidth(path*moveScale)),.012,.11);
          // The wind strips all but the smallest and hurries the rest along.
          vec2 drops=staticBeads(st*dropScale,aaDrops,sky,strength*(1.-.5*ram),size*(1.-.42*ram));
          float speed=length(motion);
          vec2 axis=motion/max(speed,.001);
          float runBase=smoothstep(.012,.42,speed);
          vec3 moving=movingBeads(path*moveScale,aaMove,axis,runBase,sky,strength*(.81+.19*ram),size*(1.+.12*ram));
          // A dark lip and a thin bright edge on the opposite bank.
          vec2 across=vec2(3.8,.29), runX=dFdx(path), runY=dFdy(path);
          if(side){ runX=runX.yx; runY=runY.yx; }
          runX*=across; runY*=across;
          float gather=.7*coarse.b+.3*coarse.a;
          float bead=max(drops.y,moving.y);
          float rivulet=0.;
          float streams=0., bank=0.;
          float width=(.008+.054*gather)*strength;
          bool needStreams=gather>.46 || ram>.1 || wet.y>.001 || (bead<.2 && (bead>0. || moving.z>0.));
          if(needStreams){
            vec2 run=(side ? path.yx : path)*across;
            streams=textureGrad(grain,run,runX,runY).b;
            if(gather>.46){
              rivulet=(1.-smoothstep(width*.32,width+.012,abs(streams-.61)))*smoothstep(.46,.68,gather);
              rivulet*=strength*(.2+.8*ram);
            }
            if(ram>.1){
              // Thin threads that part and join on their way back, each breaking up along its length.
              const vec2 split=vec2(1.3,1.5), knots=vec2(.9,5.);
              vec2 fork=run*split+vec2(.37,.11)+.05*(streams-.5);
              float thread=(textureGrad(grain,fork,runX*split,runY*split).b-.56)/(.03+.05*strength);
              float beaded=smoothstep(.3,.62,textureGrad(grain,run*knots+.61,runX*knots,runY*knots).b);
              // Round like a rod of glass: one bank takes the sky and the other the ground.
              float rod=max(0.,1.-thread*thread);
              rod*=ram*strength*beaded;
              bank=1.5*rod*clamp(thread*1.8,-1.,1.);
              rivulet=max(rivulet,rod);
            }
          }
          if(wet.y>.001){
            // Slush packs at the frame and sags milky towards the bottom of each pane.
            float low=1.-smoothstep(.05,.62,pane.y+.18*(coarse.b-.5));
            float packed=wet.y*(1.-smoothstep(.01,.23,edge))*(1.-.35*ram);
            float slush=wet.y*smoothstep(.54,.76,streams+.38*(fine.b-.5)+.22*low);
            float milk=wet.y*low*(.35+.3*fine.a)*(1.-.4*ram);
            crust+=packed+slush+milk;
          }
          float wake=.36*moving.z+.27*rivulet;
          if(bead>0. || wake>0.){
            float meniscus=mix(.06,.42,ram)+mix(.74,.5,ram)*smoothstep(-.002,.006+.5*width,streams-.61)+.45*bank;
            float light=mix(meniscus,drops.y>moving.y ? drops.x : moving.x,smoothstep(0.,.2,bead));
            float skyOpen=smoothstep(-.1,.18,normalize(world-cameraPosition).y);
            vec3 reflection=mix(vec3(.8,.87,.84),vec3(.95,.98,1.),min(light,1.))*light*mix(.82,1.,skyOpen);
            liquid=bead*(.61+.19*min(light,1.))+wake*mix(.59,1.,skyOpen);
            tint=mix(tint,reflection,liquid/max(.001,liquid+crust+.29*fog));
          }
        }
        float opacity=.29*fog+.89*clamp(crust,0.,1.)+liquid;
        if(mud>.004){
          // The wheels stand under the side windows, so those take most of it, low down. The propeller
          // throws only flecks at the windshield.
          float reachUp=roof ? .1 : side ? mix(1.,.5,smoothstep(0.,.9,pane.y)) : mix(.55,.28,pane.y);
          float load=mud*reachUp;
          vec4 spot=texture2D(grain,st*2.3+.37), fleck=texture2D(grain,st*7.9+.11);
          float splat=smoothstep(.77-.3*load,.81-.3*load,.72*spot.b+.28*fleck.b);
          splat=max(splat,smoothstep(.83-.32*load,.87-.32*load,fleck.b+.2*(spot.a-.5)));
          splat*=smoothstep(0.,.05,load);
          // Thick in the middle of a spot, a thin brown stain round it.
          float stain=.3*load*smoothstep(.45,.75,spot.b);
          float brown=max(.94*splat,stain);
          tint=mix(tint,mix(vec3(.34,.25,.17),vec3(.2,.135,.085),splat),brown/max(.001,max(brown,opacity)));
          opacity=max(opacity,brown);
        }
        // This layer blends after the world tone curve, in display space.
        if(opacity<=.0001) discard;
        // Water and ice gather light from all round, so they are greyer than the blue of the sky.
        vec3 day=sqrt(clamp(incident,vec3(.0),vec3(1.)));
        tint*=mix(day,vec3(dot(day,vec3(.3,.55,.15))),.65);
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
  let last = weather.time
  function update(root?: T.Object3D) {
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
    const dt = Math.max(0, weather.time - last)
    last = weather.time
    dropClock.value = last % 3600
    wet.set(weather.film, weather.slush, weather.icing, weather.condensation)
    // Fresh impacts follow the same local shower as airborne precipitation,
    // even before the first simulation step has laid down a film.
    const shower = weather.conditions.rain + weather.conditions.snow > 0.002
    if (root && shower) {
      air = weather.sample(root.position, air)
      impact.set(air.rain, air.snow)
    } else impact.set(0, 0)
    const visible = !!root && (wet.lengthSq() > 0.00001 || weather.mudGlass > 0.004 || impact.x + impact.y > 0.002)
    material.uniforms.mud.value = weather.mudGlass
    mask(visible || (!!root && shower))
    if (panes.length && panes[0].visible !== visible) {
      for (const pane of panes) pane.visible = visible
    }
    if (!visible || wet.x + wet.y + impact.x <= 0.001) return
    const ram = T.MathUtils.clamp(weather.speed / 34, 0, 1)
    const rain = T.MathUtils.clamp(weather.localRain, 0, 1)
    const cross = ram * T.MathUtils.clamp(Math.sin(weather.slip) * 1.6, -0.65, 0.65)
    velocity.set(-0.49 * cross, 0.49 * ram - 0.095, ram * 0.58).multiplyScalar(0.74 + 0.52 * rain)
    flow.set(weather.time, flow.y + dt * velocity.y, ram, flow.w + dt * velocity.z)
    streak.set(rain, streak.y - dt * velocity.x)
  }
  async function precompile(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera) {
    if (!renderer.compileAsync) return
    const prevTarget = renderer.getRenderTarget?.() ?? null
    const geom = new T.PlaneGeometry(1, 1)
    const mesh = new T.Mesh(geom, material)
    try {
      renderer.setRenderTarget(null)
      await renderer.compileAsync(mesh, camera)
    } finally {
      renderer.setRenderTarget(prevTarget)
      geom.dispose()
    }
  }
  function dispose() {
    mask(false)
    opaque.clear()
    aircraft = undefined
    for (const pane of panes) {
      pane.geometry.dispose()
      pane.removeFromParent()
    }
    panes.length = 0
    material.dispose()
  }
  return Object.assign(update, { precompile, dispose })
}
