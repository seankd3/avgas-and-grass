import { comfort, softGlow } from '../ui/comfort'
import * as T from 'three'
import { clamp, random } from '../land'
import type { Atmosphere, Conditions } from './atmosphere'
import { cloudRank, showerShare } from './cloudField'

/** Speed of sound, m/s. */
export const soundSpeed = 343
const near = 1500, far = 20000
/** Seconds between chances of a strike, and between strikes at the height of a storm over everything. */
const tick = 2, typical = 11
/** The leader feels its way down before the return stroke lights the sky. A second stroke may follow. */
const leader = 0.116, again = 0.31, fade = 0.075, over = 2.4

export type Strike = {
  x: number; z: number
  /** Height of the cloud base it leaves, m. */
  base: number
  /** 0.4 to 1. */
  power: number
  /** Strength of the second stroke down the same channel, or 0. */
  second: number
  /** Seconds since the leader started. */
  age: number
  distance: number
  /** Which of the prepared channels it takes, 0 to 1, and how it is turned. */
  shape: number
}

const stroke = (t: number) => (t < 0 ? 0 : Math.exp(-t / fade))
/** Light of a strike over its life. Two strokes at most, so the sky can never strobe. */
export const flashAt = ({ age, second }: Pick<Strike, 'age' | 'second'>) =>
  age < 0 || age > over ? 0 : age < leader ? 0.05 * (age / leader) :
    Math.min(1, stroke(age - leader) + second * stroke(age - leader - again) + 0.12 * Math.exp(-(age - leader) / 0.5))

/** How ready the air is to strike: heavy rain out of strongly rising cloud. */
export function charge(c: Pick<Conditions, 'convection' | 'rain' | 'snow'>) {
  return clamp((c.convection * (c.rain + 0.15 * c.snow) - 0.15) / 0.85)
}

/** Strikes from the storm cells round the viewer. Nothing here depends on the frame rate. */
export class Lightning {
  /** The one strike lighting the sky, and those whose thunder is still on its way. */
  current: Strike | undefined
  private readonly travelling: Strike[] = []
  /** Told at once when a strike discharges: the crackle on an AM radio comes with the light. */
  onStrike: ((strike: Readonly<Strike>) => void) | undefined
  /** Told when the sound of it arrives. */
  onThunder: ((strike: Readonly<Strike>) => void) | undefined
  readonly viewer = new T.Vector3()
  private wait = 0
  private readonly rng = random(6113)
  private readonly air = {} as Conditions

  get flash() { return this.current ? this.current.power * (comfort.reducedFlashing ? softGlow(this.current.age) : flashAt(this.current)) : 0 }

  advance(dt: number, weather: Pick<Atmosphere, 'conditions' | 'regional' | 'driftX' | 'driftZ'>) {
    if (this.current && (this.current.age += dt) > over) this.current = undefined
    for (let i = this.travelling.length - 1; i >= 0; i--) {
      const s = this.travelling[i]
      if (s !== this.current) s.age += dt
      const d = Math.hypot(s.x - this.viewer.x, s.z - this.viewer.z)
      if ((s.age - leader) * soundSpeed < d) continue
      this.travelling.splice(i, 1)
      s.distance = d
      this.onThunder?.(s)
    }
    for (this.wait += dt; this.wait >= tick; this.wait -= tick) this.chance(weather)
  }

  private chance(weather: Pick<Atmosphere, 'conditions' | 'regional' | 'driftX' | 'driftZ'>) {
    const { rng, viewer } = this, regional = weather.regional()
    // Draw a few places and let the most charged of them go.
    let total = 0, best = 0, x = 0, z = 0, base = 0
    for (let i = 0; i < 8; i++) {
      const turn = rng() * 2 * Math.PI, out = Math.sqrt(near ** 2 + rng() * (far ** 2 - near ** 2)), luck = rng()
      const px = viewer.x + out * Math.cos(turn), pz = viewer.z + out * Math.sin(turn)
      const c = regional ? regional(px, pz, 0, this.air) : weather.conditions
      const ready = charge(c) * showerShare(cloudRank(px - weather.driftX, pz - weather.driftZ))
      total += ready / 8
      if (ready * luck <= best) continue
      best = ready * luck
      x = px; z = pz; base = c.base
    }
    const roll = rng(), power = 0.4 + 0.6 * rng(), second = rng() < 0.45 ? 0.55 : 0, shape = rng()
    if (!best || this.current || roll > 1 - Math.exp((-tick * total) / typical)) return
    this.current = { x, z, base, power, second, age: 0, shape, distance: Math.hypot(x - viewer.x, z - viewer.z) }
    this.travelling.push(this.current)
    this.onStrike?.(this.current)
  }
}

