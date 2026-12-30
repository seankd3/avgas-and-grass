import * as T from 'three'
import { noise, random, smooth } from '../land'

export type Point = [number, number, number]
// Longitudinal station, centre, half-width, half-depth, coat colour.
type Ring = [number, number, number, number, number]
const v = (p: Point) => new T.Vector3(...p)

/** A cupped antler plate. Each rim entry is an angle in degrees, how deep the web reaches there and how far its point does. */
export type Palm = {
  from: Point; out: Point; face: Point; cup: number; thick: number
  rim: [number, number, number][]; base: number; blade: number; tip: number
}

// Bake all the surfaces and guard hairs on one moving part into a single draw.
export class Coat {
  private positions: number[] = []
  private normals: number[] = []
  private colours: number[] = []
  private indices: number[] = []
  private fibres: number[] = []
  private surface: number[] = []
  private rng = random(1562)
  get vertexCount() {
    return this.positions.length / 3
  }
  private vertex(p: T.Vector3, n: T.Vector3, c: T.Color, gloss = 0, flex = 0) {
    this.surface.push(Math.round(gloss * 255), Math.round(flex * 255))
    this.positions.push(p.x, p.y, p.z)
    this.normals.push(n.x, n.y, n.z)
    this.colours.push(c.r, c.g, c.b)
  }
  private add(g: T.BufferGeometry, color: number, gloss: number) {
    const c = new T.Color(color),
      p = new T.Vector3(),
      n = new T.Vector3()
    const base = this.positions.length / 3
    for (let i = 0; i < g.attributes.position.count; i++)
      this.vertex(
        p.fromBufferAttribute(g.attributes.position, i),
        n.fromBufferAttribute(g.attributes.normal, i),
        c,
        gloss,
      )
    for (let i = 0; i < g.index!.count; i++) this.indices.push(base + g.index!.getX(i))
  }
  /** Any indexed solid, in one colour. */
  part(g: T.BufferGeometry, color: number, gloss = 0) { this.add(g, color, gloss) }
  oval(
    center: Point,
    radii: Point,
    color: number,
    pitch = 0,
    roll = 0,
    gloss = 0,
    [around, down] = gloss > 0.5 ? [24, 16] : [14, 10],
  ) {
    this.add(
      new T.SphereGeometry(1, around, down)
        .scale(...radii)
        .rotateX(pitch)
        .rotateZ(roll)
        .translate(...center),
      color,
      gloss,
    )
  }
  tine(a: Point, b: Point, start: number, end: number, color: number, gloss = 0.22) {
    const d = v(b).sub(v(a))
    this.add(
      new T.CylinderGeometry(end, start, d.length(), 9)
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()))
        .translate(...v(a).lerp(v(b), 0.5).toArray()),
      color,
      gloss,
    )
  }
  // Curved, tapering section with a continuous frame. Used for horns, claws and velvet.
  sweep(
    path: Point[], radii: number[], color: number, ridges = 0, gloss = 0.24, flatAxis?: Point, sides = 10,
    steps = ridges ? ridges * 4 : (path.length - 1) * 3,
  ) {
    const curve = new T.CatmullRomCurve3(path.map(v), false, 'catmullrom')
    const frames = curve.computeFrenetFrames(steps, false)
    const axis = flatAxis && v(flatAxis).normalize()
    const n = new T.Vector3(), p = new T.Vector3(), c = new T.Color()
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        f = t * (path.length - 1)
      const j = Math.min(path.length - 2, Math.floor(f))
      // Four stations per growth ring keep the grooves in phase along the curl.
      const groove = ridges ? [1, 0.22, 0, 0.08][i % 4] : 0
      const radius = (radii[j] + (radii[j + 1] - radii[j]) * (f - j)) * (1 - groove * 0.103)
      const center = curve.getPointAt(t),
        base = this.positions.length / 3
      for (let k = 0; k < sides; k++) {
        const a = (k * 2 * Math.PI) / sides
        n.copy(frames.normals[i])
          .multiplyScalar(Math.cos(a))
          .addScaledVector(frames.binormals[i], Math.sin(a))
        c.setHex(color).multiplyScalar((0.75 + t * 0.43 + n.y * 0.18) * (1 - groove * 0.4))
        p.copy(center).addScaledVector(n, radius)
        if (ridges) n.addScaledVector(frames.tangents[i], [0, -0.28, 0, 0.36][i % 4]).normalize()
        if (axis) {
          // Flatten antler palms and feather vanes. Darken the thin margin
          // and leave a narrow highlight along the centre of each vane.
          const face = Math.abs(n.dot(axis))
          c.multiplyScalar(0.74 + 0.23 * face + 0.24 * face ** 12)
          // Normals use the inverse scale.
          p.addScaledVector(axis, -0.82 * radius * n.dot(axis))
          n.addScaledVector(axis, (1 / 0.18 - 1) * n.dot(axis)).normalize()
        }
        this.vertex(p, n, c, gloss)
        const u = base + k,
          w = base + ((k + 1) % sides)
        if (i < steps) this.indices.push(u, w, u + sides, w, w + sides, u + sides)
      }
    }
  }
  palm({ from, out, face, cup, thick, rim, base, blade, tip }: Palm, across = 4, along = [0.03, 0.3, 0.6, 0.84, 1]) {
    const origin = v(from), up = v(face).normalize(), away = v(out).addScaledVector(up, -v(out).dot(up)).normalize()
    // Points keep to the rear of the head on both sides.
    const side = new T.Vector3().crossVectors(up, away)
    if (from[0] < 0) side.negate()
    const place = (angle: number, r: number, lift: number) => origin.clone()
      .addScaledVector(away, r * Math.cos(angle)).addScaledVector(side, r * Math.sin(angle)).addScaledVector(up, cup * r * r + lift)
    const columns: { angle: number; web: number; reach: number }[] = []
    rim.forEach(([angle, web, reach], i) => {
      const next = rim[i + 1]
      for (let k = 0; k < (next ? across : 1); k++) {
        const u = k / across, w = next ? next[1] : web
        const deep = web + (w - web) * u, far = reach + (next ? next[2] - reach : 0) * u
        // From one point down into the notch and up to the next.
        const notch = (0.5 + 0.5 * Math.cos(2 * Math.PI * u)) ** 2.4
        columns.push({ angle: (angle + (next ? next[0] - angle : 0) * u) * Math.PI / 180, web: deep, reach: deep + (far - deep) * notch })
      }
    })
    const points: T.Vector3[] = [], colors: T.Color[] = [], index: number[] = []
    const root = new T.Color(base), plate = new T.Color(blade), end = new T.Color(tip)
    for (const face of [1, -1]) columns.forEach(({ angle, web, reach }) => along.forEach((f, j) => {
      const r = f * reach, beyond = Math.max(0, (r - web) / Math.max(1e-6, reach - web))
      // Both faces meet along the rim, and a point stays round for most of its length.
      const half = j === along.length - 1 ? 0 : thick * (1 - 0.55 * smooth(0, 0.6, f)) * Math.sqrt(1 - beyond * 0.7)
      points.push(place(angle, r, face * half))
      const ridge = 0.93 + 0.14 * noise(angle * 9, r * 7)
      colors.push(root.clone().lerp(plate, smooth(0.05, 0.5, f)).lerp(end, smooth(0.3, 1.2, beyond)).multiplyScalar(face > 0 ? ridge : 0.86 * ridge))
    }))
    const rows = along.length, count = columns.length, turned = from[0] < 0 ? -1 : 1
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) =>
      index.push(...(flip ? [a, c, b, b, c, d] : [a, b, c, b, d, c]))
    for (const sheet of [0, 1]) for (let i = 0; i < count - 1; i++) for (let j = 0; j < rows - 1; j++) {
      const a = (sheet * count + i) * rows + j
      quad(a, a + 1, a + rows, a + rows + 1, (sheet === 1) !== (turned < 0))
    }
    const g = new T.BufferGeometry().setFromPoints(points)
    g.setIndex(index)
    g.computeVertexNormals()
    const start = this.positions.length / 3, n = new T.Vector3()
    points.forEach((p, i) => this.vertex(p, n.fromBufferAttribute(g.attributes.normal, i), colors[i], 0.3))
    for (const i of index) this.indices.push(start + i)
  }
  // Facing +Z. Vertical sections advance down a limb instead of along the spine.
  loft(
    rings: Ring[],
    length = 0,
    vertical = false,
    pattern?: (p: T.Vector3, n: T.Vector3, c: T.Color) => void,
    silver = false,
    { sides = 24, density = 1, mantle = false, subdivisions = 3 } = {},
  ) {
    const rows = (rings.length - 1) * subdivisions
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
      const k = Math.min(rings.length - 2, Math.floor(i / subdivisions))
      const color = new T.Color(rings[k][4]).lerp(new T.Color(rings[k + 1][4]), i / subdivisions - k)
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
      pattern?.(points[i], n, colors[i])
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
      tangent = new T.Vector3(),
      c = new T.Color(),
      c2 = new T.Color(),
      frostTint = new T.Color(0xdac6a4)
    const random = this.rng
    for (let i = 0; i < sides * rows; i++) {
      const j = (i + 1) % sides ? i + 1 : i + 1 - sides
      const count =
        points[i].distanceTo(points[j]) *
          points[i].distanceTo(points[i + sides]) *
          (length > 0.045 ? 3650 : 9700) * density +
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
        const clump = noise(p.x * 15 + p.z * 9, p.y * 19 - p.z * 12)
        const ruff = mantle ? smooth(-0.84, 0.31, p.z) * smooth(0.94, 0.58, p.z) * smooth(-0.6, 0.15, n.y) : 0
        const guard = random() < 0.32 + 0.22 * ruff
        const h = length * (1 + 0.36 * ruff) * (0.42 + 0.47 * random() + 0.34 * clump) * (guard ? 1.43 : 1)
        c.copy(colors[i])
          .lerp(colors[j], u)
          .lerp(c2.copy(colors[i + sides]).lerp(colors[j + sides], u), w)
          .multiplyScalar((0.58 + random() * 0.68) * (0.58 + clump))
        const b = this.positions.length / 3
        // Project the lay of the hair onto the local skin. Even on the nose
        // and rump the tip must remain above its root.
        tip.set((clump - 0.5) * 0.65, vertical ? -1 : -0.62, vertical ? -0.09 : -0.8)
        tip.addScaledVector(n, -tip.dot(n)).normalize()
        tangent
          .crossVectors(n, tip)
          .normalize()
          .multiplyScalar(guard ? 0.00083 : h * 0.078)
        tip
          .multiplyScalar(h * 0.8)
          .addScaledVector(n, h * (0.28 + random() * 0.35))
          .add(p)
        this.vertex(p.add(tangent), n, c)
        this.vertex(p.addScaledVector(tangent, -2), n, c)
        c.multiplyScalar(1.34)
        if (silver && guard) {
          const frost = mantle
            ? ruff * (0.59 + 0.41 * smooth(-0.1, 0.74, n.y))
            : smooth(-0.4, 0.65, n.y) * smooth(-0.77, 0.36, p.z)
          c.lerp(frostTint, frost * (0.24 + random() * 0.64))
        }
        this.vertex(tip, n, c, 0, Math.min(1, h * 10))
        this.fibres.push(b, b + 1, b + 2)
      }
    }
  }
  static contactPlane() {
    const plane = new Coat()
    plane.add(new T.PlaneGeometry(2, 3.6).rotateX(-Math.PI / 2), 0, 0)
    return plane.geometry()
  }

  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colours, 3))
    g.setAttribute('surface', new T.Uint8BufferAttribute(this.surface, 2, true))
    // Medium LOD shares the indexed skin but stops before the individual hairs.
    g.userData.skin = this.indices.length
    const total = this.indices.length + this.fibres.length
    const index = this.vertexCount > 65535 ? new Uint32Array(total) : new Uint16Array(total)
    index.set(this.indices, 0)
    index.set(this.fibres, this.indices.length)
    g.setIndex(new T.BufferAttribute(index, 1))
    return g
  }
}

