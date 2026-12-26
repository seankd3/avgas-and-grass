// Runs the vertex GLSL a shader is built from, so a test measures the shader
// itself. Covers functions, vectors, matrices, swizzles and unsigned hashes.
// No loops, no out parameters. Anything unsupported throws.
/* eslint-disable @typescript-eslint/no-explicit-any */
class U { n: number; constructor(n: number) { this.n = n } }
class M { c: number[][]; constructor(c: number[][]) { this.c = c } }
const u = (n: number) => new U(n >>> 0)
const num = (a: any): number => a instanceof U ? a.n : Number(a)
function zip(a: any, b: any, f: (a: number, b: number) => number): any {
  if (a instanceof M) return new M(a.c.map((c, i) => zip(c, b instanceof M ? b.c[i] : b, f)))
  if (b instanceof M) return new M(b.c.map(c => zip(a, c, f)))
  if (Array.isArray(a)) return a.map((x, i) => f(x, Array.isArray(b) ? b[i] : b))
  if (Array.isArray(b)) return b.map(x => f(a, x))
  return f(a, b)
}
const each = (f: (...n: number[]) => number) => (...a: any[]) => {
  const n = Math.max(0, ...a.map(x => Array.isArray(x) ? x.length : 0))
  const at = (i: number) => f(...a.map(x => Array.isArray(x) ? x[i] : num(x)))
  return n ? Array.from({ length: n }, (_, i) => at(i)) : at(0)
}
const flat = (a: any[]): number[] => a.flatMap(x => x instanceof M ? x.c.flat() : Array.isArray(x) ? x : [num(x)])
const vec = (n: number, f = (x: number) => x) => (...a: any[]) => {
  const v = flat(a)
  if (v.length > 1 && v.length < n) throw Error('Too few components')
  return Array.from({ length: n }, (_, i) => f(v.length === 1 ? v[0] : v[i]))
}
const mat = (n: number) => (...a: any[]) => {
  if (a.length === 1 && a[0] instanceof M) return new M(a[0].c.slice(0, n).map(c => c.slice(0, n)))
  const v = flat(a)
  return new M(Array.from({ length: n }, (_, i) => v.slice(i * n, i * n + n)))
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0)
const transpose = (m: M) => new M(m.c[0].map((_, i) => m.c.map(c => c[i])))
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const wrapping: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b, '*': Math.imul, '^': (a, b) => a ^ b, '>>': (a, b) => a >>> b, '-': (a, b) => a - b,
}
const plain: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b,
}
const lanes: Record<string, number> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 }
const run = {
  u,
  op(o: string, a: any, b: any): any {
    if (a instanceof U && b instanceof U) return u(wrapping[o](a.n, b.n))
    if (o === '*' && a instanceof M && Array.isArray(b)) return a.c[0].map((_, i) => a.c.reduce((s, c, j) => s + c[i] * b[j], 0))
    if (o === '*' && Array.isArray(a) && b instanceof M) return b.c.map(c => dot(a, c))
    if (o === '*' && a instanceof M && b instanceof M) return new M(b.c.map(c => run.op('*', a, c)))
    return zip(a, b, plain[o])
  },
  get(a: any, s: string) { return s.length === 1 ? a[lanes[s]] : [...s].map(k => a[lanes[k]]) },
  put(a: any, s: string, v: any) { [...s].forEach((k, i) => { a[lanes[k]] = s.length === 1 ? v : v[i] }) },
  at: (a: any, i: number) => a instanceof M ? a.c[i] : a[i],
  copy: (a: any) => Array.isArray(a) ? a.slice() : a,
}
export const builtins: Record<string, any> = {
  sin: each(Math.sin), cos: each(Math.cos), abs: each(Math.abs), floor: each(Math.floor), sqrt: each(Math.sqrt), exp: each(Math.exp),
  sign: each(Math.sign), fract: each(x => x - Math.floor(x)), inversesqrt: each(x => 1 / Math.sqrt(x)), pow: each(Math.pow),
  atan: each((y, x) => x === undefined ? Math.atan(y) : Math.atan2(y, x)), min: each(Math.min), max: each(Math.max), clamp: each(clamp),
  mix: each((a, b, t) => a + (b - a) * t), step: each((a, x) => Number(x >= a)),
  smoothstep: each((a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }),
  lessThan: each((a, b) => Number(a < b)), greaterThan: each((a, b) => Number(a > b)), any: (a: number[]) => a.some(Boolean),
  dot, cross, transpose, length: (a: number[]) => Math.hypot(...a), distance: (a: number[], b: number[]) => Math.hypot(...a.map((x, i) => x - b[i])),
  normalize: (a: number[]) => { const l = Math.hypot(...a); return a.map(x => x / l) },
  inverse(m: M) {
    const [a, b, c] = m.c, d = dot(a, cross(b, c))
    if (m.c.length !== 3) throw Error('Only a 3x3 inverse')
    return transpose(new M([cross(b, c), cross(c, a), cross(a, b)].map(r => r.map(x => x / d))))
  },
  float: num, int: (a: any) => Math.trunc(num(a)), uint: (a: any) => u(Math.trunc(num(a))), bool: Boolean,
  vec2: vec(2), vec3: vec(3), vec4: vec(4), ivec2: vec(2, Math.trunc), mat2: mat(2), mat3: mat(3), mat4: mat(4),
}
const types = /^(float|int|uint|bool|void|i?vec[234]|mat[234])$/

