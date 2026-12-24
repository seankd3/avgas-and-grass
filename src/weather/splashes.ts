import * as T from 'three'
import { weatherBlend } from './glass'
import { rainMapLib } from './rainMap'

/** Splashes at the heaviest rain, and the square around the camera they are kept in, m. */
export const splashCount = 900
const span = 22, ahead = 6

// Every splash is worked out from the clock and its own number. It picks a new spot each time its
// cycle turns over, on its own timing rather than some drop's, and asks the rain map how high
// the surface there stands. A third of them run slowly and draw the rings that spread on water.
export const splashLib = /* glsl */ `
  ${rainMapLib}
  float wxHash(int n){
    uint h=uint(n);
    h=(h^(h>>15u))*0x2c1b3c6du;
    h=(h^(h>>12u))*0x297a2d39u;
    return float(h^(h>>15u))/4294967296.;
  }
  float wxPhase(float seconds,float rate,int index){ return seconds*rate+6.28*wxHash(index); }
  float wxSpot(int index,int cycle,int axis){ return wxHash(index+196613*cycle+axis*77777); }
  // Keep a coordinate within half a span of the middle, carrying it round from one edge to the other.
  float wxWrap(float at,float middle,float width){ return middle+width*fract((at-middle)/width+.5)-.5*width; }
  float wxPerch(float top){ return top+.06; }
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
  const middle = new T.Vector2(), forward = new T.Vector3()
  const material = new T.ShaderMaterial({
    ...weatherBlend,
    side: T.DoubleSide,
    uniforms: { ...uniforms, seconds: { value: 0 }, middle: { value: middle }, light: { value: light } },
    vertexShader: /* glsl */ `
      attribute float number;
      uniform float seconds;
      uniform vec2 middle;
      varying vec2 xy;
      varying float life, opacity, ring;
      ${splashLib}
      void main(){
        gl_Position=vec4(2.,2.,2.,1.);
        xy=position.xy;
        ring=position.z;
        int index=int(number);
        float slow=index%3==0 ? 1. : 0.;
        if(slow!=ring) return;
        float q=wxPhase(seconds,mix(6.,1.9,slow),index);
        int cycle=int(floor(q));
        life=fract(q);
        vec2 at=vec2(wxWrap(wxSpot(index,cycle,0)*${span}.,middle.x,${span}.),
          wxWrap(wxSpot(index,cycle,1)*${span}.,middle.y,${span}.));
        vec3 top=wxTop(at);
        if(top.z<.5) return;
        vec3 world=vec3(at.x,wxPerch(top.x),at.y);
        if(wxRoofed(world)>.5) return;
        float hard=step(.25,top.y), water=step(.75,top.y);
        // Rings need standing water. Soil swallows a drop with hardly a crown.
        opacity=mix(mix(.35,1.,hard),water,ring);
        float far=length(world-cameraPosition);
        opacity*=smoothstep(.4,.9,far)*(1.-smoothstep(8.,${span / 2}.,far));
        if(opacity<=.004) return;
        float size=.3+.7*wxHash(index+12345);
        size*=ring>.5 ? mix(.02,.16,sqrt(life)) : .065*mix(.1,1.4,life);
        vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
        world+=ring>.5 ? vec3(position.x,-.045,position.y)*size : (right*position.x+vec3(0.,position.y,0.))*size;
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
          a*=.42*smoothstep(0.,.5,1.-life);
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
    geometry.instanceCount = Math.ceil(splashCount * Math.min(1, rain))
    mesh.visible = rain > 0.01
    if (!mesh.visible) return
    // The clock wraps so its fraction stays sharp through a long session.
    material.uniforms.seconds.value = seconds % 1000
    camera.getWorldDirection(forward)
    const flat = Math.hypot(forward.x, forward.z)
    const reach = flat > 1e-3 ? ahead / flat : 0
    middle.set(camera.position.x + forward.x * reach, camera.position.z + forward.z * reach)
  }
}
