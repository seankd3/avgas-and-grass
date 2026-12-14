import * as T from 'three'
import { altitude, apron, bank, blend, noise, random, runway, smooth, strips } from './land'
import { bake, box, group, mesh, rod, sphere } from './shapes'

export type Obstacle = { x: number; z: number; y: number; w: number; d: number; h: number }
export function landscape(scene: T.Scene) {
  const rng = random(713)
  const obstacles: Obstacle[] = []
  const sunDir = new T.Vector3(-0.44, 0.59, -1).normalize()
  scene.background = new T.Color(0xffddb4)
  scene.fog = new T.FogExp2(0xacc2d0, 0.00034)
  const hemi = new T.HemisphereLight(0xfff3df, 0xc5cde8, 1.34)
  const sun = new T.DirectionalLight(0xffe2b9, 2.72)
  scene.add(sun, sun.target, hemi)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 0.1, far: 170 })
  sun.shadow.bias = -0.00024
  sun.shadow.normalBias = 0.023
  const sky = mesh(
    scene,
    new T.SphereGeometry(14500, 44, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 v;
    void main(){
      vec3 d=normalize(v);
      float h=max(d.y,0.);
      vec3 col=mix(vec3(1.15,.695,.43),vec3(.265,.55,.745),smoothstep(.024,.345,h));
      col=mix(col,vec3(.042,.215,.413),smoothstep(.15,.68,h));
      float s=max(dot(d,normalize(vec3(1.,.242,.756))),0.);
      col+=vec3(1.,.63,.27)*(.32*pow(s,8.)+.32*pow(s,100.)+3.*smoothstep(.9996,.9998,s));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  )
  sky.castShadow = false
  sky.receiveShadow = false
  // The airfield and river use a denser grid than the surrounding peaks.
  const axis = (inner: number, outer: number) => {
    const pos = [0]
    for (let i = 0; i < outer; ) {
      i += i < inner ? 12 : i < inner + 550 ? 36 : 84
      pos.push(i)
    }
    return [
      ...pos
        .slice(1)
        .reverse()
        .map((x) => -x),
      ...pos,
    ]
  }
  const xs = axis(544, 5900),
    zs = axis(1664, 6200).map((n) => n - 1200)
  const terrainGeo = new T.BufferGeometry(),
    vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const rock = new T.Color(0x44445c),
    snow = new T.Color(0xfff6e6)
  const forest = new T.Color(0x405e4c),
    meadow = new T.Color(0xb5a258),
    shingle = new T.Color(0x93887a)
  const groundColor = new T.Color()
  for (const [j, z] of zs.entries())
    for (const [i, x] of xs.entries()) {
      const y = altitude(x, z)
      vertices.push(x, y, z)
      const n = noise(x / 137, z / 137)
      groundColor.copy(meadow).lerp(forest, smooth(0, 36, y - 8) * 0.88 + 0.09 * n)
      if (bank(x, z) < 28 || runway(x, z)) groundColor.lerp(shingle, 0.95)
      groundColor.lerp(rock, smooth(90, 315, y + n * 120))
      const slope = Math.abs(altitude(x + 44, z) - y) + Math.abs(altitude(x, z + 44) - y)
      groundColor.lerp(snow, smooth(312, 446, y - slope * 2.9 + n * 151))
      groundColor.multiplyScalar(0.8 + 0.34 * noise(x / 30, z / 30) + rng() * 0.105)
      colors.push(groundColor.r, groundColor.g, groundColor.b)
      if (!i || !j) continue
      const a = j * xs.length + i,
        b = a - xs.length
      indices.push(a, b, b - 1, a, b - 1, a - 1)
    }
  terrainGeo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  terrainGeo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  terrainGeo.setIndex(indices)
  terrainGeo.computeVertexNormals()
  mesh(
    scene,
    terrainGeo,
    new T.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  ).castShadow = false
  // Distant clouds use layered, wind-stretched silhouettes.
  const clouds = group(scene)
  const cloudPaint = new T.MeshBasicMaterial({ color: 0xffeed4, fog: false })
  for (let i = 0; i < 22; i++) {
    const a = rng() * Math.PI * 2,
      y = 1600 + rng() * 1800
    const cluster = group(clouds, 7100 * Math.cos(a), y, 7100 * Math.sin(a))
    cluster.rotation.y = -a
    for (let j = 0; j < 6; j++)
      mesh(cluster, new T.SphereGeometry(1, 10, 6), cloudPaint, 0, rng() * 65, j * 280).scale.set(
        270,
        30 + rng() * 96,
        400 + rng() * 630,
      )
  }
  bake(clouds)
  clouds.traverse((o) => {
    o.castShadow = false
  })
  const riverMaterial = new T.ShaderMaterial({
    vertexShader: `varying vec3 v;void main(){v=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(v,1.);}`,
    fragmentShader: `varying vec3 v;void main(){
      vec3 dir=normalize(cameraPosition-v);
      float waves=sin(v.z*1.9+sin(v.x*.48))+sin(v.x*.21+v.z*.6)+sin(v.x*.38+v.z*3.14);
      float fresnel=clamp(pow(1.-abs(dir.y),3.)+waves*.033,0.,1.);
      vec3 color=mix(vec3(.021,.194,.192),vec3(.36,.61,.71),fresnel);
      color+=smoothstep(2.55,2.9,waves)*.26;
      gl_FragColor=vec4(mix(color,vec3(.41,.54,.65),smoothstep(600.,3000.,distance(cameraPosition,v))),1.);
      #include <colorspace_fragment>
    }`,
  })
  const water = mesh(scene, new T.PlaneGeometry(2000, 8800), riverMaterial, 0, 0, -1200)
  water.rotation.x = -Math.PI / 2
  water.castShadow = false

  const sprucePaint = [0x1a383b, 0x25464a, 0x30524d, 0x455e49]
  // Re-use silhouettes and vary height, color, and aspect with instance transforms.
  const template = group(scene)
  rod(template, 0xffffff, [0, 0, 0], [0, 1, 0], 0.022, 0.01, 5)
  for (let j = 0; j < 4; j++) {
    const h = 0.12 + 0.175 * j
    mesh(template, new T.ConeGeometry(0.197 - 0.031 * j, 0.46, 7, 1, true), 0xffffff, 0, h + 0.23, 0)
  }
  bake(template)
  const fir = template.children[0] as T.Mesh
  scene.remove(template)
  const treeMaterial = new T.MeshLambertMaterial({ flatShading: true })
  const patches = new Map<string, T.InstancedMesh>()
  const silhouettes = new T.ConeGeometry(0.19, 1, 5, 1, true).translate(0, 0.5, 0)
  // Cull offscreen forest tiles and simplify trees beyond the flight corridor.
  function tile(x: number, z: number) {
    const key = Math.floor(x / 380) + ',' + Math.floor(z / 380)
    if (!patches.has(key)) {
      const trees = new T.InstancedMesh(
        Math.abs(x) < 520 ? fir.geometry : silhouettes,
        treeMaterial,
        600,
      )
      trees.count = 0
      patches.set(key, trees)
      scene.add(trees)
    }
    return patches.get(key)!
  }
  const m = new T.Object3D(),
    tint = new T.Color()
  let count = 0
  for (let i = 0; i < 33000 && count < 12600; i++) {
    const x = (rng() - 0.5) * 2650,
      z = -1200 + (rng() - 0.5) * 5300
    const y = altitude(x, z)
    if (y > 335 || bank(x, z) < 19 || apron(x, z) < 15 || noise(x / 120, z / 120) < 0.29) continue
    if (strips.some((s) => Math.abs(x - s.x) < 48 && Math.abs(z - s.z) < s.length / 2 + 430)) continue
    const h = 6 + rng() ** 2 * 16
    m.position.set(x, y - 1.85, z)
    m.scale.set(h, h, h)
    m.rotation.y = rng() * 6
    m.updateMatrix()
    const trees = tile(x, z)
    trees.setMatrixAt(trees.count, m.matrix)
    count++
    trees.setColorAt(trees.count++, tint.setHex(sprucePaint[Math.floor(rng() * 4)]))
    obstacles.push({ x, z, y: y - 1.85, h, w: h * 0.15, d: h * 0.15 })
  }

  const gravel = document.createElement('canvas')
  gravel.width = gravel.height = 512
  const ctx = gravel.getContext('2d')!
  ctx.fillStyle = '#968576'
  ctx.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 35000; i++) {
    const c = Math.floor(75 + rng() * 140)
    ctx.fillStyle = 'rgba(' + c + ',' + c * 0.91 + ',' + c * 0.84 + ',.72)'
    ctx.fillRect(rng() * 512, rng() * 512, 1 + rng() * 4, 1 + rng() * 3)
  }
  const field = group(scene)
  const white = 0xfff4d2,
    red = 0xd64625

  for (const s of strips) {
    const map = new T.CanvasTexture(gravel)
    map.colorSpace = T.SRGBColorSpace
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.repeat.set(s.width / 8, s.length / 8)
    map.anisotropy = 8
    const gravelMat = new T.MeshStandardMaterial({ map })

    const plane = mesh(scene, new T.PlaneGeometry(s.width, s.length), gravelMat, s.x, s.y + 0.038, s.z)
    plane.rotation.x = -Math.PI / 2
    plane.castShadow = false
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 10; i++) {
        const z = s.z + s.length * (i / 10 - 0.5),
          x = s.x + side * (s.width / 2 + 1)
        box(field, white, x, s.y + 0.23, z, 0.19, 0.46, 0.19)
        box(field, red, x, s.y + 0.44, z, 0.195, 0.16, 0.195)
      }
      for (let j = -3; j <= 3; j++) {
        box(field, white, s.x + 3.3 * j, s.y + 0.05, s.z + side * (s.length / 2 - 7), 1.45, 0.018, 6)
      }
    }
    for (const j of [-1, 1])
      box(field, 0x847364, s.x + j * 1.07, s.y + 0.05, s.z, 0.26, 0.009, s.length - 32)
    const x = s.x + s.width / 2 + 4,
      z = s.z + 43
    rod(field, white, [x, s.y, z], [x, s.y + 7, z], 0.073)
    for (let i = 0; i < 5; i++)
      rod(
        field,
        i % 2 ? white : red,
        [x + 0.54 * i, s.y + 7 - 0.134 * i, z],
        [x + 0.54 * (i + 1), s.y + 7 - 0.134 * (i + 1), z],
        0.49 - 0.059 * i,
        0.431 - 0.059 * i,
      )
    obstacles.push({ x, z, y: s.y, h: 7, w: 0.3, d: 0.3 })
  }
  const barn = group(field, -36, 8, -4)
  box(barn, 0x8f402a, 0, 4, 0, 19, 8, 23)
  box(barn, 0x241d1a, 9.51, 3.4, 0, 0.1, 6.8, 16)
  for (const s of [-1, 1]) {
    box(barn, 0x485154, 0, 9.13, 6 * s, 20, 0.28, 12.6).rotation.x = 0.213 * s
    for (let j = 0; j < 7; j++) box(barn, 0xaf5b3c, 9.65, 3.4, s * (7.7 + j * 0.57), 0.19, 6.8, 0.53)
    box(barn, white, 9.7, 3.4, s * 7.57, 0.18, 6.9, 0.13)
    for (let i = -4; i < 5; i++) box(barn, 0xffcf79, i * 1.98, 5.5, s * 11.53, 1.47, 1.7, 0.09)
    box(barn, white, 9.65, 9.06, 6 * s, 0.12, 0.17, 12.55).rotation.x = 0.213 * s
  }
  box(barn, white, 9.68, 6.93, 0, 0.2, 0.23, 22)
  obstacles.push({ x: -36, z: -4, y: 8, w: 19, h: 10, d: 23 })
  // Fuel drums and an old pickup parked beside the hangar.
  for (let i = 0; i < 6; i++) {
    const z = 8 + i * 0.83
    rod(field, i < 3 ? red : 0x364445, [-24, 8, z], [-24, 8.96, z], 0.31)
    rod(field, white, [-24, 8.4, z], [-24, 8.55, z], 0.32)
  }
  const truck = group(field, -19, 8, 18)
  box(truck, 0x447b7b, 0, 0.89, 0, 2, 0.86, 5.1)
  box(truck, 0x283638, 0, 1.6, -0.3, 1.9, 0.75, 1.8)
  box(truck, white, 0, 1.98, -0.3, 2.04, 0.1, 1.88)
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      rod(truck, 0x202122, [i * 0.82, 0.5, j * 1.5], [i * 1.14, 0.5, j * 1.5], 0.5)
  obstacles.push({ x: -19, z: 18, y: 8, h: 2, w: 2, d: 5.1 })
  bake(field)
  // Individual wild oat clumps along the runway shoulders.
  const grass: number[] = [],
    hues: number[] = []
  for (let i = 0; i < 9500; i++) {
    const x = (17 + rng() * 40) * (rng() < 0.5 ? -1 : 1),
      z = 110 - rng() * 610
    if (x < 0 && z > -33 && z < 35) continue
    const y = altitude(x, z) - 0.05,
      h = 0.14 + rng() * 0.5
    tint.setHex(rng() < 0.36 ? 0xfaca65 : 0x9f943f)
    for (let j = -1; j <= 1; j++) {
      grass.push(x - 0.053, y, z, x + 0.053, y, z, x + j * 0.22, y + h, z + 0.06)
      for (let k = 0; k < 3; k++) hues.push(tint.r, tint.g, tint.b)
    }
  }
  const blades = new T.BufferGeometry()
  blades.setAttribute('position', new T.Float32BufferAttribute(grass, 3))
  blades.setAttribute('color', new T.Float32BufferAttribute(hues, 3))
  mesh(scene, blades, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })).castShadow =
    false
  return {
    obstacles,
    update(camera: T.Camera, focus: T.Vector3) {
      sky.position.copy(camera.position)
      sun.position.copy(focus).addScaledVector(sunDir, 84)
      sun.target.position.copy(focus)
    },
  }
}