export function glsl(source: string, globals: Record<string, any> = {}): Record<string, any> {
  const tokens = source.replace(/\/\/.*|\/\*[^]*?\*\/|^\s*#.*$/gm, '')
    .match(/(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?u?|[A-Za-z_]\w*|>>|[-+*/=<>!]=|&&|\|\||\S/g) ?? []
  let i = 0
  const names = new Set<string>()
  let locals = new Set<string>()
  const peek = (s: string) => tokens[i] === s
  const take = (s?: string) => {
    if (s && tokens[i] !== s) throw Error(`Expected ${s} at ${tokens.slice(Math.max(0, i - 8), i + 4).join(' ')}`)
    return tokens[i++]
  }
  const list = (end: string) => {
    const out: string[] = []
    while (!peek(end)) { out.push(choice()); if (!peek(end)) take(',') }
    take(end)
    return out.join(',')
  }
  function primary(): string {
    const t = take()
    let e: string
    if (t === '(') { e = `(${choice()})`; take(')') }
    else if (t === '-') return `R.op('-',0,${primary()})`
    else if (t === '!') return `!${primary()}`
    else if (/^[\d.]/.test(t)) e = t.endsWith('u') ? `R.u(${t.slice(0, -1)})` : String(Number(t))
    else if (t === 'true' || t === 'false') e = t
    else if (peek('[') && types.test(t)) { take('['); while (take() !== ']'); take('('); e = `[${list(')')}]` }
    else if (peek('(')) { take(); e = `${names.has(t) ? t : `B.${t}`}(${list(')')})` }
    else if (/^[A-Za-z_]/.test(t)) e = locals.has(t) || names.has(t) ? t : `G.${t}`
    else throw Error('Unexpected ' + t)
    for (;;) {
      if (peek('.')) { take(); e = `R.get(${e},'${take()}')` }
      else if (peek('[')) { take(); e = `R.at(${e},${choice()})`; take(']') }
      else return e
    }
  }
  const levels = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['^'], ['>>'], ['+', '-'], ['*', '/']]
  function binary(l = 0): string {
    if (l === levels.length) return primary()
    let e = binary(l + 1)
    while (levels[l].includes(tokens[i])) {
      const o = take(), b = binary(l + 1)
      e = l < 4 ? `(${e}${o}${b})` : `R.op('${o}',${e},${b})`
    }
    return e
  }
  function choice(): string {
    const e = binary()
    if (!peek('?')) return e
    take()
    const a = choice()
    take(':')
    return `(${e}?${a}:${choice()})`
  }
  function statement(): string {
    if (peek('{')) return block()
    if (peek('if')) {
      take(); take('(')
      const c = choice()
      take(')')
      const a = statement()
      if (!peek('else')) return `if(${c})${a}`
      take()
      return `if(${c})${a} else ${statement()}`
    }
    if (peek('return')) {
      take()
      const e = peek(';') ? '' : choice()
      take(';')
      return `return ${e};`
    }
    if (peek('const')) take()
    if (types.test(tokens[i]) && tokens[i + 1] !== '(') {
      take()
      const out: string[] = []
      do {
        if (peek(',')) take()
        const n = take()
        let e = 'undefined'
        if (peek('=')) { take(); e = `R.copy(${choice()})` }
        locals.add(n)
        out.push(`${n}=${e}`)
      } while (peek(','))
      take(';')
      return `var ${out.join(',')};`
    }
    const n = take(), target = locals.has(n) ? n : `G.${n}`
    const lane = peek('.') ? (take(), take()) : ''
    const o = take()
    if (!/^[-+*/]?=$/.test(o)) throw Error('Unexpected ' + o + ' after ' + n)
    let e = choice()
    take(';')
    if (o !== '=') e = `R.op('${o[0]}',${lane ? `R.get(${target},'${lane}')` : target},${e})`
    return lane ? `R.put(${target},'${lane}',${e});` : `${target}=R.copy(${e});`
  }
  function block(): string {
    take('{')
    let out = ''
    while (!peek('}')) out += statement()
    take('}')
    return `{${out}}`
  }
  let js = ''
  while (i < tokens.length) {
    if (/^(uniform|attribute|varying|in|out|flat)$/.test(tokens[i])) { while (take() !== ';'); continue }
    if (peek('const')) take()
    if (!types.test(take())) throw Error('Unexpected ' + tokens[i - 1])
    const n = take()
    locals = new Set()
    if (peek('(')) {
      take()
      const args: string[] = []
      while (!peek(')')) { take(); args.push(take()); if (peek(',')) take() }
      take(')')
      if (peek(';')) { take(); continue }
      args.forEach(a => locals.add(a))
      names.add(n)
      js += `function ${n}(${args}){${args.map(a => `${a}=R.copy(${a});`).join('')}${block()}}\n`
    } else {
      if (peek('[')) while (take() !== ']');
      take('=')
      names.add(n)
      js += `const ${n}=${choice()};\n`
      take(';')
    }
  }
  return new Function('R', 'B', 'G', `${js}return {${[...names]}}`)(run, { ...builtins, ...globals }, globals)
}
/** A three.js matrix as the evaluator holds one. */
export const matrix = ({ elements }: { elements: ArrayLike<number> }) => builtins[elements.length > 9 ? 'mat4' : 'mat3'](Array.from(elements))
