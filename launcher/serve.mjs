#!/usr/bin/env node
// Minimal zero-dependency loopback static file server for standalone Gravel & Gasoline play.
// Prints the bound origin URL to stdout once ready and shuts down cleanly on SIGTERM/SIGINT.

import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

const distDir = resolve(process.argv[2] ?? join(import.meta.dirname, '..', 'dist'))
const port = Number(process.argv[3] ?? 0)

if (!existsSync(join(distDir, 'index.html'))) {
  console.error(`dist/index.html not found in ${distDir}. Run "npm run build" first.`)
  process.exit(1)
}

const server = createServer((req, res) => {
  const rawPath = (req.url ?? '/').split('?')[0]
  let safePath
  try {
    safePath = normalize(decodeURIComponent(rawPath))
    if (safePath.includes('\0')) throw new Error('Invalid path')
  } catch {
    res.writeHead(400).end('Bad request')
    return
  }
  let filePath = join(distDir, safePath === '/' ? 'index.html' : safePath)
  if (!filePath.startsWith(distDir + '/')) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404)
    res.end('Not found')
    return
  }
  const ext = extname(filePath).toLowerCase()
  res.writeHead(200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    // The local game and its workers share one decoded, read-only survey.
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    // Only bundled files have a content hash. World data and textures
    // retain their names between builds and must be revalidated.
    'Cache-Control': safePath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  createReadStream(filePath).pipe(res)
})

server.listen(port, '127.0.0.1', () => {
  const addr = server.address()
  const actualPort = typeof addr === 'object' && addr ? addr.port : port
  process.stdout.write(`http://127.0.0.1:${actualPort}/\n`)
})

const shutdown = () => {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 500).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
