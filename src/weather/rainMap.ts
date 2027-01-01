import * as T from 'three'
import { stripKinds } from '../sim/stripWater'
import { roofed } from './shelter'

// The highest solid thing over every spot near the camera, looked at straight from above. Falling
// drops stop there and splashes sit there: roofs, wings, crates, the ground and the river.
//
// A view from above cannot tell a room from the solid under a roof, so it never decides who is
// sheltered. The roofed boxes in shelter.ts do that, for the body, the ears, the drops and the
// splashes alike. The map only adds what the boxes leave out, which is where a drop lands.
const size = 256
/** Width covered, m. Drops are drawn to 18 m, so the camera can move `slack` before a redraw. */
export const rainSpan = 48
const slack = 4
/** Seconds between redraws while something moves, and when nothing seems to. */
const quick = 0.2, slow = 3
/** Metres above and below the camera that a surface can be. */
const headroom = 26
/** What was struck: soil, something hard, or water. */
const soil = 0, hard = 0.5, water = 1

type Tide = Record<'stageM' | 'freeze', T.IUniform>
function material(kind: number, frame: T.Vector4, tide?: Tide) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    blending: T.NoBlending,
    defines: tide ? { WATER: '' } : kind === soil ? { GROUND: '' } : {},
    uniforms: { frame: { value: frame }, kind: { value: kind }, ...tide },
    vertexShader: /* glsl */ `
      #include <common>
      #include <batching_pars_vertex>
      uniform vec4 frame;
      varying float height;
      #ifdef GROUND
        attribute vec4 airfield;
        varying vec4 strip;
      #endif
      #ifdef WATER
        attribute float response;
        uniform float stageM;
      #endif
      void main(){
        #include <batching_vertex>
        vec4 p=vec4(position,1.);
        #ifdef USE_BATCHING
          p=batchingMatrix*p;
        #endif
        #ifdef USE_INSTANCING
          p=instanceMatrix*p;
        #endif
        p=modelMatrix*p;
        #ifdef WATER
          // The river's own shader raises it to the season's stage.
          p.y+=max(0.,response)*stageM;
        #endif
        #ifdef GROUND
          strip=airfield;
        #endif
        height=p.y-frame.y;
        // u runs with x and v with z. Depth keeps the highest surface.
        gl_Position=vec4((p.xz-frame.xz)*2.*frame.w,-height/${headroom}.,1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform float kind;
      varying float height;
      #ifdef WATER
        uniform bool freeze;
        void main(){ gl_FragColor=vec4(height,freeze ? .5 : kind,0.,1.); }
      #elif defined(GROUND)
        varying vec4 strip;
        float wxBed(float material,float edge){
          if(edge>0.) return 0.;
          return material==${stripKinds.gravel}. || material==${stripKinds.rock}. || material==${stripKinds.ice}. ? .5 : 0.;
        }
        void main(){
          float surface=floor(strip.w*.001);
          vec2 edge=abs(strip.xy)-vec2(strip.z,strip.w-surface*1000.);
          gl_FragColor=vec4(height,wxBed(surface,max(edge.x,edge.y)),0.,1.);
        }
      #else
        void main(){ gl_FragColor=vec4(height,kind,0.,1.); }
      #endif`,
  })
}

const isolated = new T.Layers(), hold = () => {}
type Standing = T.Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean; geometry: T.BufferGeometry; material: T.Material | T.Material[] }

/** Which of the three an object is, or undefined for sky, smoke, glass, leaves, people and rain. */
export function struck(o: T.Object3D) {
  const mesh = o as Standing
  if (!mesh.isMesh || mesh.isSkinnedMesh || Array.isArray(mesh.material)) return
  if (mesh.geometry.attributes.biome) return soil
  if (mesh.geometry.attributes.flow) return water
  if (!mesh.castShadow || mesh.customDepthMaterial) return
  const m = mesh.material
  if (m.transparent || m.alphaToCoverage || !m.colorWrite || (m as T.ShaderMaterial).isShaderMaterial) return
  return hard
}

export class RainMap {
  readonly target = new T.WebGLRenderTarget(size, size, {
    type: T.HalfFloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  })
  /** Centre x, reference height, centre z, 1 / width. Width 0 until something has been drawn. */
  readonly frame = new T.Vector4(0, 0, 0, 0)
  readonly uniforms = { wxRainMap: { value: this.target.texture }, wxRainFrame: { value: this.frame } }
  /** Redraws so far and the draw calls the last one made. */
  captures = 0
  calls = 0
  private readonly drawing = new T.Vector4()
  private readonly solid: Record<number, T.ShaderMaterial> = { [soil]: material(soil, this.drawing), [hard]: material(hard, this.drawing) }
  private readonly waters = new Map<T.Material, T.ShaderMaterial>()
  private readonly stage = new T.Scene()
  private readonly camera = new T.OrthographicCamera(-rainSpan / 2, rainSpan / 2, rainSpan / 2, -rainSpan / 2, 0, 2 * headroom)
  private readonly stand = new WeakMap<T.Object3D, T.Object3D>()
  private readonly craft = new T.Matrix4()
  private readonly clear = new T.Color()
  private aircraft: T.Object3D | undefined
  private last = -Infinity
  private seen = 0

  constructor(private readonly scene: T.Scene) {
    this.stage.matrixWorldAutoUpdate = false
    this.camera.rotation.x = -Math.PI / 2
  }

