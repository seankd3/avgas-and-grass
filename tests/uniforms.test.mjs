import { expect, it } from 'vitest'
import UniformsGroup from 'three/src/renderers/common/UniformsGroup.js'
import { Matrix3 } from 'three'
import { Matrix3NodeUniform, NumberNodeUniform } from 'three/src/renderers/common/nodes/NodeUniform.js'
import WebGPUBindingUtils from 'three/src/renderers/webgpu/utils/WebGPUBindingUtils.js'
import { coalesceUniformUploads } from '../src/render/gpu'

// Use Three's actual range tracking, layout and WebGPU upload routine.
// Substitute only the final queue operation, retaining every byte written.
function fixture(width, grouped = true) {
  const group = new UniformsGroup('object')
  for (let i = 0; i < width; i++) group.addUniform(new NumberNodeUniform({ name: String(i), value: i + 1, type: 'float' }))
  return track(group, grouped)
}

function track(group, grouped = true) {
  const buffer = new Float32Array(group.buffer.length)
  const writes = []
  const queue = {
    writeBuffer(target, offset, data, start, count = data.length - start) {
      writes.push([offset, count])
      target.set(data.subarray(start, start + count), offset / data.BYTES_PER_ELEMENT)
    },
  }
  const backend = {
    isWebGPUBackend: true,
    device: { queue },
    get: () => ({ buffer }),
    updateBinding(binding) { this.bindingUtils.updateBinding(binding) },
  }
  backend.bindingUtils = new WebGPUBindingUtils(backend)
  if (grouped) coalesceUniformUploads(backend)
  const commit = () => {
    writes.length = 0
    if (group.update()) backend.updateBinding(group)
    if (group.updateRanges.length) group.clearUpdateRanges()
    expect(buffer).toEqual(group.buffer)
    return writes
  }
  commit()
  return { group, commit }
}

it('uses one write for scattered object uniforms and keeps later single-field updates intact', () => {
  for (const enabled of [false, true]) {
    const { group, commit } = fixture(96, enabled)
    for (const i of [1, 32, 41, 95]) group.uniforms[i].nodeUniform.value = 0.25 * i
    expect(commit()).toHaveLength(enabled ? 1 : 4)
    group.uniforms[32].nodeUniform.value = 0.375
    expect(commit()).toEqual([[128, 1]])
    expect(commit()).toHaveLength(0)
    group.uniforms[0].nodeUniform.value = 1.875
    group.uniforms[95].nodeUniform.value = -2.5
    expect(commit()).toHaveLength(enabled ? 1 : 2)
  }
})

it('retains partial uploads for large uniform groups and ordinary buffers', () => {
  for (const size of [64, 1024]) {
    const { group, commit } = fixture(size)
    if (size === 64) group.isUniformsGroup = false
    group.uniforms[2].nodeUniform.value = -10
    group.uniforms[60].nodeUniform.value = 18
    expect(commit()).toEqual([[8, 1], [240, 1]])
  }
})

it('tracks one tight span across overlapping changes and keeps cloned draw buffers independent', () => {
  const { group, commit } = fixture(96)
  // Three clones the binding per render context, sharing the source values.
  const shadow = track(group.clone())
  const field = i => group.uniforms[i].nodeUniform
  field(55).value = -55
  field(80).value = -80
  expect(group.update()).toBe(true)
  expect(group.updateRanges).toEqual([{ start: 55, count: 26 }])
  field(8).value = -8
  expect(shadow.commit()).toEqual([[32, 73]])
  expect(group.updateRanges).toEqual([{ start: 55, count: 26 }])
  field(55).value = 5.5
  field(82).value = -82
  expect(commit()).toEqual([[32, 75]])
  expect(shadow.commit()).toEqual([[220, 28]])
  expect(commit()).toEqual([])
  field(55).value = -0.5
  expect(commit()).toEqual([[220, 1]])
  expect(shadow.commit()).toEqual([[220, 1]])
})

it('covers the padded final column of a changed matrix without sending unrelated fields', () => {
  const group = new UniformsGroup('object')
  const scalar = value => new NumberNodeUniform({ name: String(value), value, type: 'float' })
  const matrix = new Matrix3()
  group.addUniform(scalar(1)).addUniform(scalar(2))
  group.addUniform(new Matrix3NodeUniform({ name: 'normal', value: matrix, type: 'mat3' }))
  group.addUniform(scalar(3))
  const { commit } = track(group)
  group.uniforms[1].nodeUniform.value = -7
  matrix.elements[8] = -2
  expect(commit()).toEqual([[4, 15]])
  matrix.elements[0] = 3
  expect(commit()).toEqual([[16, 12]])
  expect(commit()).toEqual([])
})
