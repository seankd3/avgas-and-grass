#!/usr/bin/env node
// Fast AST architecture and branch-ownership verifier for Gravel & Gasoline.
// Adapted from felixpy/tailfin's source-boundaries + verify-repo pattern, powered by Vite 8's OXC parser.
//
// Usage:
//   node tools/verify-boundaries.mjs
//   node tools/verify-boundaries.mjs --base live --allow "src/weather/clouds.*,src/sky/**"

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { parseSync } from 'vite'

const root = resolve(import.meta.dirname, '..')
process.chdir(root)

function parseArgs(argv) {
  const opts = { base: null, allow: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--base') opts.base = argv[++i]
    else if (a === '--allow') opts.allow.push(...argv[++i].split(',').filter(Boolean))
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node tools/verify-boundaries.mjs [--base <git-ref> --allow <glob,...>]
  Checks:
    1. Every src/**/*.ts import resolves cleanly and uses declared dependencies.
    2. No circular eager runtime dependencies in src/.
    3. Layer boundaries: domain/sim/world/render code never imports main.ts or live.ts;
       simulation modules stay decoupled from render/ and ui/.
    4. Browser storage access stays inside storage/entry modules.
    5. Game code never touches Node built-ins or globals (tests may).
    6. Optional --base <ref> --allow <glob,...>: rejects changes outside owned paths.`)
      process.exit(0)
    }
  }
  return opts
}

function listFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .map((f) => join(dir, String(f)).replaceAll('\\', '/'))
    .filter((f) => statSync(f).isFile())
}

function isValueImport(node) {
  if (node.type === 'ImportDeclaration') {
    if (node.importKind === 'type') return false
    if (!node.specifiers || node.specifiers.length === 0) return true
    return node.specifiers.some((s) => s.importKind !== 'type')
  }
  if (node.type === 'ExportNamedDeclaration') {
    if (node.exportKind === 'type') return false
    if (!node.specifiers || node.specifiers.length === 0) return true
    return node.specifiers.some((s) => s.exportKind !== 'type')
  }
  if (node.type === 'ExportAllDeclaration') {
    return node.exportKind !== 'type'
  }
  return false
}

function inside(folder, target) {
  const rel = relative(folder, target)
  return rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel)
}

function moduleOf(file) {
  return file.split('/')[1] ?? ''
}

function globToRegExp(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE_STAR::/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`)
}

function findCycles(graph) {
  const seen = new Set()
  const visiting = new Set()
  const cycles = []
  function visit(file) {
    if (seen.has(file)) return
    if (visiting.has(file)) {
      const stack = [...visiting]
      cycles.push(stack.slice(stack.indexOf(file)).concat(file))
      return
    }
    visiting.add(file)
    for (const target of graph.get(file) ?? []) visit(target)
    visiting.delete(file)
    seen.add(file)
  }
  for (const file of graph.keys()) visit(file)
  return cycles
}

function walk(node, parent, visitor) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) walk(item, parent, visitor)
    return
  }
  if (typeof node.type === 'string') {
    visitor(node, parent)
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue
      walk(node[key], node, visitor)
    }
  }
}

const opts = parseArgs(process.argv.slice(2))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const declaredPackages = new Set(Object.keys(pkg.dependencies ?? {}))
const srcFiles = listFiles('src').filter(
  (f) => /\.tsx?$/.test(f) && !/[.-]test\.ts$/.test(f) && !f.endsWith('.d.ts'),
)

const errors = []
const runtimeGraph = new Map()
const headlessModules = new Set(['flight.ts', 'sim', 'career', 'engineering'])
const browserStores = new Set(['localStorage', 'sessionStorage', 'indexedDB', 'caches'])
const storageAllowed = new Set(['src/main.ts', 'src/live.ts', 'src/career/save.ts', 'src/workshop/main.ts'])
const nodeGlobals = new Set(['process', 'Buffer', 'require', '__dirname', '__filename', 'global'])

