import * as T from 'three'
import { weatherBlend } from './glass'
import { rainMapLib } from './rainMap'
import { impacts, impactSide, impactWeather } from './impacts'

export const splashCount = 2 * impactSide ** 2

export const splashLib = /* glsl */ `
  ${rainMapLib}
  ${impacts}
  float wxCrownLife(float age){ return min(1.,age*3.5); }
  float wxFrameOf(float life){ return min(4.,floor(5.*life)); }
  float wxFrameBlend(float life){ return fract(5.*life); }
`

export function splashes(scene: T.Scene, uniforms: Record<string, T.IUniform>, light: T.Color) {
  // An upright crown facing the camera, and a ring lying on the surface.
  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(
    [-1, 0, 0, 1, 0, 0, 1, 2, 0, -1, 2, 0, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1], 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
  geometry.setAttribute('number', new T.InstancedBufferAttribute(Float32Array.from({ length: splashCount }, (_, i) => i), 1))
  const drops = new T.Vector2()
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: { ...uniforms, wxDrops: { value: drops }, light: { value: light } },
    vertexShader: /* glsl */ `
      attribute float number;
      varying vec2 xy;
      varying float life, opacity, ring;
      ${splashLib}
      void main(){
        gl_Position=vec4(2.,2.,2.,1.);
        xy=position.xy;
        ring=position.z;
        const int side=${impactSide};
        int index=int(number), layer=index%2, slot=index/2;
        float pitch=wxPitch(layer);
        ivec2 cell=ivec2(floor(cameraPosition.xz/pitch))+ivec2(slot%side,slot/side)-side/2;
        vec4 hit=wxImpact(cell,layer,wxDrops);
        life=ring>.5 ? hit.z : wxCrownLife(hit.z);
        if(hit.w<=0. || life>=1.) return;
        vec3 top=wxTop(hit.xy);
        // Terrain pools bend their own reflections. Only the river needs a ring quad.
        if(top.z<.5 || (ring>.5 && top.y<.75)) return;
        vec3 world=vec3(hit.x,top.x+(top.y>.75 ? .055 : .012),hit.y);
        if(wxRoofed(world)>.5) return;
        float hard=step(.25,top.y);
        float far=length(world-cameraPosition), reach=pitch*float(side/2-1);
        opacity=hit.w*mix(.32,1.,hard)*smoothstep(.18,.45,far)*(1.-smoothstep(.7*reach,reach,far));
        if(opacity<=.004) return;
        if(ring>.5){
          world.xz+=position.xy*(wxRadius(life)/.82);
        }else{
          vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
          float size=mix(.009,.056,life)*mix(.55,1.,hard);
          world+=(right*position.x+vec3(0.,position.y,0.))*size;
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 xy;
      varying float life, opacity, ring;
      uniform vec3 light;
      ${splashLib.slice(splashLib.indexOf('  float wxFrameOf'))}
      // Five stages of a crown: a bead, a rising wall, the open crown, thrown beads, the last drops.
      float crown(vec2 p,float stage){
        float open=.25+.17*stage, high=.35+.42*stage-.075*stage*stage;
        float wall=1.-smoothstep(.0,.16,abs(abs(p.x)-open*(.55+.45*p.y/max(high,.1))));
        wall*=(1.-smoothstep(high*.7,high,p.y))*(1.-.22*stage);
        float beads=0.;
        for(int i=0;i<3;i++){
          float side=float(i)-1.;
          vec2 bead=vec2(side*open*1.15,high+.12*stage-.2*side*side);
          beads+=1.-smoothstep(.03,.13,length(p-bead));
        }
        return max(wall,beads);
      }
      void main(){
        float a;
        if(ring>.5){
          float r=length(xy);
          a=(1.-smoothstep(.0,.16,abs(r-.82)))+.5*(1.-smoothstep(.0,.12,abs(r-.45)));
          a*=.5*(1.-life)*(1.-life);
        }else{
          float stage=wxFrameOf(life);
          a=mix(crown(xy,stage),crown(xy,min(4.,stage+1.)),wxFrameBlend(life));
          a*=.55*smoothstep(0.,.5,1.-life);
        }
        if(a*opacity<.004) discard;
        gl_FragColor=vec4(sqrt(clamp(light,vec3(0.),vec3(1.)))*vec3(.88,.94,1.),a*opacity);
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'rain splashes'
  mesh.frustumCulled = false
  mesh.renderOrder = 5.5
  mesh.visible = false
  scene.add(mesh)
  /** `rain` is what lands as liquid here, 0 to 1. Snow never splashes. */
  return (camera: T.Camera, seconds: number, rain: number) => {
    impactWeather(drops, seconds, rain)
    mesh.visible = drops.y > 0
    geometry.instanceCount = mesh.visible ? splashCount : 0
  }
}
