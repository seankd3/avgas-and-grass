import * as T from 'three'
import { blend, smooth } from '../land'
import type { Atmosphere } from './atmosphere'

// Integrate extinction through a finite layer along the eye-to-surface ray.
// Works looking down into valley mist and looking up at peaks in stratus.
const air = `
  uniform sampler2D wxField;
  uniform vec3 wxAir, wxSun;
  uniform vec4 wxDeck; // base, thickness, cover, local cloud
  uniform vec4 wxHaze; // extinction, mist, wet ground, sunlight lost
  uniform vec2 wxDrift;
  float layer(float y, float start, float end){
    float a=min(cameraPosition.y,y), b=max(cameraPosition.y,y);
    return max(0.,min(b+.5,end)-max(a-.5,start))/(b-a+1.);
  }
  // Both the sky and an occluded peak see the same near face of the
  // stratus. Keep its texture when the pilot breaks out above the deck.
  vec3 stratus(vec3 dir){
    bool above=cameraPosition.y>wxDeck.x+wxDeck.y;
    float height=above ? wxDeck.x+wxDeck.y : wxDeck.x;
    float t=max(0.,(height-cameraPosition.y)/(dir.y<0.?min(dir.y,-.008):max(dir.y,.008)));
    vec2 p=(cameraPosition.xz-wxDrift+dir.xz*t)*.00032;
    float n=texture2D(wxField,p).b;
    float edge=texture2D(wxField,p+wxSun.xz*.018).b;
    float fine=texture2D(wxField,p*3.77+n*.038).b;
    float light=clamp(.51+(n-edge)*2.+(fine-.5)*.88,0.,1.);
    vec3 col=above ? mix(vec3(.41,.51,.68),vec3(1.22,1.06,.91),light)
                   : wxAir*(.39+.6*light);
    float contrast=smoothstep(.008,.27,abs(dir.y))*(1.-wxDeck.w);
    return mix(wxAir,col,contrast*exp(-t*(wxHaze.x+.00017)));
  }
`

// Ground and river both supply their own clear-day aerial perspective and
// bypass Three's fog chunk. Chain their existing shader customizations.
function surfaces(scene: T.Scene, uniforms: Record<string, T.IUniform>) {
  const seen = new WeakSet<T.Material>()
  function bind(o: T.Object3D) {
    if (!(o instanceof T.Mesh)) return
    const ground = !!o.geometry.getAttribute('biome')
    const m = o.material
    if (!(m instanceof T.Material) || seen.has(m)) return
    // Offshore water is a single horizontal plane with the same field
    // and sun as the river. Streamed channel patches have a flow attribute.
    const sea =
      o.geometry instanceof T.PlaneGeometry &&
      m instanceof T.ShaderMaterial &&
      m.uniforms.field?.value === uniforms.wxField.value &&
      m.uniforms.sun &&
      m.uniforms.time
    if (!ground && !sea && !o.geometry.getAttribute('flow')) return
    seen.add(m)
    const prepare = m.onBeforeCompile,
      key = m.customProgramCacheKey()
    m.customProgramCacheKey = () => key + (ground ? '-wet-land' : '-mist-water')
    m.onBeforeCompile = function (shader, renderer) {
      prepare.call(this, shader, renderer)
      Object.assign(shader.uniforms, uniforms)
      const vars = 'varying vec3 wxPoint; varying float wxBank;\n'
      shader.vertexShader =
        vars +
        shader.vertexShader.replace(
          /}\s*$/,
          `
        wxPoint=(modelMatrix*vec4(position,1.)).xyz;
        wxBank=${ground ? 'biome.x' : '0.'};
      }`,
        )
      shader.fragmentShader =
        vars +
        air +
        shader.fragmentShader.replace(
          /}\s*$/,
          `
        vec2 wxUV=(wxPoint.xz-wxDrift)*.00058;
        float fluff=texture2D(wxField,wxUV).b-.5;
        float d=distance(cameraPosition,wxPoint);
        float base=wxDeck.x+fluff*min(245.,wxDeck.x*.85);
        float bankMist=(1.-smoothstep(0.,105.,wxBank))*wxHaze.y;
        float veil=layer(wxPoint.y,-15.,26.+fluff*19.)*bankMist*.003;
        veil+=layer(wxPoint.y,-15.,75.+fluff*64.)*wxHaze.y*.00058;
        float cloudPath=layer(wxPoint.y,base,base+wxDeck.y)*d;
        float cloudDepth=cloudPath*.026*smoothstep(.49,.75,wxDeck.z+.68*fluff);
        float deck=smoothstep(.66,.91,wxDeck.z);
        float tau=veil*d+cloudDepth*(1.-deck)+pow(d*wxHaze.x,2.);
        ${ground ? 'gl_FragColor.rgb*=1.-wxHaze.z*(.21+.19*fluff);' : ''}
        vec3 fogRGB=linearToOutputTexel(vec4(wxAir,1.)).rgb;
        gl_FragColor.rgb=mix(gl_FragColor.rgb,fogRGB,1.-exp(-tau));
        if(deck>0. && cloudPath>0.){
          vec3 face=stratus(normalize(wxPoint-cameraPosition));
          gl_FragColor.rgb=mix(gl_FragColor.rgb,linearToOutputTexel(vec4(face,1.)).rgb,deck*(1.-exp(-cloudDepth)));
        }
      }`,
        )
    }
    m.needsUpdate = true
  }
  scene.traverse(bind)
  const added = ({ child }: { child: T.Object3D }) => child.traverse(bind)
  scene.addEventListener('childadded', added)
  return () => scene.removeEventListener('childadded', added)
}