/** Out from a corner between two legs run on the screen, so that neither is pinched. A fold gets no long spike. */
export const cornerLib = /* glsl */ `
  vec2 corner(vec2 a, vec2 b){
    vec2 n=vec2(-a.y-b.y,a.x+b.x);
    float l=length(n);
    return l<1e-4 ? vec2(-a.y,a.x) : n/l*min(3.,2./l);
  }
`

const channels = 5, trunk = 16, limbs = 5, twigs = 6
/** How far below the top the channel comes out of the cloud, m. */
const shrouded = 260
/**
 * Forked channels from the cloud base at y = 1 to the ground at y = 0, as ribbons the shader widens.
 * A channel is as crooked close up as it is from afar, and the trunk glares: a wide ribbon follows it.
 */
export function boltGeometry() {
  const rng = random(9031), position: number[] = [], before: number[] = [], after: number[] = [], edge: number[] = [], index: number[] = []
  const starts: number[] = []
  const wander = () => rng() * 2 - 1
  /** Break every leg twice, each time by about the same share of its length. */
  function jagged(path: T.Vector3[], times = 2): T.Vector3[] {
    if (!times) return path
    const finer = [path[0]]
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], bend = 0.24 * a.distanceTo(b)
      finer.push(new T.Vector3((a.x + b.x) / 2 + bend * wander(), (a.y + b.y) / 2 + 0.3 * bend * wander(), (a.z + b.z) / 2 + bend * wander()), b)
    }
    return jagged(finer, times - 1)
  }
  /** Neighbouring pieces share their corners, so the ribbon neither gaps nor doubles up at a bend. */
  function ribbon(path: T.Vector3[], bright: (share: number) => number, halo = 0) {
    path.forEach((p, i) => {
      const leg = (j: number) => path[j + 1].clone().sub(path[j]).toArray()
      const a = leg(Math.max(0, i - 1)), b = leg(Math.min(path.length - 2, i)), n = position.length / 3
      for (const side of [-1, 1]) {
        position.push(p.x, p.y, p.z)
        before.push(...a)
        after.push(...b)
        edge.push(side, bright(i / (path.length - 1)), halo)
      }
      if (i) index.push(n - 2, n - 1, n + 1, n - 2, n + 1, n)
    })
  }
  for (let c = 0; c < channels; c++) {
    starts.push(index.length)
    const main = [new T.Vector3(0, 1, 0)]
    for (let i = 1; i <= trunk; i++)
      main.push(new T.Vector3(main[i - 1].x + 0.035 * wander(), 1 - i / trunk, main[i - 1].z + 0.035 * wander()))
    ribbon(main, () => 1, 1)
    ribbon(jagged(main), () => 1)
    for (let l = 0; l < limbs; l++) {
      const from = 2 + Math.floor(rng() * (trunk - 5)), limb = [main[from]]
      const lean = new T.Vector3(wander(), 0, wander()).normalize().multiplyScalar(0.03 + 0.03 * rng())
      for (let i = 0; i < twigs && limb[i].y > 0.08; i++) {
        const { x, y, z } = limb[i]
        limb.push(new T.Vector3(x + lean.x + 0.02 * wander(), y - 0.02 - 0.035 * rng(), z + lean.z + 0.02 * wander()))
      }
      if (limb.length > 1) ribbon(jagged(limb), share => 0.5 * (1 - share))
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('before', new T.Float32BufferAttribute(before, 3))
  geometry.setAttribute('after', new T.Float32BufferAttribute(after, 3))
  geometry.setAttribute('edge', new T.Float32BufferAttribute(edge, 3))
  geometry.setIndex(index)
  return { geometry, starts: [...starts, index.length] }
}

// The light a strike throws on the cloud around it, laid over the finished sky. Changing the
// light the clouds are marched with would throw their history away on every stroke.
// It reads wxField, which the air (fog.ts) declares.
export const skyFlash = /* glsl */ `
  uniform vec4 wxStrike; // where the channel leaves the cloud, and how bright it is now
  vec3 wxFlashOn(vec3 d,float cloud){
    if(wxStrike.w<=0.) return vec3(0.);
    vec3 to=wxStrike.xyz-cameraPosition;
    float away=length(to), facing=max(0.,dot(d,to/away));
    // The base of the cloud is lit in a pool round the channel, and every fold in it shows.
    float t=abs(to.y)/max(.02,to.y>0. ? d.y : -d.y);
    vec2 at=cameraPosition.xz+d.xz*t, out_=at-wxStrike.xz;
    float lod=max(0.,log2(t*t/max(100.,abs(to.y))*1e-4));
    float folds=.62*textureLod(wxField,at/5200.,lod).b+.38*textureLod(wxField,at/1700.,lod+1.6).b;
    float pool=smoothstep(.25,.75,folds)*1.3/(1.+dot(out_,out_)/9e5);
    return vec3(.72,.80,1.)*(wxStrike.w*cloud*(pool+pow(facing,3.)*.24+.1)/(1.+away*away/3.6e7));
  }
`

export function lightningSky(scene: T.Scene, lightning: Lightning, ground: (x: number, z: number) => number,
  clearness: (x: number, z: number) => number) {
  const { geometry, starts } = boltGeometry()
  const strike = new T.Vector4(0, 0, 0, 0), foot = new T.Vector4()
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    uniforms: { foot: { value: foot }, turn: { value: new T.Vector2() }, glow: { value: 0 }, hidden: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 before, after; // the legs that meet here
      attribute vec3 edge; // side, brightness, and 1 for the glare round it
      uniform vec4 foot;
      uniform vec2 turn;
      uniform float hidden;
      varying vec3 side;
      vec3 set(vec3 p){ return vec3(p.x*turn.x-p.z*turn.y,p.y,p.x*turn.y+p.z*turn.x)*foot.w; }
      ${cornerLib}
      // Which way a leg runs across the picture, as seen from here.
      vec2 way(vec3 leg, vec3 eye){
        vec3 run=mat3(viewMatrix)*set(leg);
        return normalize(eye.xy*run.z-run.xy*eye.z+vec2(1e-5,0.));
      }
      void main(){
        // It comes out of the cloud with no cut end.
        side=vec3(edge.x,edge.y*(1.-smoothstep(1.-hidden,1.,position.y)),edge.z);
        vec4 eye=viewMatrix*vec4(foot.xyz+set(position),1.);
        vec2 across=corner(way(before,eye.xyz),way(after,eye.xyz));
        // The channel is a hand wide. What the eye sees is its glare, a pixel or two at any range.
        eye.xy+=across*edge.x*mix(max(1.2,-eye.z*.0013)*mix(.55,1.,edge.y),max(14.,-eye.z*.02),edge.z);
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 side;
      uniform float glow;
      void main(){
        float a=1.-abs(side.x);
        gl_FragColor=vec4(vec3(.80,.86,1.)*(glow*side.y*mix(a*a*3.4+a*.4,a*a*a*.16,side.z)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const bolt = new T.Mesh(geometry, material)
  bolt.name = 'lightning'
  bolt.frustumCulled = false
  bolt.renderOrder = 5.4
  bolt.visible = false
  scene.add(bolt)
  let shown: Strike | undefined, seen = 0
  return {
    uniforms: { wxStrike: { value: strike } },
    /** Place the strike for this frame and light the world with it. */
    update(camera: T.Camera, hemi: T.HemisphereLight) {
      lightning.viewer.copy(camera.position)
      const s = lightning.current, light = lightning.flash
      bolt.visible = light > 0.002
      strike.w = light
      if (!s || !bolt.visible) return
      if (s !== shown) {
        shown = s
        const y = ground(s.x, s.z), c = Math.min(channels - 1, Math.floor(s.shape * channels))
        geometry.setDrawRange(starts[c], starts[c + 1] - starts[c])
        foot.set(s.x, y, s.z, s.base + 120 - y)
        material.uniforms.hidden.value = Math.min(0.6, shrouded / foot.w)
        const turn = s.shape * channels * 2 * Math.PI
        material.uniforms.turn.value.set(Math.cos(turn), Math.sin(turn))
        strike.set(s.x, s.base + 150, s.z, light)
        seen = clearness(s.x, s.z)
      }
      material.uniforms.glow.value = light * seen
      // A strike lights the ground through the whole cloud, so it falls like skylight.
      const fill = (1.6 * light) / (1 + (s.distance / 3500) ** 2)
      hemi.color.multiplyScalar(hemi.intensity)
      hemi.groundColor.multiplyScalar(hemi.intensity)
      hemi.color.r += 0.74 * fill
      hemi.color.g += 0.82 * fill
      hemi.color.b += fill
      hemi.intensity = 1
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
