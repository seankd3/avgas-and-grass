import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { localPoint, type Strip } from '../land'
import { reflectLayer } from '../render/reflection'
import type { Obstacle } from '../world'
import { panelUV } from './materials'
import type { Parked } from './parked'
import { solid } from './solid'

export const cream = 0xe6d9bb,
  iron = 0x41484a,
  timber = 0x85634a,
  red = 0xad4229,
  black = 0x222124
export const sides = [-1, 1]
type Part = { pose: T.Object3D; color: number; geo?: T.BufferGeometry; tile: number }
type Point = [number, number, number]
/** How near something must stand to a porch bulb to be lit, and the longest way to a lamp that is kept, m. */
const lampReach = 5
export const lampSpan = 32
export type Parts = Pick<Yard, 'box' | 'rod' | 'shape'>

const instancedDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })

// Author in metres, relative to the centre of each runway. Batch the coarse
// shell separately so it can stay visible after the joinery disappears.
export class Yard {
  private parts: Part[] = []
  private footprints: T.PlaneGeometry[] = []
  private lamps: { at: T.Vector3; power: number }[] = []
  /** Where someone stands to open each door. */
  readonly doors: { x: number; z: number }[] = []
  /** Airplanes tied down here. Each kind is drawn from one shared mesh. */
  readonly parked: Parked[] = []
  constructor(
    readonly s: Pick<Strip, 'x' | 'y' | 'z' | 'cos' | 'sin' | 'type' | 'width' | 'length'> & { outlying?: boolean },
    readonly obstacles: Obstacle[],
  ) {}

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, tile?: number) {
    const pose = new T.Object3D()
    pose.position.set(x, y, z)
    pose.scale.set(w, h, d)
    this.parts.push({
      pose,
      color,
      tile: tile ?? 0,
      geo: tile === undefined ? undefined : new T.BoxGeometry(),
    })
    return pose
  }

  shape(color: number, geo: T.BufferGeometry, x: number, y: number, z: number, tile = 0) {
    const pose = new T.Object3D()
    pose.position.set(x, y, z)
    this.parts.push({ pose, color, geo, tile })
    return pose
  }

  rod(color: number, a: Point, b: Point, r: number, end = r, segments = 8, tile = 0) {
    const dir = new T.Vector3(...b).sub(new T.Vector3(...a))
    const pose = this.shape(
      color,
      new T.CylinderGeometry(end, r, dir.length(), segments),
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      (a[2] + b[2]) / 2,
      tile,
    )
    pose.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize())
    return pose
  }

  // Bake a local assembly into this yard without adding a scene node or draw.
  place(x: number, y: number, z: number, yaw: number, emit: (parts: Parts) => void, tilt = 0) {
    const first = this.parts.length
    emit(this)
    if (!x && !y && !z && !yaw && !tilt) return
    const rotation = new T.Quaternion().setFromEuler(new T.Euler(0, yaw, tilt, 'YXZ'))
    const offset = new T.Vector3(x, y, z)
    for (let i = first; i < this.parts.length; i++) {
      const { pose } = this.parts[i]
      pose.position.applyQuaternion(rotation).add(offset)
      pose.quaternion.premultiply(rotation)
    }
  }

  /** A yard for one building, at a height and heading of its own in the world. */
  stand(x: number, y: number, z: number, heading: number) {
    return new Yard({ ...this.s, x, y, z, cos: Math.cos(heading), sin: Math.sin(heading) }, this.obstacles)
  }

  /** Take in a yard that stands elsewhere, so both draw as one. Its shadows and mud are laid on `ground`. */
  adopt(other: Yard, ground: (x: number, z: number) => number) {
    const { s } = this, { s: o } = other
    const dx = o.x - s.x, dz = o.z - s.z
    const move = new T.Matrix4().compose(
      new T.Vector3(dx * s.cos + dz * s.sin, o.y - s.y, dz * s.cos - dx * s.sin),
      new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(s.sin, s.cos) - Math.atan2(o.sin, o.cos)),
      new T.Vector3(1, 1, 1),
    )
    const turn = new T.Quaternion().setFromRotationMatrix(move)
    for (const part of other.parts) {
      part.pose.position.applyMatrix4(move)
      part.pose.quaternion.premultiply(turn)
      this.parts.push(part)
    }
    for (const patch of other.footprints) {
      const p = patch.attributes.position
      for (let i = 0; i < p.count; i++) {
        const at = localPoint(o, p.getX(i), p.getZ(i))
        p.setY(i, p.getY(i) + ground(at.x, at.z) - o.y)
      }
      this.footprints.push(patch.applyMatrix4(move) as T.PlaneGeometry)
    }
    this.lamps.push(...other.lamps.map(({ at, power }) => ({ at: at.clone().applyMatrix4(move), power })))
    other.parts = []
    other.footprints = []
  }

  solid(x: number, z: number, w: number, h: number, d: number, y = 0, contact = y === 0 && w * d > 1) {
    // The sun shadow only covers 72 m. Keep a soft contact patch under
    // large objects beyond that radius, including in overcast weather.
    // Floor-mounted equipment can also sit on a raised concrete slab.
    if (contact) {
      const fade = y ? Math.min(1.1, w, d) : 1.1
      const footprint = new T.PlaneGeometry(w + fade, d + fade, 4, 4)
      footprint.rotateX(-Math.PI / 2).translate(x, y ? y + 0.003 : 0.023, z)
      const shade = new T.BufferAttribute(new Float32Array(25 * 4), 4)
      for (let j = 0; j < 25; j++) {
        const edge = Math.max(Math.abs((j % 5) - 2), Math.abs(Math.floor(j / 5) - 2))
        shade.setXYZW(j, 0, 0, 0, edge === 2 ? 0 : edge === 1 ? 0.37 : 0.65)
      }
      footprint.setAttribute('color', shade)
      this.footprints.push(footprint)
    }
    const s = this.s, at = localPoint(s, x, z)
    this.obstacles.push(solid(at.x, s.y + y, at.z, w, h, d, Math.atan2(s.sin, s.cos)))
  }

  /** A lamp that lights what stands about it after dark. A porch bulb has a power of 1. */
  lamp(x: number, y: number, z: number, power = 1) {
    this.lamps.push({ at: new T.Vector3(x, y, z), power })
  }

  /** Trodden earth. Under a `roof` the rain never reaches, it is thin and holds no water. */
  mud(x: number, z: number, w: number, d: number, roof = false) {
    const patch = new T.PlaneGeometry(w, d, 12, 12)
    patch.rotateX(-Math.PI / 2).translate(x, 0.015, z)
    const uv = patch.attributes.uv
    const color = new T.BufferAttribute(new Float32Array(uv.count * 4), 4)
    for (let i = 0; i < uv.count; i++) {
      const r = Math.hypot(2 * uv.getX(i) - 1, 2 * uv.getY(i) - 1)
      color.setXYZW(i, 0.081, 0.049, 0.026, Math.min(roof ? 0.5 : 0.94, Math.max(0, (1 - r) * 2.7)))
    }
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  /** Ground trodden bare along a line, ragged at both sides. Colours are linear. */
  path(points: readonly { x: number; z: number }[], width: number, strength: number, tone: readonly [number, number, number] = [0.13, 0.095, 0.062], step = 1.4) {
    const line = new T.CurvePath<T.Vector2>()
    for (let i = 1; i < points.length; i++) line.add(new T.LineCurve(new T.Vector2(points[i - 1].x, points[i - 1].z), new T.Vector2(points[i].x, points[i].z)))
    const length = line.getLength()
    if (length < 0.5) return
    const steps = Math.max(1, Math.ceil(length / step)), across = Math.max(4, Math.ceil(width / Math.min(2, step)))
    const ribbon = new T.PlaneGeometry(1, 1, across, steps), { position, uv } = ribbon.attributes
    const color = new T.BufferAttribute(new Float32Array(position.count * 4), 4), a = new T.Vector2(), b = new T.Vector2()
    for (let j = 0; j <= steps; j++) {
      line.getPointAt(Math.max(0, (j - 0.5) / steps), a)
      line.getPointAt(Math.min(1, (j + 0.5) / steps), b)
      const dx = b.x - a.x, dz = b.y - a.y, d = Math.hypot(dx, dz) || 1, at = line.getPointAt(j / steps)
      const fade = Math.min(1, j * length / steps / 1.2 + 0.25, (steps - j) * length / steps / 1.2 + 0.25)
      for (let i = 0; i <= across; i++) {
        const k = j * (across + 1) + i, t = i / across - 0.5
        position.setXYZ(k, at.x + dz / d * t * width, 0.018, at.y - dx / d * t * width)
        uv.setXY(k, 0.5, 0.5)
        color.setXYZW(k, ...tone, strength * fade * Math.min(1, 3.2 * (0.5 - Math.abs(t))))
      }
    }
    ribbon.setAttribute('color', color)
    this.footprints.push(ribbon)
  }

  /** Ground coloured point by point over a plot and `out` metres round it. Colours are linear, with their strength last. */
  sheet(plot: readonly { x: number; z: number }[], out: number, step: number, paint: (x: number, z: number) => [number, number, number, number]) {
    const [x0, x1, z0, z1] = [Math.min(...plot.map(p => p.x)) - out, Math.max(...plot.map(p => p.x)) + out, Math.min(...plot.map(p => p.z)) - out, Math.max(...plot.map(p => p.z)) + out]
    const patch = new T.PlaneGeometry(x1 - x0, z1 - z0, Math.ceil((x1 - x0) / step), Math.ceil((z1 - z0) / step))
    patch.rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0.018, (z0 + z1) / 2)
    const { position, uv } = patch.attributes, color = new T.BufferAttribute(new Float32Array(position.count * 4), 4)
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, 0.5, 0.5)
      color.setXYZW(i, ...paint(position.getX(i), position.getZ(i)))
    }
    patch.setAttribute('color', color)
    // Drop what holds no colour at all.
    const index = patch.index!, kept: number[] = []
    for (let i = 0; i < index.count; i += 3) {
      const face = [0, 1, 2].map(k => index.getX(i + k))
      if (face.some(k => color.getW(k) > 0)) kept.push(...face)
    }
    patch.setIndex(kept)
    this.footprints.push(patch)
  }

  // Follow the axle, offsetting each wheel along the local normal. Keep the
  // curves in the same ground batch as the damp patches and building shadows.
  tracks(path: T.Curve<T.Vector2>, halfAxle: number, strength: number) {
    const length = path.getLength()
    const steps = Math.ceil(length * 1.6)
    const points = path.getSpacedPoints(steps)
    const tangent = new T.Vector2()
    for (const side of sides) {
      const ribbon = new T.PlaneGeometry(1, 1, 4, steps)
      const { position, uv } = ribbon.attributes
      const color = new T.BufferAttribute(new Float32Array(position.count * 4), 4)
      for (let j = 0; j <= steps; j++) {
        tangent.subVectors(points[Math.min(j + 1, steps)], points[Math.max(j - 1, 0)]).normalize()
        const along = j * length / steps
        const fade = Math.min(1, along / .8, (length - along) / 4)
        const wander = .024 * Math.sin(along * .93) + .012 * Math.sin(along * 2.1)
        for (let i = 0; i < 5; i++) {
          const k = 5 * j + i, offset = i - 2
          const across = side * halfAxle + wander + offset * .13
          position.setXYZ(k, points[j].x + tangent.y * across, .012, points[j].y - tangent.x * across)
          // Negative V encodes distance travelled on the wheel strips only.
          uv.setY(k, -1 - along)
          color.setXYZW(k, .023, .016, .011, strength * fade * (1 - .25 * offset ** 2))
        }
      }
      ribbon.setAttribute('color', color)
      this.footprints.push(ribbon)
    }
  }

  /** Lime swept onto the stones by hand, thin where wheels have scattered it. */
  lime(x: number, z: number, w: number, d: number, strength: number) {
    const patch = new T.PlaneGeometry(w + 0.3, d + 0.3, 8, 24)
    patch.rotateX(-Math.PI / 2).translate(x, 0.012, z)
    const { uv } = patch.attributes
    const color = new T.BufferAttribute(new Float32Array(uv.count * 4), 4)
    for (let i = 0; i < uv.count; i++) {
      const edge = Math.min((0.5 - Math.abs(uv.getX(i) - 0.5)) * w, (0.5 - Math.abs(uv.getY(i) - 0.5)) * d)
      color.setXYZW(i, 0.52, 0.505, 0.465, strength * Math.min(1, edge / 0.32))
    }
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  // Share the contact draw. Red above .5 without blue is light, and with
  // it lime. The rest is mud and shadow. The patch falls to zero before the edge of the quad.
  spill(x: number, z: number, w: number, d: number, y = 0.028) {
    // A wide one bends over the ground it falls on.
    const patch = new T.PlaneGeometry(w, d, w > 6 ? 10 : 1, d > 6 ? 10 : 1)
    patch.rotateX(-Math.PI / 2).translate(x, y, z)
    const { count } = patch.attributes.position, color = new T.BufferAttribute(new Float32Array(4 * count), 4)
    for (let i = 0; i < count; i++) color.setXYZW(i, 1, 0.48, 0.14, 0.24)
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  /** Light thrown out of a doorway along +X, wider and weaker the further it goes. */
  glow(x: number, z: number, reach: number, width: number, spread: number, strength: number) {
    const patch = new T.PlaneGeometry(1, 1, 10, 10).rotateX(-Math.PI / 2), { position, uv } = patch.attributes
    const color = new T.BufferAttribute(new Float32Array(position.count * 4), 4)
    for (let i = 0; i < position.count; i++) {
      const out = position.getX(i) + 0.5, across = 2 * position.getZ(i), soft = 0.12 + 0.75 * out
      position.setXYZ(i, x + reach * out, 0.03, z + (across * width * (1 + spread * out) * (1 + 0.5 * soft)) / 2)
      uv.setXY(i, 0.5, 0.5)
      const edge = Math.min(1, Math.max(0, (1 - Math.abs(across)) / (0.5 * soft)))
      color.setXYZW(i, 1, 0.62, 0.3, (strength * edge * (1 - out) ** 1.3) / (1 + 2.4 * out))
    }
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  shade(parent: T.Group, field: T.Texture, near: Yard, afterDark: T.IUniform<number> = { value: 0 }) {
    this.takeMarks(near)
    const marks = this.marks()
    if (marks) parent.add(markMesh(marks, groundMarks(field, afterDark)))
  }

  /** Draw another yard's ground marks with this one's. */
  takeMarks(other: Yard) {
    this.footprints.push(...other.footprints)
    other.footprints = []
  }

  /** Mud, tracks and contact shadows as one geometry. */
  marks() {
    if (!this.footprints.length) return
    const merged = mergeGeometries(this.footprints)
    for (const footprint of this.footprints) footprint.dispose()
    this.footprints = []
    // They take the light of flat ground.
    const { normal } = merged.attributes
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0)
    return merged
  }

  bake(parent: T.Group, material: T.Material, trim: T.Material, cast: boolean) {
    dress(parent, this.pieces(), material, trim, cast)
  }

  /** Everything built here as bare numbers, which a worker can hand over. */
  pieces(): Pieces {
    const boxes = this.parts.filter((p) => !p.geo), out: Pieces = {}
    if (boxes.length) {
      const matrices = new Float32Array(16 * boxes.length), colors = new Float32Array(3 * boxes.length), color = new T.Color()
      boxes.forEach(({ pose, color: tint }, i) => {
        pose.updateMatrix()
        pose.matrix.toArray(matrices, 16 * i)
        color.setHex(tint).toArray(colors, 3 * i)
      })
      out.boxes = { matrices, colors }
    }
    const parts: T.BufferGeometry[] = [], middle = new T.Vector3()
    for (const { pose, color, geo, tile } of this.parts) {
      if (!geo) continue
      pose.updateMatrix()
      geo.applyMatrix4(pose.matrix)
      panelUV(tile, geo.attributes.uv)
      const count = geo.attributes.position.count
      const colors = new T.BufferAttribute(new Uint8Array(count * 3), 3, true)
      const tint = new T.Color(color)
      for (let i = 0; i < count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b)
      geo.setAttribute('color', colors)
      geo.setAttribute('finishId', new T.BufferAttribute(new Uint8Array(count).fill(tile), 1))
      // The way to the nearest lamp, from each corner. Between corners it stays exact, so a wall
      // needs no more of them to carry a pool of light.
      const reach = new Int16Array(count * 4), p = geo.attributes.position
      if (this.lamps.length) {
        geo.computeBoundingBox()
        geo.boundingBox!.getCenter(middle)
        const strength = (l: { at: T.Vector3; power: number }) => l.power / l.at.distanceToSquared(middle)
        const { at: lamp, power } = this.lamps.reduce((best, l) => strength(l) > strength(best) ? l : best)
        if (geo.boundingBox!.distanceToPoint(lamp) < lampReach * Math.sqrt(power))
          for (let i = 0; i < count; i++)
            reach.set([lamp.x - p.getX(i), lamp.y - p.getY(i), lamp.z - p.getZ(i), power].map(n => Math.round((32767 * Math.max(-lampSpan, Math.min(lampSpan, n))) / lampSpan)), 4 * i)
      }
      geo.setAttribute('lamp', new T.BufferAttribute(reach, 4, true))
      parts.push(geo)
    }
    if (parts.length) {
      out.merged = mergeGeometries(parts)
      for (const part of parts) part.dispose()
    }
    this.parts = []
    return out
  }
}

export type Pieces = { boxes?: { matrices: Float32Array; colors: Float32Array }; merged?: T.BufferGeometry }

/** Draw what a yard holds, in one batch of boxes and one of everything else. */
export function dress(parent: T.Group, { boxes, merged }: Pieces, material: T.Material, trim: T.Material, cast: boolean) {
  const add = (mesh: T.Mesh) => {
    mesh.receiveShadow = true
    mesh.castShadow = cast
    if (cast) mesh.layers.enable(reflectLayer)
    parent.add(mesh)
  }
  if (boxes) {
    const instances = new T.InstancedMesh(new T.BoxGeometry(), trim, boxes.matrices.length / 16)
    instances.instanceMatrix = new T.InstancedBufferAttribute(boxes.matrices, 16)
    instances.instanceColor = new T.InstancedBufferAttribute(boxes.colors, 3)
    instances.geometry.addEventListener('dispose', () => instances.dispose())
    if (cast) instances.customDepthMaterial = instancedDepthMaterial
    add(instances)
  }
  if (merged) add(new T.Mesh(merged, material))
}

export function markMesh(marks: T.BufferGeometry, material: T.Material) {
  const mesh = new T.Mesh(marks, material)
  mesh.receiveShadow = true
  return mesh
}

/** The one material of all marks on the ground. */
export function groundMarks(field: T.Texture, afterDark: T.IUniform<number>) {
  const mat = new T.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wear = { value: field }
    shader.uniforms.afterDark = afterDark
    shader.vertexShader =
      'varying vec2 dirtUV, spillUV; varying float eyeRise;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n dirtUV=position.xz; spillUV=uv-.5;',
      ).replace('#include <project_vertex>', `#include <project_vertex>
        // Far ground is drawn coarser than the marks were laid on. Bring them toward the
        // eye along its own line of sight, a hand's width close by and a few metres at 2 km.
        float away=length(mvPosition.xyz);
        gl_Position=projectionMatrix*vec4(mvPosition.xyz*(1.-min(.04,.12/max(away,.01)+min(.003,away*.000001))),1.);
        eyeRise=dot(viewMatrix[1].xyz,-mvPosition.xyz)/max(away,.01);`)
    shader.fragmentShader =
      'varying vec2 dirtUV, spillUV; varying float eyeRise; uniform sampler2D wear; uniform float afterDark;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
    // What shines of itself: lamplight on the ground, and the sky in a puddle.
    vec3 shine=vec3(0.);
    if(diffuseColor.b>.4){
      // It holds on the crowns of the stones and has washed out from between them.
      vec4 broad=texture2D(wear,dirtUV*.31), close=texture2D(wear,vec2(.8*dirtUV.x-.6*dirtUV.y,.6*dirtUV.x+.8*dirtUV.y)*1.9);
      vec4 stone=texture2D(wear,dirtUV*3.7+.2*close.rg);
      float held=.36*broad.r+.24*broad.a+.24*close.b+.16*close.a+.34*(stone.b-.5);
      float laid=diffuseColor.a;
      diffuseColor.a=smoothstep(.36,.66,held+(laid-.74)*.62)*min(1.,laid*1.5)*.86;
      diffuseColor.rgb*=.72+.34*close.b+.3*(stone.a-.5);
      #ifdef WX_CLOUD_LIGHT
        diffuseColor.rgb*=1.-.35*max(wxHaze.z,.85*wxLying.y);
        diffuseColor.a*=1.-smoothstep(.01,.07,wxLying.x);
      #endif
    }else if(diffuseColor.r>.5){
      float falloff=1.-smoothstep(.04,.5,length(spillUV));
      diffuseColor.a*=afterDark*falloff*(.52+.65*texture2D(wear,dirtUV).b);
      shine=diffuseColor.rgb;
      diffuseColor.rgb=vec3(0.);
    }else if(spillUV.y < -1.){
      // Broken, offset tread blocks fade to their mean under minification.
      vec2 dirt=texture2D(wear,dirtUV*.38).rb;
      float flank=abs(spillUV.x+.09*(dirt.y-.5));
      float phase=spillUV.y*7.8+flank*1.3+.24*step(0.,spillUV.x);
      float print=cos(phase*6.283185)*(1.-smoothstep(.1,.56,fwidth(phase)));
      float cut=smoothstep(.14,.86,dirt.x+.54*dirt.y-.23);
      diffuseColor.a*=cut*(1.+.27*print)*(1.-smoothstep(.24,.49,flank));
    }else if(diffuseColor.r>0.){
      // Bent by slow swells and dealt from two turns of the field, so no patch shows its repeats.
      vec4 swell=texture2D(wear,dirtUV*.037+.31);
      vec2 bent=dirtUV+.4*(swell.rb-.5);
      vec4 dirt=texture2D(wear,bent*.23);
      vec4 fleck=texture2D(wear,vec2(.81*bent.x-.59*bent.y,.59*bent.x+.81*bent.y)*1.13);
      // Stones as small as a fingertip, and between them the grass they lie in.
      vec4 stone=mix(texture2D(wear,vec2(.36*bent.x+.93*bent.y,.36*bent.y-.93*bent.x)*2.37+.13*fleck.ra),
        texture2D(wear,vec2(.71*bent.x-.70*bent.y,.70*bent.x+.71*bent.y)*1.61+.17*fleck.ar),smoothstep(.42,.58,.6*dirt.b+.4*fleck.r));
      float held=.4*dirt.r+.25*dirt.a+.2*fleck.b+.15*fleck.a+.3*(stone.b-.5);
      float worn=diffuseColor.a;
      diffuseColor.a=smoothstep(.4,.6,held+(worn-.5)*.7)*min(1.,worn*1.3);
      diffuseColor.rgb*=(.5+.5*fleck.b+.45*dirt.a)*(.62+.76*stone.b);
      diffuseColor.rgb*=1.+.7*smoothstep(.6,.76,stone.a)-.28*smoothstep(.44,.26,stone.a);
      // Water stands in the hollows of trodden ground and holds the sky, more the lower the eye.
      vec4 low=texture2D(wear,dirtUV*.083);
      float rained=0.;
      #ifdef WX_CLOUD_LIGHT
        // Rain spreads the puddles.
        rained=max(wxHaze.z,.85*wxLying.y);
      #endif
      float puddle=smoothstep(.69-.08*rained,.72-.08*rained,.6*low.r+.25*dirt.r+.15*low.a+.05*(stone.b-.5))*smoothstep(.5,.7,worn);
      float glance=1.-clamp(eyeRise,0.,1.);
      vec3 above=vec3(.24,.3,.36);
      #ifdef WX_CLOUD_LIGHT
        vec3 mirror=normalize(wxRay);
        mirror.y=max(-mirror.y,.02);
        above=mix(skyScatter(normalize(mirror))*gain,wxAirColor(0.)*wxLight,max(wxHaze.w,.25+.4*wxDeck.z));
      #endif
      float mirrored=.021+.979*glance*glance*glance*glance*glance;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.034,.028,.021)*(1.-mirrored),puddle);
      shine=above*mirrored*puddle;
      diffuseColor.a=mix(diffuseColor.a,.94,puddle);
    }
    #ifdef WX_CLOUD_LIGHT
      // Snow buries marks as it buries the ground they lie on.
      if(diffuseColor.r>0. && diffuseColor.r<=.5) diffuseColor.a*=1.-smoothstep(.01,.07,wxLying.x);
    #endif
    `,
      ).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance+=shine;')
  }
  return mat
}
