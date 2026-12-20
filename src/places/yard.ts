import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { float, Fn, If, length, positionLocal, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4, vertexColor } from 'three/tsl'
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
type Part = { pose: ReturnType<typeof partPose>; color: number; geo?: T.BufferGeometry; tile: number }
type Point = [number, number, number]
export type Parts = Pick<Yard, 'box' | 'rod' | 'shape'>

const instancedDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })

// These temporary parts never enter the scene. Keep the two rotation
// representations in sync as in Object3D, but compose just one matrix at bake.
function partPose(x: number, y: number, z: number) {
  const rotation = new T.Euler()
  const quaternion = new T.Quaternion()
  rotation._onChange(() => quaternion.setFromEuler(rotation, false))
  quaternion._onChange(() => rotation.setFromQuaternion(quaternion, undefined, false))
  return { position: new T.Vector3(x, y, z), scale: new T.Vector3(1, 1, 1), rotation, quaternion }
}

// Author in metres, relative to the centre of each runway. Batch the coarse
// shell separately so it can stay visible after the joinery disappears.
export class Yard {
  private parts: Part[] = []
  private footprints: T.PlaneGeometry[] = []
  constructor(
    readonly s: Pick<Strip, 'x' | 'y' | 'z' | 'cos' | 'sin' | 'type' | 'width' | 'length'>,
    readonly obstacles: Obstacle[],
  ) {}

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, tile?: number) {
    const pose = partPose(x, y, z)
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
    const pose = partPose(x, y, z)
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
        this.obstacles.push({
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
    const wearTex = texture(field)
    const uAfterDark = uniform(0)
    const vDirtUV = varying(vec2(0), 'vYdDirt')
    const vSpillUV = varying(vec2(0), 'vYdSpill')

    const mat = new MeshBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      fog: true,
    })
    mat.positionNode = Fn(() => {
      vDirtUV.assign(positionLocal.xz)
      vSpillUV.assign(uv().sub(0.5))
      return positionLocal
    })()

    const evalYard = Fn(() => {
      const vc = vertexColor()
      const rgb = vc.rgb.toVar()
      const alpha = vc.a.toVar()
      If(rgb.r.greaterThan(float(0.5)), () => {
        const falloff = float(1).sub(smoothstep(float(0.04), float(0.5), length(vSpillUV)))
        alpha.mulAssign(uAfterDark.mul(falloff).mul(float(0.52).add(wearTex.sample(vDirtUV).b.mul(0.65))))
      }).ElseIf(rgb.r.greaterThan(float(0)), () => {
        const dirt = wearTex.sample(vDirtUV.mul(0.29))
        const fleck = wearTex.sample(vDirtUV.mul(1.42))
        const wet = dirt.r.mul(0.52).add(fleck.b.mul(0.22)).add(dirt.g.mul(0.26))
        alpha.mulAssign(smoothstep(float(0.33), float(0.72), wet.add(alpha.mul(0.16))))
        rgb.mulAssign(float(0.29).add(fleck.b.mul(0.88)).add(dirt.g.mul(0.42)))
        rgb.addAssign(vec3(0.053, 0.067, 0.076).mul(smoothstep(float(0.62), float(0.84), wet)))
      })
      return vec4(rgb, alpha)
    })
    const yardOut = evalYard()
    mat.colorNode = yardOut.rgb
    mat.opacityNode = yardOut.a

    const yardMesh = new T.Mesh(mergeGeometries(this.footprints), mat)
    yardMesh.onBeforeRender = () => {
      uAfterDark.value = afterDark.value
    }
    parent.add(yardMesh)
    for (const footprint of this.footprints) footprint.dispose()
    this.footprints = []
  }

  bake(parent: T.Group, material: T.Material, trim: T.Material, cast: boolean) {
    const matrix = new T.Matrix4()
    const boxes: Part[] = []
    let count = 0
    for (const part of this.parts) {
      if (part.geo) count += part.geo.attributes.position.count
      else boxes.push(part)
    }
    if (boxes.length) {
      const instances = new T.InstancedMesh(new T.BoxGeometry(), trim, boxes.length)
      const color = new T.Color()
      boxes.forEach(({ pose, color: tint }, i) => {
        instances.setMatrixAt(i, matrix.compose(pose.position, pose.quaternion, pose.scale))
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
    // mergeGeometries preserves vertex order, so pack the uniform tint
    // and finish directly into the final arrays, once per part.
    const colors = new Uint8Array(count * 3)
    const finishes = new Uint8Array(count)
    const tint = new T.Color()
    let offset = 0
    for (const { pose, color, geo, tile } of this.parts) {
      if (!geo) continue
      geo.applyMatrix4(matrix.compose(pose.position, pose.quaternion, pose.scale))
      panelUV(tile, geo.attributes.uv)
      // A part's finish replaces any colour authored on the source mesh.
      if (geo.attributes.color) geo.deleteAttribute('color')
      if (geo.attributes.finishId) geo.deleteAttribute('finishId')
      const end = offset + geo.attributes.position.count
      finishes.fill(tile, offset, end)
      tint.setHex(color)
      const r = Math.round(tint.r * 255)
      const g = Math.round(tint.g * 255)
      const b = Math.round(tint.b * 255)
      for (let i = offset * 3; i < end * 3; i += 3) {
        colors[i] = r
        colors[i + 1] = g
        colors[i + 2] = b
      }
      offset = end
      pieces.push(geo)
    }
    if (pieces.length) {
      const geometry = mergeGeometries(pieces)
      for (const piece of pieces) piece.dispose()
      geometry.setAttribute('color', new T.BufferAttribute(colors, 3, true))
      geometry.setAttribute('finishId', new T.BufferAttribute(finishes, 1))
      const merged = new T.Mesh(geometry, material)
      merged.receiveShadow = true
      merged.castShadow = cast
      if (cast) merged.layers.enable(reflectLayer)
      parent.add(merged)
    }
    this.parts = []
  }
}
