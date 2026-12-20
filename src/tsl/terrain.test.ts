import * as T from 'three'
import { LightsNode, WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { expect, it } from 'vitest'
import { createWeatherTSL, type WeatherTSL } from './atmosphere'
import { createTerrainMaterial } from './terrain'

// Exercise Three's graph lowering on the CPU. No browser or GPU device is
// needed to see where the compiler actually schedules derivative nodes.
function terrainShader(wx?: WeatherTSL) {
  // The default nearest filter emits textureLoad and ignores gradients.
  const filtered = <Texture extends T.Texture>(map: Texture) => {
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.generateMipmaps = true
    return map
  }
  const texture = () => filtered(new T.DataTexture(new Uint8Array(16), 2, 2))
  const array = (size = 2) => filtered(new T.DataArrayTexture(new Uint8Array(size * size * 20), size, size, 5))
  const placeholder = [array(1), array(1)]
  const { material, setPbrTextures } = createTerrainMaterial({
    wx,
    field: texture(), shadows: texture(), crowns: texture(), bed: array(),
    joints: texture(), ridges: texture(), pbrAlbedo: placeholder[0], pbrNormal: placeholder[1],
    sunDir: new T.Vector3(0, 1, 0),
    fields: { hydro: texture(), surface: texture(), relief: texture(), dispose() {} },
  })
  const geometry = new T.PlaneGeometry()
  for (const name of ['biome', 'grove', 'airfield']) {
    geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(16), 4))
  }
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1 } as HTMLCanvasElement })
  // No optional device features or shared bind group cache in this test.
  Object.assign(renderer, { hasFeature: () => false, _bindings: undefined })
  // @types/three currently omits NodeBuilder's shader build results.
  const graph = new WGSLNodeBuilder(new T.Mesh(geometry, material), renderer) as WGSLNodeBuilder & {
    build(): void
    fragmentShader: string
    uniforms: { fragment: { name: string; node: { value: unknown } }[] }
  }
  Object.assign(graph, {
    scene: new T.Scene(),
    camera: new T.PerspectiveCamera(),
    lightsNode: new LightsNode().setLights([new T.HemisphereLight()]),
  })
  graph.build()
  // Exercise the already compiled graph as the 1×1 neutral maps give
  // way to real scans. Check the bindings without generated WGSL names.
  const bindings = graph.uniforms.fragment
  const before = bindings.map(binding => binding.node.value)
  const scans = [array(8), array(8)]
  setPbrTextures(scans[0], scans[1])
  const changed = bindings.flatMap(({ node }, i) => node.value === before[i] ? [] : [[before[i], node.value]])
  material.dispose()
  geometry.dispose()
  return { shader: graph.fragmentShader, changed, placeholder, scans, bindings }
}

it('takes terrain derivatives before branching into individual materials', () => {
  const { shader } = terrainShader()
  const main = shader.slice(shader.indexOf('@fragment'))
  const firstBranch = main.search(/\bif\s*\(/)
  expect(firstBranch).toBeGreaterThan(0)
  expect(main.includes('textureSampleGrad(')).toBe(true)
  expect(main.includes('textureSampleLevel(')).toBe(true)
  const derivatives = /\b(?:dpdx|dpdy|fwidth)\(/g
  expect(main.slice(0, firstBranch).match(derivatives)).toHaveLength(4)
  expect(main.slice(firstBranch).match(derivatives)).toBeNull()
})

it('updates both scans and their shared mip bias without a per-pixel dimension query', () => {
  const { shader, changed, placeholder, scans } = terrainShader()
  expect(shader).not.toContain('textureDimensions(')
  expect(changed).toHaveLength(3)
  expect(changed).toContainEqual([0, 3])
  for (let i = 0; i < 2; i++) {
    expect(changed.some(([from, to]) => from === placeholder[i] && to === scans[i])).toBe(true)
  }
})

it('reflects the sky on locally wet river gravel even in dry weather', () => {
  const { shader } = terrainShader()
  const main = shader.slice(shader.indexOf('@fragment'))
  // Follow the filtered pebbles into the film instead of depending on
  // the generated uniform numbers or the order of texture bindings.
  const grains = main.match(/(\w+) = clamp\([^\n]*-0\.53, 0\.74 \);/)?.[1]
  expect(grains).toBeDefined()
  const line = main.split('\n').find(s => s.includes(' - ' + grains + ' )') && s.includes('max('))
  const film = line?.match(/(\w+) = \( (\w+) \* max\(/)
  expect(film).toBeTruthy()
  const end = main.indexOf('0.044 +')
  const coat = main.slice(main.lastIndexOf('if (', end), end)
  expect(coat.split('\n')[0]).toContain(' * ' + film?.[2] + ' )')
  expect(coat).toContain(', ' + film?.[1] + ' )')
})

it('limits the muskeg mirror to open pockets within the wet peat', () => {
  const { shader } = terrainShader()
  const main = shader.slice(shader.indexOf('@fragment'))
  // Follow the water table and the two filtered scan channels. The wet
  // rim still covers the floor even where the sky reflection stops.
  const wet = main.match(/(\w+) = [^\n]*smoothstep\( -0\.085, 0\.095, /)?.[1]
  const open = main.match(/(\w+) = smoothstep\([^\n]* - 0\.606 [^\n]* - 0\.159 /)?.[1]
  expect(wet).toBeDefined()
  expect(open).toBeDefined()
  const floor = main.split('\n').find(line => line.includes(' = mix(') && line.endsWith(', ' + wet + ' );'))
  expect(floor).toContain(', ' + open + ' )')
  const mirror = main.split('\n').find(line => line.endsWith(' = ( ' + wet + ' * ' + open + ' );'))
  expect(mirror).toBeDefined()
  expect(main).toContain('max( ' + mirror?.trim().split(' ')[0] + ', ')
})

it('keeps wheel occlusion inside the near terrain branch without sampling a decal', () => {
  const wx = createWeatherTSL(new T.Texture(), new T.Texture())
  const { shader, bindings } = terrainShader(wx)
  const main = shader.slice(shader.indexOf('@fragment'))
  const near = main.indexOf('< 86.0')
  const limit = main.indexOf('< 81.0', near)
  expect(near).toBeGreaterThan(0)
  expect(limit).toBeGreaterThan(near)
  for (const hub of [wx.uniforms.aircraftPos, ...Object.values(wx.undercarriage)]) {
    const binding = bindings.find(b => b.node.value === hub.value)
    expect(binding).toBeDefined()
    expect(main.indexOf('render.' + binding!.name)).toBeGreaterThan(near)
  }
  const footprint = main.slice(limit, main.indexOf('}', limit))
  expect(footprint).toContain('smoothstep')
  expect(footprint).not.toContain('texture')
  wx.dispose()
})
