import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { localPoint, type Strip } from '../land'
import { reflectLayer } from '../render/reflection'
import type { Obstacle } from '../world'
import { panelUV } from './materials'

export const cream = 0xe6d9bb,
  iron = 0x41484a,
  timber = 0x85634a,
  red = 0xad4229,
  black = 0x222124
export const sides = [-1, 1]
type Part = { pose: T.Object3D; color: number; geo?: T.BufferGeometry; tile: number }
type Point = [number, number, number]
export type Parts = Pick<Yard, 'box' | 'rod' | 'shape'>

const instancedDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })

// Author in metres, relative to the centre of each runway. Batch the coarse
// shell separately so it can stay visible after the joinery disappears.
export class Yard {
  private parts: Part[] = []
  private footprints: T.PlaneGeometry[] = []
  private readonly firstSolid: number
  constructor(
    readonly s: Pick<Strip, 'x' | 'y' | 'z' | 'cos' | 'sin' | 'type' | 'width' | 'length'>,
    readonly obstacles: Obstacle[],
  ) {
    // Wilderness sites manage their own removable solids separately.
    this.firstSolid = s.type === 'wilderness' ? Infinity : obstacles.length
  }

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
  place(x: number, y: number, z: number, yaw: number, emit: (parts: Parts) => void) {
    const first = this.parts.length
    emit(this)
    if (!x && !y && !z && !yaw) return
    const rotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw)
    const offset = new T.Vector3(x, y, z)
    for (let i = first; i < this.parts.length; i++) {
      const { pose } = this.parts[i]
      pose.position.applyQuaternion(rotation).add(offset)
      pose.quaternion.premultiply(rotation)
    }
  }

  // Adjoining walls, chimney penetrations and the world-aligned slices
  // of a rotated structure can cover the same volume. Peel off exposed
  // slabs, discarding only the common interior. The siblings are disjoint
  // by construction, so compare only with previously authored obstacles.
  private insert(box: Obstacle, start = this.firstSolid, end = this.obstacles.length) {
    const x0 = box.x - box.w / 2, x1 = box.x + box.w / 2
    const z0 = box.z - box.d / 2, z1 = box.z + box.d / 2
    for (let i = start; i < end; i++) {
      const other = this.obstacles[i]
      const left = Math.max(x0, other.x - other.w / 2), right = Math.min(x1, other.x + other.w / 2)
      const back = Math.max(z0, other.z - other.d / 2), front = Math.min(z1, other.z + other.d / 2)
      const bottom = Math.max(box.y, other.y), top = Math.min(box.y + box.h, other.y + other.h)
      if (Math.min(right - left, front - back, top - bottom) < 1e-8) continue
      const add = (a: number, b: number, y: number, h: number, c: number, d: number) => {
        if (Math.min(b - a, h, d - c) > 1e-8)
          this.insert({ x: (a + b) / 2, y, z: (c + d) / 2, w: b - a, h, d: d - c }, i + 1, end)
      }
      add(x0, x1, box.y, bottom - box.y, z0, z1)
      add(x0, x1, top, box.y + box.h - top, z0, z1)
      add(x0, left, bottom, top - bottom, z0, z1)
      add(right, x1, bottom, top - bottom, z0, z1)
      add(left, right, bottom, top - bottom, z0, back)
      add(left, right, bottom, top - bottom, front, z1)
      return
    }
    this.obstacles.push(box)
  }

  // Rapier consumes world-axis boxes. Slice long rotated objects along
  // their length so the collision envelope follows the wall on foot.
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
    const s = this.s,
      a = Math.abs(s.cos),
      b = Math.abs(s.sin)
    const nx = Math.max(1, Math.ceil((w * b) / 0.65)),
      nz = Math.max(1, Math.ceil((d * b) / 0.65))
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const pos = localPoint(s, x + w * ((i + 0.5) / nx - 0.5), z + d * ((j + 0.5) / nz - 0.5))
        this.insert({
          ...pos,
          y: s.y + y,
          w: (w / nx) * a + (d / nz) * b,
          d: (d / nz) * a + (w / nx) * b,
          h,
        })
      }
  }

  mud(x: number, z: number, w: number, d: number) {
    const patch = new T.PlaneGeometry(w, d, 12, 12)
    patch.rotateX(-Math.PI / 2).translate(x, 0.015, z)
    const uv = patch.attributes.uv
    const color = new T.BufferAttribute(new Float32Array(uv.count * 4), 4)
    for (let i = 0; i < uv.count; i++) {
      const r = Math.hypot(2 * uv.getX(i) - 1, 2 * uv.getY(i) - 1)
      color.setXYZW(i, 0.081, 0.049, 0.026, Math.min(0.94, Math.max(0, (1 - r) * 2.7)))
    }
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  // Share the contact draw. Red above .5 distinguishes light from dark mud
  // and shadow. The patch falls to zero before the edge of the quad.
  spill(x: number, z: number, w: number, d: number, y = 0.028) {
    const patch = new T.PlaneGeometry(w, d)
    patch.rotateX(-Math.PI / 2).translate(x, y, z)
    const color = new T.BufferAttribute(new Float32Array(16), 4)
    for (let i = 0; i < 4; i++) color.setXYZW(i, 1, 0.48, 0.14, 0.24)
    patch.setAttribute('color', color)
    this.footprints.push(patch)
  }

  shade(parent: T.Group, field: T.Texture, near: Yard, afterDark: T.IUniform<number> = { value: 0 }) {
    this.footprints.push(...near.footprints)
    near.footprints = []
    if (!this.footprints.length) return
    const mat = new T.MeshBasicMaterial({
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
        'varying vec2 dirtUV, spillUV;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n dirtUV=position.xz; spillUV=uv-.5;',
        )
      shader.fragmentShader =
        'varying vec2 dirtUV, spillUV; uniform sampler2D wear; uniform float afterDark;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
      #include <color_fragment>
      if(diffuseColor.r>.5){
        float falloff=1.-smoothstep(.04,.5,length(spillUV));
        diffuseColor.a*=afterDark*falloff*(.52+.65*texture2D(wear,dirtUV).b);
        // The weather pass multiplies unlit vertex colours by ambient sky.
        // Keep the artificial light independent of that daylight correction.
        #ifdef WX_CLOUD_LIGHT
          diffuseColor.rgb/=max(wxLight,vec3(.008));
        #endif
      }else if(diffuseColor.r>0.){
        vec4 dirt=texture2D(wear,dirtUV*.29);
        vec4 fleck=texture2D(wear,dirtUV*1.42);
        float wet=dirt.r*.52+fleck.b*.22+dirt.g*.26;
        diffuseColor.a*=smoothstep(.33,.72,wet+diffuseColor.a*.16);
        diffuseColor.rgb*=.29+.88*fleck.b+.42*dirt.g;
        diffuseColor.rgb+=vec3(.053,.067,.076)*smoothstep(.62,.84,wet);
      }
      `,
        )
    }
    parent.add(new T.Mesh(mergeGeometries(this.footprints), mat))
    for (const footprint of this.footprints) footprint.dispose()
    this.footprints = []
  }

  bake(parent: T.Group, material: T.Material, trim: T.Material, cast: boolean) {
    const boxes = this.parts.filter((p) => !p.geo)
    if (boxes.length) {
      const instances = new T.InstancedMesh(new T.BoxGeometry(), trim, boxes.length)
      const color = new T.Color()
      boxes.forEach(({ pose, color: tint }, i) => {
        pose.updateMatrix()
        instances.setMatrixAt(i, pose.matrix)
        instances.setColorAt(i, color.setHex(tint))
      })
      instances.geometry.addEventListener('dispose', () => instances.dispose())
      instances.receiveShadow = true
      instances.castShadow = cast
      if (cast) {
        instances.customDepthMaterial = instancedDepthMaterial
        instances.layers.enable(reflectLayer)
      }
      parent.add(instances)
    }
    const pieces: T.BufferGeometry[] = []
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
      pieces.push(geo)
    }
    if (pieces.length) {
      const merged = new T.Mesh(mergeGeometries(pieces), material)
      for (const piece of pieces) piece.dispose()
      merged.receiveShadow = true
      merged.castShadow = cast
      if (cast) merged.layers.enable(reflectLayer)
      parent.add(merged)
    }
    this.parts = []
  }
}
