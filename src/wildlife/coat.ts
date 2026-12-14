import * as T from 'three'
import { noise, random } from '../land'

type Point = [number, number, number]
// Longitudinal station, centre, half-width, half-depth, coat colour.
type Ring = [number, number, number, number, number]
const v = (p: Point) => new T.Vector3(...p)

// Bake all the surfaces and guard hairs on one moving part into a single draw.
export class Coat {
  private positions: number[] = []
  private normals: number[] = []
  private colours: number[] = []
  private indices: number[] = []
  private rng = random(1562)
  private vertex(p: T.Vector3, n: T.Vector3, c: T.Color) {
    this.positions.push(p.x, p.y, p.z)
    this.normals.push(n.x, n.y, n.z)
    this.colours.push(c.r, c.g, c.b)
  }
  private add(g: T.BufferGeometry, color: number) {
    const c = new T.Color(color),
      p = new T.Vector3(),
      n = new T.Vector3()
    const base = this.positions.length / 3
    for (let i = 0; i < g.attributes.position.count; i++)
      this.vertex(
        p.fromBufferAttribute(g.attributes.position, i),
        n.fromBufferAttribute(g.attributes.normal, i),
        c,
      )
    for (let i = 0; i < g.index!.count; i++) this.indices.push(base + g.index!.getX(i))
  }
  oval(center: Point, radii: Point, color: number, pitch = 0, roll = 0) {
    this.add(
      new T.SphereGeometry(1, 14, 10)
        .scale(...radii)
        .rotateX(pitch)
        .rotateZ(roll)
        .translate(...center),
      color,
    )
  }
  tine(a: Point, b: Point, start: number, end: number, color: number) {
    const d = v(b).sub(v(a))
    this.add(
      new T.CylinderGeometry(end, start, d.length(), 9)
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()))
        .translate(...v(a).lerp(v(b), 0.5).toArray()),
      color,
    )
  }
  // Facing +Z. Vertical sections advance down a limb instead of along the spine.
  loft(rings: Ring[], length = 0, vertical = false) {
    const sides = 24,
      rows = (rings.length - 1) * 3
    const base = this.positions.length / 3
    const curves = [0, 1].map(
      (k) =>
        new T.CatmullRomCurve3(
          rings.map((r) => new T.Vector3(r[k * 2], r[k * 2 + 1], 0)),
          false,
          'catmullrom',
        ),
    )
    const points: T.Vector3[] = [],
      colors: T.Color[] = []
    for (let i = 0; i <= rows; i++) {
      const axis = curves[0].getPoint(i / rows),
        radii = curves[1].getPoint(i / rows)
      const k = Math.min(rings.length - 2, Math.floor(i / 3))
      const color = new T.Color(rings[k][4]).lerp(new T.Color(rings[k + 1][4]), i / 3 - k)
      for (let j = 0; j < sides; j++) {
        const a = (j * Math.PI * 2) / sides
        const x = Math.cos(a) * Math.max(0.001, radii.x)
        const y = axis.y + Math.sin(a) * Math.max(0.001, radii.y)
        points.push(vertical ? new T.Vector3(x, axis.x, y) : new T.Vector3(x, y, axis.x))
        colors.push(color.clone().multiplyScalar(0.83 + 0.17 * Math.sin(a)))
      }
    }
    const normals: T.Vector3[] = []
    for (let i = 0; i < points.length; i++) {
      const next = (i + 1) % sides ? i + 1 : i + 1 - sides
      const prev = i % sides ? i - 1 : i - 1 + sides
      const n = points[next]
        .clone()
        .sub(points[prev])
        .cross(points[i >= rows * sides ? i : i + sides].clone().sub(points[i < sides ? i : i - sides]))
        .normalize()
      normals.push(n)
      this.vertex(points[i], n, colors[i])
      if (i < rows * sides)
        this.indices.push(
          base + i,
          base + next,
          base + i + sides,
          base + next,
          base + next + sides,
          base + i + sides,
        )
    }
    if (!length) return
    // Stochastic tapered fins, swept back from the muzzle and down the flanks.
    // The normals follow the underlying skin so the coat reads as one volume.
    const p = new T.Vector3(),
      n = new T.Vector3(),
      tip = new T.Vector3(),
      tangent = new T.Vector3()
    const random = this.rng
    for (let i = 0; i < sides * rows; i++) {
      const j = (i + 1) % sides ? i + 1 : i + 1 - sides
      const count =
        points[i].distanceTo(points[j]) *
          points[i].distanceTo(points[i + sides]) *
          (length > 0.045 ? 4700 : 13600) +
        random()
      for (let k = 1; k <= count; k++) {
        const u = random(),
          w = random()
        p.copy(points[i])
          .lerp(points[j], u)
          .lerp(tip.copy(points[i + sides]).lerp(points[j + sides], u), w)
        n.copy(normals[i])
          .lerp(normals[j], u)
          .lerp(tip.copy(normals[i + sides]).lerp(normals[j + sides], u), w)
          .normalize()
        const clump = noise(p.x * 18 + p.z * 9, p.y * 18 + p.z * 14)
        const h = length * (0.42 + 0.6 * random() + 0.35 * clump)
        const c = colors[i]
          .clone()
          .lerp(colors[j], u)
          .multiplyScalar((0.54 + random() * 0.94) * (0.5 + clump))
        const b = this.positions.length / 3
        tip.copy(p).addScaledVector(n, h * (0.36 + random() * 0.44))
        tip.x += (clump - 0.5) * h * 0.48
        tip.y -= h * (vertical ? 0.85 : 0.42)
        tip.z -= h * (vertical ? 0.1 : 0.71)
        tangent
          .set(random() - 0.5, random() - 0.5, random() - 0.5)
          .cross(n)
          .normalize()
          .multiplyScalar(h * 0.085)
        this.vertex(p.add(tangent), n, c)
        this.vertex(p.addScaledVector(tangent, -2), n, c)
        this.vertex(tip, n, c.multiplyScalar(1.42))
        this.indices.push(b, b + 1, b + 2)
      }
    }
  }
  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colours, 3))
    g.setIndex(this.indices)
    return g
  }
}

// Short, directionally brushed underfur fills the gaps between longer guard hairs.
// Attach the grain to each moving surface so the coat never swims as the animal turns.
export function underfur() {
  const rng = random(7096)
  const grain = new T.DataTexture(
    Uint8Array.from({ length: 256 * 256 }, () => rng() * 256),
    256,
    256,
    T.RedFormat,
  )
  grain.wrapS = grain.wrapT = T.RepeatWrapping
  grain.generateMipmaps = true
  grain.minFilter = T.LinearMipmapLinearFilter
  grain.magFilter = T.LinearFilter
  grain.needsUpdate = true
  const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grain = { value: grain }
    shader.vertexShader =
      'varying vec3 localCoat;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n localCoat=position;')
    shader.fragmentShader =
      'varying vec3 localCoat; uniform sampler2D grain;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      vec2 st = localCoat.xy + localCoat.z * vec2(.52,-.31);
      float clump = texture2D(grain, st * .125).r;
      float strand = texture2D(grain, (st+clump*.012)*vec2(2.8,.61)).r;
      float fuzz = texture2D(grain, st*3.6).r;
      diffuseColor.rgb *= .29 + .34*clump + .68*strand + .34*fuzz;
      `,
      )
  }
  material.addEventListener('dispose', () => grain.dispose())
  return material
}