export function skyDome(
  scene: T.Scene,
  field: T.Texture,
  sun: T.DirectionalLight,
  hemi: T.HemisphereLight,
  sunlight: T.Vector3,
  atmosphere: Atmosphere,
) {
  const fog = new T.FogExp2(0xa5bbcd, 0.00028)
  scene.fog = fog
  scene.background = fog.color
  const uniforms = {
    wxField: { value: field },
    wxSun: { value: sunlight },
    wxAir: { value: fog.color },
    wxDeck: {
      value: new T.Vector4(
        atmosphere.conditions.base,
        atmosphere.conditions.depth,
        atmosphere.conditions.cover,
        0,
      ),
    },
    wxHaze: { value: new T.Vector4(0, atmosphere.conditions.mist, 0, 0) },
    wxDrift: { value: new T.Vector2() },
  }
  const sky = new T.Mesh(
    new T.SphereGeometry(14000, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w;
      }`,
      fragmentShader:
        air +
        `

      varying vec3 ray;
      void main(){
        vec3 d=normalize(ray);
        float h=max(0.,d.y), mu=max(0.,dot(d,wxSun));
        vec3 horizon=mix(vec3(.68,.72,.76),vec3(1.,.66,.37),.35+.65*mu);
        vec3 sky=mix(vec3(.036,.145,.34),vec3(.29,.54,.79),exp(-2.9*h));
        sky=mix(sky,horizon,exp(-7.2*h));
        sky+=vec3(1.,.65,.32)*(.34*pow(mu,7.)+.64*pow(mu,80.));
        vec2 eye=cameraPosition.xz-wxDrift;
        vec2 uv=eye*.000045+d.xz/(h+.046)*vec2(.084,.145);
        float cirrus=texture2D(wxField,uv*vec2(.78,3.4)).b;
        sky=mix(sky,vec3(.98,.85,.73),.29*smoothstep(.5,.77,cirrus)*smoothstep(.09,.3,h));
        sky+=vec3(1.,.77,.46)*(.8*pow(mu,800.)+2.*smoothstep(.999955,.999981,mu));

        // Sample through world-space cloud slices, near to far. The upper
        // slices narrow towards the top; offset density lights the sunward rim.
        float cover=wxDeck.z, shade=wxHaze.w;
        vec3 scattered=vec3(0.);
        float trans=1.;
        float y=cameraPosition.y;
        float slope=d.y<0.?min(d.y,-.018):max(d.y,.018);
        float first=(wxDeck.x-y)/slope, last=(wxDeck.x+wxDeck.y-y)/slope;
        float nearT=max(0.,min(first,last)), farT=min(19500.,max(first,last));
        if(farT>nearT && cover<.91){
          for(int i=0;i<7;i++){
            float t=mix(nearT,farT,(float(i)+.5)/7.);
            float level=clamp((y+t*d.y-wxDeck.x)/wxDeck.y,0.,1.);
            vec2 p=(eye+d.xz*t)*.000103+level*vec2(.012,.006);
            float broad=texture2D(wxField,p).b;
            float fine=texture2D(wxField,p*3.78+level*.044).b;
            float n=broad+.41*(fine-.5);
            float rim=texture2D(wxField,p+.015*wxSun.xz).b;
            float fullness=n+cover*.85-.81-.23*level*level;
            float a=smoothstep(-.06,.19,fullness)*.76;
            float light=clamp(.49+2.8*(n-rim)+level*.52-fullness*.8,0.,1.);
            vec3 base=mix(vec3(.36,.43,.53),wxAir*.42,shade);
            vec3 lit=mix(vec3(1.27,1.01,.79),wxAir*1.25,shade);
            vec3 cloud=mix(base,lit,light);
            cloud+=vec3(1.,.73,.44)*pow(mu,13.)*(1.-a)*.84*(1.-shade);
            scattered+=trans*a*mix(cloud,mix(horizon,wxAir,shade),smoothstep(3800.,19500.,t));
            trans*=1.-a;
          }
        }
        sky=mix(sky,sky*trans+scattered,smoothstep(.035,.24,abs(d.y)));
        float veil=max(wxDeck.w,shade*exp(-abs(d.y)*5.));
        veil=max(veil,smoothstep(.0006,.018,wxHaze.x)*.89);
        sky=mix(sky,wxAir,veil);
        if(farT>0. && cover>.66)
          sky=mix(sky,stratus(d),smoothstep(.66,.91,cover));
        gl_FragColor=vec4(sky,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = 5
  scene.add(sky)
  const clear = fog.color.clone(),
    grey = new T.Color(0xafbdc6),
    dark = new T.Color(0x687987)
  const white = new T.Color(0xe3e9e9),
    warm = sun.color.clone(),
    cool = new T.Color(0xc7ddfa)
  let bound = false
  function update(camera: T.Camera) {
    if (!bound) {
      sky.material.addEventListener('dispose', surfaces(scene, uniforms))
      bound = true
    }
    const c = atmosphere.conditions
    const { above, cloud, visibility, rain, snow } = atmosphere.sample(camera.position)
    const shade = smooth(0.35, 0.99, c.cover) * (1 - above)
    fog.color
      .copy(clear)
      .lerp(grey, shade)
      .lerp(dark, rain)
      .lerp(white, Math.max(cloud, snow, c.mist ** 5 * shade))
    fog.density = 1.98 / visibility
    sun.color.copy(warm).lerp(cool, shade)
    sun.intensity = blend(4.1, 0.29, shade)
    hemi.intensity = blend(1.45, 1.68 - 0.77 * rain + 0.47 * snow, shade)
    uniforms.wxDeck.value.set(c.base, c.depth, c.cover, cloud)
    uniforms.wxHaze.value.set(Math.max(0, fog.density - 0.00028), c.mist, atmosphere.wetness, shade)
    uniforms.wxDrift.value.set(atmosphere.driftX, atmosphere.driftZ)
    return visibility
  }
  return { sky, update }
}
