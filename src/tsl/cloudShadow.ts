import * as T from 'three'
import { StorageTexture, type WebGPURenderer } from 'three/webgpu'
import {
  abs,
  exp,
  float,
  Fn,
  instanceIndex,
  mix,
  sin,
  smoothstep,
  textureStore,
  uvec2,
  vec2,
  vec4,
} from 'three/tsl'
import { CLOUD_SHADOW_SPAN, type WeatherTSL } from './atmosphere'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any

const SHADOW_SIZE = 256

/**
 * Shared TSL Alaskan valley cloud organization & coverage field used identically
 * by the WebGPU cloud-shadow compute shader and volumetric cloud raymarcher.
 * Keeps a sinking-air clear lane down the valley while stacking cumulus over flanking ranges.
 */
export function createCloudFieldTSL(wx: WeatherTSL) {
  const fieldTex = wx.textures.field
  const { deck, drift } = wx.uniforms

  const wxRegion = Fn(([w, cell]: [Vec2Node, FloatNode]) => {
    const axis = float(170)
      .add(sin(w.y.add(2000).div(6100)).mul(520))
      .add(sin(w.y.div(2300)).mul(240))
    const along = float(1).sub(smoothstep(float(9000), float(17000), abs(w.y.add(3000))))
    const lane = float(1)
      .sub(smoothstep(float(500), float(1500), abs(w.x.sub(axis)).add(cell.sub(0.5).mul(1300))))
      .mul(along)
    const east = w.x.sub(5600).sub(sin(w.y.div(7300).add(0.8)).mul(1300))
    const west = w.x.add(4300).sub(sin(w.y.div(5100).add(1.3)).mul(900))
    const ranges = exp(east.mul(east).negate().div(1.2e7)).add(exp(west.mul(west).negate().div(9e6)).mul(0.8))
    return float(0.03).add(ranges.mul(0.12)).sub(lane.mul(0.3))
  })

  const wxOrganization = Fn(() => {
    return float(1).sub(smoothstep(float(0.42), float(0.78), deck.z))
  })

  const wxCoverage = Fn(([advected, lod, organized]: [Vec2Node, FloatNode, FloatNode]) => {
    const cell = fieldTex.sample(advected.mul(float(0.47 / 4740))).level(lod).b
    return cell.add(organized.mul(wxRegion(advected.add(drift), cell)))
  })

  const wxCloudBase = Fn(([coverage, cover]: [FloatNode, FloatNode]) => {
    return float(0.5).add(coverage.sub(0.5).mul(1.53)).add(cover.mul(0.71)).sub(0.782)
  })

  return { wxRegion, wxOrganization, wxCoverage, wxCloudBase, drift }
}

/**
 * WebGPU Compute Shader 256x256 Cloud Shadow Map.
 * Writes R = direct solar beam transmission, G = dense precipitation core directly
 * into a filterable RGBA16F StorageTexture (< 0.05 ms on GPU, zero render pass overhead).
 */
export function createCloudShadowCompute(wx: WeatherTSL) {
  const { deck, drift, shadowOrigin, seconds } = wx.uniforms
  const { wxOrganization, wxCoverage, wxCloudBase } = createCloudFieldTSL(wx)

  const storageTex = new StorageTexture(SHADOW_SIZE, SHADOW_SIZE)
  storageTex.type = T.HalfFloatType
  storageTex.format = T.RGBAFormat
  storageTex.minFilter = T.LinearFilter
  storageTex.magFilter = T.LinearFilter
  storageTex.wrapS = T.ClampToEdgeWrapping
  storageTex.wrapT = T.ClampToEdgeWrapping
  wx.setCloudShadowTexture(storageTex)

  const computeNode = Fn(() => {
    const idx = instanceIndex
    const x = idx.mod(SHADOW_SIZE)
    const y = idx.div(SHADOW_SIZE)
    const uv = vec2(x.toFloat().add(0.5), y.toFloat().add(0.5)).div(float(SHADOW_SIZE))
    const world = shadowOrigin.xy.add(uv.sub(0.5).mul(float(CLOUD_SHADOW_SPAN)))
    const coverage = wxCoverage(world.sub(drift), float(2.6), wxOrganization())
    const base = wxCloudBase(coverage, deck.z)
    const opacity = smoothstep(float(-0.1), float(0.24), base).mul(smoothstep(float(0.001), float(0.3), deck.z))
    const trans = mix(float(1).sub(opacity.mul(0.78)), float(0.26), smoothstep(float(0.66), float(0.94), deck.z))
    const core = smoothstep(float(0.52), float(0.68), coverage)
    textureStore(storageTex, uvec2(x, y), vec4(trans, core, float(0), float(1))).toWriteOnly()
  })().compute(SHADOW_SIZE * SHADOW_SIZE)

  const lastDrift = new T.Vector2()
  let lastCover = -1
  let lastTime = -Infinity

  function render(renderer: WebGPURenderer, camera: T.Camera) {
    const { x, z } = camera.position
    const origin = shadowOrigin.value
    origin.z = x
    origin.w = z
    const nextCover = deck.value.z
    const wind = drift.value
    const now = seconds.value
    if (
      Math.abs(origin.x - x) < 500 &&
      Math.abs(origin.y - z) < 500 &&
      Math.abs(nextCover - lastCover) < 0.005 &&
      (nextCover === 0) === (lastCover === 0) &&
      Math.abs(now - lastTime) < 0.16 &&
      lastDrift.distanceToSquared(wind) < 9
    ) {
      return
    }
    const snap = CLOUD_SHADOW_SPAN / SHADOW_SIZE
    origin.set(Math.round(x / snap) * snap, Math.round(z / snap) * snap, x, z)
    renderer.compute(computeNode)
    lastDrift.copy(wind)
    lastTime = now
    lastCover = nextCover
  }

  function dispose() {
    storageTex.dispose()
  }

  return { texture: storageTex, render, dispose }
}
