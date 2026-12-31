import * as T from 'three'
import { clamp, smooth } from '../../land'
import type { Atmosphere } from '../../weather/atmosphere'
import { species } from '../boughs'

// One wind for everything that grows. A pose depends only on where a plant
// stands, the clock and how far the air has drifted, never on the frame.
type Air = Pick<Atmosphere, 'time' | 'slush'> & Partial<Pick<Atmosphere, 'advectionX' | 'advectionZ' | 'lying'>> & {
  conditions: Pick<Atmosphere['conditions'], 'wx' | 'wz' | 'gust' | 'snow' | 'temp'>
}
// The least that ever stirs over the trees, in metres a second: a leaf
// trembles and a spruce tip nods in air nobody would call wind.
const lightAir = 3.4
const still: Air = { time: 0, slush: 0, conditions: { wx: 0, wz: 0, gust: 0, snow: 0, temp: 15 } }

/** Metres between gusts. The airplane's own gusts are cut from the same noise (Atmosphere.windAt). */
export const gustSpan = 114
// The smaller cat's-paws inside a gust match the airplane's eddies.
const eddySpan = 21
// Every beat is a whole number of cycles in this many seconds, so the clock
// can start again without a jump and stays exact after hours of play.
const wrap = 256

// How far the top of the trunk leans in a gale, as a share of the height, how
// far a bough trails, as a share of its reach, how far a leafy shoot flutters
// in metres, and how often a bough beats in a second.
const habits: Record<keyof typeof species, [number, number, number, number]> = {
  white: [.07, .06, .006, 1.25],
  black: [.09, .05, .005, 1.45],
  birch: [.15, .34, .022, .62],
  aspen: [.1, .17, .05, .85],
  poplar: [.085, .2, .026, .7],
  alder: [.12, .24, .018, 1.05],
  willow: [.16, .37, .022, .75],
  snag: [.018, .02, 0, 1.6],
}
const list = Object.keys(species) as (keyof typeof species)[]
const rows = list.flatMap(kind => Array.from({ length: species[kind].count }, () => `vec4(${habits[kind]})`))

export const lattice = /* glsl */ `
  float plantHash(ivec2 p) {
    uint n=uint(p.x)*374761393u+uint(p.y)*668265263u;
    n=(n^(n>>13u))*1274126177u;
    return float(n^(n>>16u))/4294967295.;
  }
  // The same lattice noise as land.ts, which shapes the airplane's gusts.
  float plantNoise(vec2 p) {
    vec2 cell=floor(p), f=p-cell;
    ivec2 i=ivec2(cell);
    f=f*f*(3.-2.*f);
    return mix(mix(plantHash(i),plantHash(i+ivec2(1,0)),f.x),
      mix(plantHash(i+ivec2(0,1)),plantHash(i+ivec2(1,1)),f.x),f.y);
  }
`

