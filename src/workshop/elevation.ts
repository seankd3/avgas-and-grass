import { transformPoint, type CompiledAssembly, type Vec3 } from '../engineering'

// Orthographic outlines from the actual drawing. Look down on flat builds
// so a sheet or wing still reads clearly when it is only millimetres thick.
export function elevation(c: CompiledAssembly) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 260 112')
  svg.setAttribute('role', 'img')
  const lines: Vec3[][] = []
  for (const p of c.parts) {
    const s = p.spec.shape
    const ends = [-1, 1].map((sign) => {
      const edge: Vec3[] = []
      if (s.kind === 'box') {
        const [x, y, z] = s.size
        for (const [j, k] of [
          [1, 1],
          [-1, 1],
          [-1, -1],
          [1, -1],
        ])
          edge.push([(sign * x) / 2, (j * y) / 2, (k * z) / 2 + (p.spec.type === 'hinge-leaf' ? z / 2 : 0)])
      } else {
        for (let i = 0; i < 36; i++) {
          const t = (Math.PI * i) / 18
          edge.push([(sign * s.length) / 2, Math.cos(t) * s.radius, Math.sin(t) * s.radius])
        }
      }
      return edge.map((v) => transformPoint(p.pose, v))
    })
    for (const edge of ends) lines.push([...edge, edge[0]])
    for (let i = 0; i < ends[0].length; i += s.kind === 'box' ? 1 : 9) lines.push([ends[0][i], ends[1][i]])
    if (p.spec.type === 'sheet-plate') {
      for (const port of p.spec.ports) {
        if (port.kind !== 'bolt-hole' || !port.boltDiameterMm) continue
        const [x, y, z] = port.position
        const r = port.boltDiameterMm / 2000
        lines.push(
          Array.from({ length: 25 }, (_, i) => {
            const a = (i * Math.PI) / 12
            return transformPoint(p.pose, [x + r * Math.cos(a), y, z + r * Math.sin(a)])
          }),
        )
      }
    }
    if (s.kind === 'cylinder' && s.innerRadius > 0)
      lines.push(
        Array.from({ length: 37 }, (_, i) => {
          const a = (i * Math.PI) / 18
          return transformPoint(p.pose, [0, s.innerRadius * Math.cos(a), s.innerRadius * Math.sin(a)])
        }),
      )
  }
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (const edge of lines)
    for (const point of edge)
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], point[i])
        max[i] = Math.max(max[i], point[i])
      }
  const span = max.map((v, i) => v - min[i])
  const vertical = span[1] < span[2] * 0.4 ? 2 : 1
  const scale = Math.min(224 / span[0], 80 / span[vertical])
  const project = (v: Vec3) =>
    [
      130 + (v[0] - min[0] - span[0] / 2) * scale,
      56 + (v[vertical] - min[vertical] - span[vertical] / 2) * scale * (vertical === 1 ? -1 : 1),
    ]
      .map((n) => n.toFixed(2))
      .join(' ')
  svg.setAttribute('aria-label', (vertical === 1 ? 'Side view' : 'Top view') + ' with centre of mass')
  const shape = document.createElementNS(svg.namespaceURI, 'path')
  shape.setAttribute('d', lines.map((line) => 'M' + line.map(project).join('L')).join(''))
  const marker = document.createElementNS(svg.namespaceURI, 'path')
  marker.setAttribute('d', 'M-9 0H9 M0 -9V9 M-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0')
  marker.setAttribute('transform', 'translate(' + project(c.cg) + ')')
  svg.append(shape, marker)
  return svg
}