// All rigs of a species share the texture. The material belongs to the rig so
// two bears beside one another can have different waterlines and stride phases.
export function grainTexture() {
  const rng = random(7096)
  const texture = new T.DataTexture(
    Uint8Array.from({ length: 256 * 256 }, () => rng() * 256),
    256,
    256,
    T.RedFormat,
  )
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

export function underfur(texture: T.DataTexture, motion: T.Vector4) {
  const material = new T.MeshPhongMaterial({ vertexColors: true, side: T.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.peltNoise = { value: texture }
    shader.uniforms.peltMotion = { value: motion }
    const varyings = 'varying vec3 localCoat; varying vec3 coatFinish;\n'
    shader.vertexShader =
      varyings +
      'attribute vec2 surface; uniform vec4 peltMotion;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        localCoat = position;
        float above = (modelMatrix * vec4(position,1.)).y - peltMotion.w;
        float wet = peltMotion.z * (1. - smoothstep(.28, .94, above));
        coatFinish = vec3(surface.x,wet,surface.y);
        transformed.xy += surface.y * (peltMotion.xy - vec2(0., .018 * wet));
        transformed -= normal * (.022 * surface.y * wet);
      `,
      )
    shader.fragmentShader =
      varyings +
      'uniform sampler2D peltNoise;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
        #include <color_fragment>
        // Comb the fine grain along the same down-and-back lay as the fins.
        // Offset each lock by the coarse noise in object space so it moves with the joint.
        vec2 st = localCoat.xy + localCoat.z * vec2(-.69,.48);
        float clump = texture2D(peltNoise, st * .083).r;
        vec2 lay = vec2(localCoat.x + localCoat.y*.74 - localCoat.z*.57, localCoat.y + localCoat.z);
        float strand = texture2D(peltNoise, (lay+clump*.014)*vec2(3.25,.21)).r;
        float fuzz = texture2D(peltNoise, st*3.6).r;
        float keratin = smoothstep(.05,.28,coatFinish.x);
        float damp = coatFinish.y * (1.-keratin);
        float fleck = (.35 + .92*strand + .38*fuzz) * (.65 + .7*clump);
        diffuseColor.rgb *= mix(vec3(.92,.91,.89),vec3(1.08,1.09,1.11),clump);
        diffuseColor.rgb *= mix(fleck, .89+.22*fuzz, keratin) * (1.-.59*damp);
      `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `
        #include <normal_fragment_begin>
        // Both sides of a hair use the outward skin normal.
        // Opposing normals cancel inside a thin joint. Keep that finite, or a
        // single pixel turns into a glowing speck once bloom spreads it.
        normal = vNormal*inversesqrt(max(1.e-6,dot(vNormal,vNormal)));
      `,
        )
        .replace(
          '#include <lights_phong_fragment>',
          `
        #include <lights_phong_fragment>
        float gloss = max(coatFinish.x, damp*.4);
        material.specularShininess = 9.+gloss*gloss*214.;
        material.specularColor = vec3(.012 + .074*gloss*gloss);
        material.specularStrength = .3 + gloss*.7;
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
        float rim = 1.-min(1.,abs(dot(normal,geometryViewDir)));
        vec3 skyRay = inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
        float sky = smoothstep(.02,.19,skyRay.y);
        vec3 skyLight = ambientLightColor;
        #if NUM_HEMI_LIGHTS > 0
          for (int i = 0; i < NUM_HEMI_LIGHTS; i++) skyLight += hemisphereLights[i].skyColor;
        #endif
        outgoingLight += skyLight * vec3(.75,.88,1.) * sky * (.035+.19*pow(rim,4.)) * gloss * gloss;
        float scatter = rim*rim * (1.-keratin) * (1.-.72*damp) * (.65 + coatFinish.z + .45*strand);
        outgoingLight += reflectedLight.indirectDiffuse * scatter * .52;
        #if NUM_DIR_LIGHTS > 0
          // Three evaluates directional lights last. Reuse the sun after cloud and shadow attenuation.
          float backlit = smoothstep(-.2,.88,-dot(geometryViewDir,directLight.direction));
          float wrap = smoothstep(-.55,.32,dot(normal,directLight.direction));
          outgoingLight += directLight.color * scatter * wrap * (.006+.036*backlit)
            * (vec3(.36,.29,.23)+sqrt(max(diffuseColor.rgb,0.)));
        #endif
        #include <opaque_fragment>
      `,
        )
  }
  return material
}