export const plantMotion = /* glsl */ `
  // Columns: the wind over the ground, its gusts and how freely plants move;
  // its bearing, the clock and the propeller's blast; how far the air has
  // drifted and which way the blast blows; where it blows from, and the snow
  // that lies on what grows.
  uniform mat4 plantAir, plantAirBefore;
  // Height of the view in pixels.
  uniform float plantLines;
  const vec4 plantHabits[${rows.length}]=vec4[${rows.length}](${rows});

  ${lattice}
  float plantBeat(mat4 air, float rate, float phase) {
    return sin(6.2831853*fract(floor(rate*${wrap}.+.5)/${wrap}.*air[1].z)+phase);
  }
  // Wind among the plants at a point, as it was some seconds ago. Gusts ride
  // downwind at the speed of the air above, which the ground slows by half.
  vec2 plantWind(mat4 air, vec3 at, float ago) {
    vec2 p=(at.xz+air[0].xy*ago)/${gustSpan}.-air[2].xy+vec2(0.,at.y/180.);
    // Turn the small lattice, or the two draw one checkerboard on a meadow.
    vec2 q=vec2(.8*p.x-.6*p.y,.6*p.x+.8*p.y)*${(gustSpan / eddySpan).toFixed(4)};
    float gust=2.*plantNoise(p)+plantNoise(q)-1.5, steady=.5*length(air[0].xy);
    // Even the lull in a gale is a breeze.
    vec2 flow=air[1].xy*max(.35*steady,steady+air[0].z*gust);
    if(air[1].w>0.) {
      vec3 d=at-air[3].xyz;
      float behind=dot(d.xz,air[2].zw), beside=dot(d.xz,vec2(-air[2].w,air[2].z));
      float spread=1.1+.13*max(0.,behind);
      flow+=air[2].zw*(air[1].w*smoothstep(0.,1.5,behind)*7./(7.+max(0.,behind))
        *exp(-beside*beside/(spread*spread)-d.y*d.y/9.)
        *(.85+.15*plantBeat(air,3.1,behind*.9+beside*2.)));
    }
    return flow;
  }
  // Share of the way over, from upright in calm air towards flat. The square
  // is the drag, and \`mid\` the speed squared that takes a plant half way.
  float plantLoad(float speed, float mid) {
    return speed*speed/(speed*speed+mid);
  }
  // Swing a shoot of fixed length about its foot, and curl it on towards its
  // tip. A curled rod has a shorter chord than a straight one.
  vec3 plantBend(vec3 r, vec2 way, float turn, float curl) {
    float a=turn+curl, along=dot(r.xz,way), chord=curl>.001 ? sin(curl)/curl : 1.;
    r.xz+=way*(along*cos(a)+r.y*sin(a)-along);
    r.y=r.y*cos(a)-along*sin(a);
    return r*chord;
  }
  // The trunk of a tree, the same for its mesh and for its photograph. A
  // taller one swings more slowly.
  vec2 trunkSway(mat4 air, vec2 flow, float id, vec3 root, float h, float up) {
    float speed=length(flow);
    if(speed<=0.) return vec2(0.);
    float rate=1.9*pow(h,-.65), phase=.71*root.x+.43*root.z;
    float beat=.75*plantBeat(air,rate,phase)+.25*plantBeat(air,rate*2.7,phase*1.9);
    vec2 way=flow/speed*(.66+.34*beat)+vec2(-flow.y,flow.x)/speed*(.18*plantBeat(air,rate*1.13,phase*2.3));
    return way*(h*up*up*plantHabits[int(id)].x*air[0].w*plantLoad(speed,40.));
  }
  // How much of that a distant tree still shows: nothing under half a pixel.
  float swaySeen(mat4 air, float id, float h, float dist) {
    float most=h*plantHabits[int(id)].x*air[0].w*plantLoad(.5*length(air[0].xy)+1.5*air[0].z,40.);
    return smoothstep(.5,1.,most*projectionMatrix[1][1]*plantLines/(2.*dist));
  }
  // A whole tree in metres: slow trunk, quicker boughs, fast leaves. \`limb\`
  // is its species, the phase of the bough, the reach from the trunk and how
  // free the end of the shoot is. \`near\` fades out what a photograph lacks.
  vec3 treeMotion(mat4 air, vec4 limb, vec3 root, float h, float w, vec3 p, float near) {
    vec2 flow=plantWind(air,root,0.);
    float speed=length(flow);
    if(speed<=0.) return vec3(0.);
    vec3 move=vec3(trunkSway(air,flow,limb.x,root,h,p.y),0.).xzy;
    if(near<=0. || limb.z+limb.w<=0.) return move;
    vec4 habit=plantHabits[int(limb.x)];
    vec2 way=flow/speed, side=vec2(-way.y,way.x);
    float rate=habit.w*min(2.,sqrt(10./h))*(.85+.3*fract(limb.y*1.7));
    float beat=plantBeat(air,rate,limb.y+.71*root.x), swing=plantBeat(air,rate*1.31,limb.y*3.);
    float pull=near*air[0].w*habit.y*limb.z*w*plantLoad(speed,40.);
    move.xz+=pull*(way*(.7+.45*beat)+side*(.4*swing));
    move.y+=pull*(.35*swing-.22);
    float shake=near*air[0].w*habit.z*limb.w*speed/(speed+1.5);
    float phase=limb.y+dot(p,vec3(23.,31.,17.));
    move+=shake*vec3(side.x,.6,side.y)*plantBeat(air,4.3,phase);
    move.xz+=shake*.6*way*plantBeat(air,3.1,phase*1.7);
    return move;
  }
  // Undergrowth bends from the ground. \`up\` runs from its foot to its tip.
  vec3 brushMotion(mat4 air, vec3 root, vec3 offset, float up, float own) {
    vec2 flow=plantWind(air,root,.3*own);
    float speed=length(flow);
    if(speed<=0.) return vec3(0.);
    float curl=.62*plantLoad(speed,70.)*(.84+.16*plantBeat(air,.9+.8*own,own*40.))
      +.012*min(speed,3.)*plantBeat(air,1.6+own,offset.z*5.);
    return plantBend(offset,flow/speed,0.,max(0.,curl*air[0].w*clamp(up,0.,1.2)))-offset;
  }
`