// An identifier that names a property or a declaration rather than reading a global.
const declares = (node, parent) =>
  (parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) ||
  (['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent?.type) && parent.key === node && !parent.computed) ||
  parent?.type === 'TSPropertySignature' ||
  parent?.type === 'TSMethodSignature' ||
  parent?.type === 'FunctionDeclaration' ||
  parent?.type === 'VariableDeclarator'

function checkImport(file, specifier, eager) {
  if (specifier.startsWith('node:')) {
    errors.push(`${file}: game code imports Node built-in "${specifier}"`)
    return
  }
  const pkgMatch = /^(@[^/]+\/[^/]+|[^./][^/]*)/.exec(specifier)
  if (pkgMatch) {
    const dep = pkgMatch[1]
    if (!declaredPackages.has(dep)) {
      errors.push(`${file}: imports undeclared package "${specifier}"`)
    }
    return
  }

  const clean = specifier.split('?')[0]
  if (clean.endsWith('.css')) return

  const rawTarget = normalize(join(dirname(file), clean)).replaceAll('\\', '/')
  if (!inside('src', rawTarget)) {
    errors.push(`${file}: escapes src/ via "${specifier}"`)
    return
  }

  const resolved = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((s) => rawTarget + s)
    .find((p) => existsSync(p) && statSync(p).isFile())

  if (!resolved) {
    errors.push(`${file}: unresolved import "${specifier}"`)
    return
  }

  if (resolved === 'src/main.ts') {
    errors.push(`${file} -> ${resolved}: reverses application entry boundary`)
  }
  if (resolved === 'src/live.ts' && file !== 'src/main.ts') {
    errors.push(`${file} -> ${resolved}: only src/main.ts may import live dev bridge`)
  }

  const fromMod = moduleOf(file)
  const toMod = moduleOf(resolved)
  if (headlessModules.has(fromMod) && (toMod === 'render' || toMod === 'ui')) {
    errors.push(`${file} -> ${resolved}: simulation/career module must not depend on ${toMod}/`)
  }
  if (fromMod === 'render' && (toMod === 'career' || toMod === 'ui')) {
    errors.push(`${file} -> ${resolved}: renderer must not pull in ${toMod}/`)
  }

  if (eager) runtimeGraph.get(file).add(resolved)
}

for (const file of srcFiles) {
  runtimeGraph.set(file, new Set())
  const code = readFileSync(file, 'utf8')
  const parsed = parseSync(file, code)
  if (parsed.errors?.length) {
    errors.push(`${file}: parse error: ${parsed.errors[0].message}`)
    continue
  }

  walk(parsed.program, null, (node, parent) => {
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.source?.value
    ) {
      checkImport(file, node.source.value, isValueImport(node))
    }

    if (
      node.type === 'NewExpression' &&
      node.callee?.type === 'Identifier' &&
      node.callee.name === 'URL' &&
      node.arguments?.length >= 2 &&
      node.arguments[0]?.type === 'Literal' &&
      typeof node.arguments[0].value === 'string' &&
      node.arguments[1]?.type === 'MemberExpression' &&
      node.arguments[1].object?.type === 'MetaProperty' &&
      node.arguments[1].property?.name === 'url'
    ) {
      checkImport(file, node.arguments[0].value, false)
    }

    if (
      !storageAllowed.has(file) &&
      !file.startsWith('src/record/') &&
      node.type === 'Identifier' &&
      browserStores.has(node.name) &&
      !declares(node, parent)
    ) {
      errors.push(`${file}: direct browser storage access "${node.name}" outside save/live`)
    }

    if (node.type === 'Identifier' && nodeGlobals.has(node.name) && !declares(node, parent)) {
      errors.push(`${file}: game code uses Node global "${node.name}"`)
    }
  })
}

for (const cycle of findCycles(runtimeGraph)) {
  errors.push(`Circular runtime dependency: ${cycle.join(' -> ')}`)
}

let checkedOwnership = 0
if (opts.base && opts.allow.length > 0) {
  const matchers = opts.allow.map(globToRegExp)
  const committed = execFileSync('git', ['diff', '--name-only', `${opts.base}..HEAD`], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
  const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).trim())
  const changed = [...new Set([...committed, ...dirty])]
  checkedOwnership = changed.length
  for (const file of changed) {
    if (!matchers.some((rx) => rx.test(file))) {
      errors.push(`Ownership violation: "${file}" is outside --allow (${opts.allow.join(', ')})`)
    }
  }
}

if (errors.length > 0) {
  console.error(`verify-boundaries: FAILED (${errors.length} issue${errors.length === 1 ? '' : 's'}):`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}

console.log(
  `verify-boundaries: OK (${srcFiles.length} modules checked, 0 cycles, 0 boundary violations` +
    (opts.base ? `, ${checkedOwnership} owned files verified against ${opts.base}` : '') +
    ')',
)