  /** Redraw if it is raining and the map no longer fits. `clearance` is the camera's height above the ground. */
  update(renderer: T.WebGLRenderer, at: T.Vector3, seconds: number, raining: boolean, clearance: number) {
    // Matrices are first set by the frame that is about to be drawn.
    if (!this.seen++ || !raining || clearance > headroom) return false
    this.aircraft ??= this.scene.children.find(o => o.userData.aircraft)
    const age = seconds - this.last
    const left = !this.frame.w || Math.max(Math.abs(at.x - this.frame.x), Math.abs(at.z - this.frame.z)) > slack ||
      Math.abs(at.y - this.frame.y) > slack
    if (!left && !(age >= quick && this.moved()) && age >= 0 && age < slow) return false
    this.capture(renderer, at)
    this.last = seconds
    return true
  }

  private moved() {
    if (!this.aircraft) return false
    const a = this.aircraft.matrixWorld.elements, b = this.craft.elements
    // The far end of a wing sweeps five metres out.
    let shift = 0
    for (let i = 0; i < 12; i++) shift = Math.max(shift, 5 * Math.abs(a[i] - b[i]))
    return shift > 0.3 || Math.hypot(a[12] - b[12], a[13] - b[13], a[14] - b[14]) > 0.15
  }

  capture(renderer: T.WebGLRenderer, at: T.Vector3) {
    const { stage, camera, drawing } = this
    const cast: T.Object3D[] = []
    const gather = (o: T.Object3D) => {
      if (!o.visible || o.userData.pilot) return
      const kind = struck(o)
      if (kind !== undefined) cast.push(this.double(o, kind))
      for (const child of o.children) gather(child)
    }
    gather(this.scene)
    drawing.set(at.x, at.y, at.z, 1 / rainSpan)
    camera.position.set(at.x, at.y + headroom, at.z)
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    const target = renderer.getRenderTarget(), autoClear = renderer.autoClear, alpha = renderer.getClearAlpha()
    const shadows = renderer.shadowMap?.autoUpdate, before = renderer.info?.render.calls ?? 0
    renderer.getClearColor(this.clear)
    try {
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false
      renderer.autoClear = false
      renderer.setRenderTarget(this.target)
      // Zero alpha marks a texel nothing covers, which is not the same as ground at zero.
      renderer.setClearColor(0, 0)
      renderer.clear()
      stage.children = cast
      renderer.render(stage, camera)
      this.frame.copy(drawing)
      if (this.aircraft) this.craft.copy(this.aircraft.matrixWorld)
      this.captures++
      this.calls = (renderer.info?.render.calls ?? 0) - before
    } finally {
      stage.children = []
      renderer.setRenderTarget(target)
      renderer.setClearColor(this.clear, alpha)
      renderer.autoClear = autoClear
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = shadows
    }
  }

  // Stands in for an object in the capture. It inherits geometry, instances and place from the
  // original, so nothing about the original or its parent changes.
  private double(o: T.Object3D, kind: number) {
    let double = this.stand.get(o)
    if (!double) {
      double = Object.create(o, {
        parent: { value: this.stage, writable: true },
        children: { value: [], writable: true },
        layers: { value: isolated, writable: true },
        material: { value: kind === water ? this.surface(o as T.Mesh<T.BufferGeometry, T.ShaderMaterial>) : this.solid[kind], writable: true },
      }) as T.Object3D
      if (!(o as T.BatchedMesh).isBatchedMesh)
        Object.defineProperties(double, { onBeforeRender: { value: hold }, onAfterRender: { value: hold } })
      this.stand.set(o, double)
    }
    return double
  }

  private surface({ material: source }: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
    let m = this.waters.get(source)
    if (!m) {
      const { stageM = { value: 0 }, freeze = { value: false } } = source.uniforms ?? {}
      this.waters.set(source, (m = material(water, this.drawing, { stageM, freeze })))
    }
    return m
  }

  dispose() {
    this.target.dispose()
    for (const m of [...Object.values(this.solid), ...this.waters.values()]) m.dispose()
  }

  /** Warm soil, solid, instanced/batched, and water capture shaders during startup precompile. */
  async precompile(renderer: T.WebGLRenderer) {
    if (!renderer.compileAsync) return
    const cast: T.Object3D[] = []
    const gather = (o: T.Object3D) => {
      if (o.userData.pilot) return
      const kind = struck(o)
      if (kind !== undefined) cast.push(this.double(o, kind))
      for (const child of o.children) gather(child)
    }
    gather(this.scene)
    if (!cast.length) return
    const prevTarget = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(this.target)
      this.stage.children = cast
      await renderer.compileAsync(this.stage, this.camera)
    } finally {
      this.stage.children = []
      renderer.setRenderTarget(prevTarget)
    }
  }
}

export const rainMapLib = /* glsl */ `
  ${roofed}
  uniform sampler2D wxRainMap;
  uniform vec4 wxRainFrame;
  float wxRainU(float x){ return (x-wxRainFrame.x)*wxRainFrame.w+.5; }
  float wxRainV(float z){ return (z-wxRainFrame.z)*wxRainFrame.w+.5; }
  // Height of the top surface, what it is, and 1 where the map covers this spot.
  vec3 wxTop(vec2 at){
    vec2 uv=vec2(wxRainU(at.x),wxRainV(at.y));
    if(wxRainFrame.w==0. || uv.x<0. || uv.y<0. || uv.x>1. || uv.y>1.) return vec3(0.);
    vec4 top=textureLod(wxRainMap,uv,0.);
    return vec3(top.r+wxRainFrame.y,top.g,top.a);
  }
  // A drop is gone once it is strictly below the surface it met.
  float wxLanded(float y,float top){ return y<top+.05 ? 1. : 0.; }
  // Rooms are dry by their own word. Everywhere else the map says where the drop landed.
  float wxBlocked(vec3 world){
    if(wxRoofed(world)>.5) return 1.;
    vec3 top=wxTop(world.xz);
    return top.z>.5 ? wxLanded(world.y,top.x) : 0.;
  }
`