export class PlantWind {
  readonly uniforms = {
    plantAir: { value: new T.Matrix4() },
    plantAirBefore: { value: new T.Matrix4() },
    plantLines: { value: 1080 },
  }
  /** Reduced motion: 1 moves every plant in full, 0 holds them all upright. */
  motion = 1
  private last = NaN
  private readonly drift = new T.Vector2()
  private readonly aft = new T.Vector3()
  private readonly hub = new T.Vector3()
  private readonly view = new T.Vector4()
  private wash = 0

  constructor(private readonly air: Air = still) {}

  /**
   * The propeller's blast behind a standing or taxiing airplane. A Cub's 700 lb
   * of static thrust at 2500 rpm leaves its disc as a 37 m/s stream, and the
   * stream slows in step with the propeller.
   */
  blast({ position, quaternion }: Pick<T.Object3D, 'position' | 'quaternion'>, rpm: number) {
    this.hub.copy(position)
    this.aft.set(0, 0, 1).applyQuaternion(quaternion).setY(0).normalize()
    this.wash = 37 * Math.max(0, rpm) / 2500
  }

  /** Once a frame, before anything that grows is drawn. */
  update() {
    const { conditions: { wx: windX, wz: windZ, gust: gusting, snow, temp }, time, slush } = this.air
    // Light air comes in slow puffs that back and veer. It gives way to the
    // weather's own wind, so the airplane never flies through it.
    const lull = clamp(1 - Math.hypot(windX, windZ) / (1.5 * lightAir))
    const puff = lull * lightAir * (1 + .3 * Math.sin(time * .19) + .25 * Math.sin(time * .083 + 1)), way = .9 + .6 * Math.sin(time * .021)
    const wx = windX + puff * Math.cos(way), wz = windZ + puff * Math.sin(way), gust = Math.max(gusting, .8 * lull)
    const passed = time - this.last
    this.last = time
    // The very gusts the airplane flies through, where the weather keeps count of them.
    const { advectionX, advectionZ } = this.air
    if (advectionX !== undefined && advectionZ !== undefined) this.drift.set(advectionX / gustSpan, advectionZ / gustSpan)
    else if (passed > 0) this.drift.set(this.drift.x + windX * passed / gustSpan, this.drift.y + windZ * passed / gustSpan)
    const speed = Math.max(1, Math.hypot(wx, wz))
    // Snow weighs a plant down and frozen sap stiffens it.
    const give = this.motion * (1 - .55 * clamp(Math.max(slush, .7 * snow))) * (.65 + .35 * smooth(-12, -1, temp))
    const load = Math.max(snow, .85 * smooth(0, .12, this.air.lying?.x ?? 0))
    const { plantAir: now, plantAirBefore: before } = this.uniforms
    before.value.copy(now.value)
    now.value.set(
      wx, wx / speed, this.drift.x, this.hub.x,
      wz, wz / speed, this.drift.y, this.hub.y,
      gust, time % wrap, this.aft.x, this.hub.z,
      give, this.wash, this.aft.z, load,
    )
    if (Number.isNaN(passed)) before.value.copy(now.value)
  }

  /** Give this to a material as onBeforeRender: how fine a movement its view can show. */
  readonly measure = (renderer: T.WebGLRenderer) => {
    renderer.getCurrentViewport(this.view)
    this.uniforms.plantLines.value = Math.max(1, this.view.w)
  }
}
