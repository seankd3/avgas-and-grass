// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'
import { lighting } from './light'
import { clearPanes, groundMarks } from './marks'
import { finish, siding } from './materials'
import { lookAbout, standing } from './mirror'
import { solid } from './solid'
import { Yard } from './yard'

function program(material: T.Material) {
  const base = material instanceof T.MeshLambertMaterial ? T.ShaderLib.lambert : material instanceof T.MeshBasicMaterial ? T.ShaderLib.basic : T.ShaderLib.standard
  const shader = { ...base, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

it('fades window, porch and pendant lighting together through twilight, even without the career office', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const material = siding(), trim = new T.MeshStandardMaterial()
  const update = lighting(scene, material, trim, new T.Texture())
  for (const m of [material, trim]) expect(program(m).uniforms.afterDark).toBe(update.afterDark)
  const read = (hour: number) => {
    system.clock.setTime(hour)
    system.update(camera)
    update()
    return update.afterDark.value
  }
  expect(read(14)).toBe(0)
  const dusk = Array.from({ length: 49 }, (_, i) => read(18 + i / 6))
  expect(dusk.filter(v => v > 0 && v < 1).length).toBeGreaterThan(5)
  expect(dusk).toEqual([...dusk].sort((a, b) => a - b))
  expect(dusk.at(-1)).toBe(1)
  const office = new T.Group(), porch = new T.PointLight()
  office.name = 'career-office'
  const desk = new T.Mesh(new T.SphereGeometry(), new T.MeshStandardMaterial({ emissive: 0xffc070 }))
  desk.position.x = -0.8
  office.add(porch, desk)
  scene.add(office)
  expect(read(26)).toBe(1)
  expect([porch.visible, porch.intensity, desk.material.emissiveIntensity]).toEqual([true, 7, 2])
  expect(read(38)).toBe(0)
  expect([porch.visible, porch.intensity, desk.material.emissiveIntensity]).toEqual([false, 0, 0])
  desk.geometry.dispose()
  desk.material.dispose()
  material.dispose()
  trim.dispose()
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['material', 'trim', 'marks', 'panes'])('compiles the weather-patched %s program in GLSL ES 3.00', variant => {
    const scene = new T.Scene()
    const { system } = weather(scene, new T.Texture())
    const material = siding(), trim = new T.MeshStandardMaterial()
    lighting(scene, material, trim, new T.Texture())
    const mapped = variant === 'material'
    const m = mapped ? material : variant === 'trim' ? trim : variant === 'marks' ? groundMarks(new T.Texture()) : clearPanes(new T.Texture())
    scene.add(new T.Mesh(new T.BufferGeometry(), m))
    system.update(new T.PerspectiveCamera())
    const shader = program(m)
    expect(shader.fragmentShader).toContain('wxIntegrate')
    expect(shader.fragmentShader).toContain(mapped || m === trim ? 'pendantGlow' : 'mirrored')
    for (const stage of ['vert', 'frag']) {
      const vertex = stage === 'vert'
      const input = `#version 300 es
        precision highp float;
        precision highp int;
        #define texture2D texture
        #define average threeAverage
        #define varying ${vertex ? 'out' : 'in'}
        #define attribute in
        #define USE_COLOR
        ${mapped ? `#define USE_MAP
          #define MAP_UV uv
          #define USE_NORMALMAP
          #define USE_NORMALMAP_TANGENTSPACE
          #define NORMALMAP_UV uv
          #define USE_METALNESSMAP
          #define METALNESSMAP_UV uv
          #define USE_ROUGHNESSMAP
          #define ROUGHNESSMAP_UV uv` : m === trim ? `#define USE_INSTANCING
          #define USE_INSTANCING_COLOR` : ''}
        uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
        uniform mat3 normalMatrix;
        uniform vec3 cameraPosition;
        uniform bool isOrthographic;
        ${vertex ? `in vec3 position, normal, color, instanceColor;
          in vec2 uv;
          in mat4 instanceMatrix;` : `#define gl_FragColor fragColor
          out vec4 fragColor;
          vec4 linearToOutputTexel(vec4 c){return c;}`}
        ${expand(vertex ? shader.vertexShader : shader.fragmentShader)
          .replace(/\bNUM_(DIR|HEMI|POINT)_LIGHTS\b/g, '1')
          .replace(/\bNUM_\w+\b/g, '0')}`
      const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
      expect(result.status, `${stage}: ${result.stdout}${result.stderr}`).toBe(0)
    }
    material.dispose()
    trim.dispose()
  })

it('lights what stands before a lit window, and not the wall round it', () => {
  const yard = new Yard({ x: 0, y: 0, z: 0, cos: 1, sin: 0, type: 'village', width: 0, length: 0 }, [])
  yard.box(0xffffff, -0.1, 1.5, 0, 0.1, 3, 6, finish.paint)
  yard.box(0xffffff, 1.6, 0.5, 0, 0.6, 1, 0.6, finish.paint)
  yard.lamp(0.1, 2, 0, 0.8, [1, 0, 0])
  yard.pool(0.1, 2, 0, 0.8, [1, 0, 0])
  const { lamp } = yard.pieces().merged!.attributes
  expect([...Array(24)].every((_, i) => lamp.getW(i) === 0)).toBe(true)
  expect(lamp.getW(24)).toBeGreaterThan(0)
  const { ground, pools } = yard.marks()
  expect(ground).toBeUndefined()
  pools!.computeBoundingBox()
  expect(pools!.boundingBox!.min.x).toBeCloseTo(0.1)
  expect(pools!.boundingBox!.max.x).toBeGreaterThan(3)
})

it('runs the grain along each stick whichever way it lies', () => {
  for (const [w, h, d] of [[4, 0.2, 0.3], [0.2, 4, 0.3], [0.3, 0.2, 4]] as const) {
    const yard = new Yard({ x: 0, y: 0, z: 0, cos: 1, sin: 0, type: 'village', width: 0, length: 0 }, [])
    yard.box(0xffffff, 1, 2, 3, w, h, d, finish.beam)
    const { uv } = yard.pieces().merged!.attributes
    const sides = Array.from({ length: 24 }, (_, i) => [uv.getX(i), uv.getY(i)]).filter(([u]) => u < 60)
    expect(sides).toHaveLength(16)
    expect(Math.max(...sides.map(([u]) => u)) - Math.min(...sides.map(([u]) => u))).toBeCloseTo(4, 4)
  }
})

it('keeps the nearest solid things for puddles to show, counted from the eye', () => {
  const things = [solid(160, 0, -100, 4, 3, 2, 0.3), solid(108, 0, -100, 2, 1, 5), solid(400, 0, 0, 9, 9, 9)]
  lookAbout(new T.Vector3(100, 1.6, -100), [things])
  expect(standing.value[0].toArray()).toEqual([8, 0, 1, 2.5])
  expect(standing.value[1].x).toBeCloseTo(-1.6)
  expect(standing.value[2].z).toBe(0)
  lookAbout(new T.Vector3(140, 1.6, -100), [things])
  expect(standing.value[0].toArray().slice(2)).toEqual([2, 1])
  expect(Math.atan2(standing.value[1].w, standing.value[1].z)).toBeCloseTo(0.3)
})

it('draws pools of light that overlap once, each piece with every lamp that reaches it', () => {
  const pieces = (...at: number[]) => {
    const yard = new Yard({ x: 0, y: 0, z: 0, cos: 1, sin: 0, type: 'village', width: 0, length: 0 }, [])
    for (const x of at) yard.pool(x, 2, 0)
    return yard.marks().pools!.attributes
  }
  const alone = pieces(0), two = pieces(0, 3), apart = pieces(0, 40)
  expect([...alone.aim1.array].every(n => n === 0)).toBe(true)
  expect([...apart.aim1.array].every(n => n === 0)).toBe(true)
  // Whoever's piece it is, it knows both lamps.
  for (let i = 0; i < two.position.count; i++) if (Math.hypot(two.position.getX(i) - 1.5, two.position.getZ(i)) < 2)
    expect([two.lamp0.getX(i), two.lamp1.getX(i)].sort(), `${two.position.getX(i)}`).toEqual([0, 3])
})
