import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const exec = promisify(execFile)

// Exercise the actual supervisor and loopback server with two simulated
// render nodes and a browser stand-in. Never use the player's profile.
it.skipIf(process.platform !== 'linux')('keeps a stable game origin and uses Chrome presentation on hybrid X11', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'gg-launch-'))
  const launcher = join(temp, 'launcher', 'gravel-and-gasoline')
  const browser = join(temp, 'browser.mjs')
  const listener = createServer((_request, res) => res.end('another service'))
  try {
    for (const folder of ['launcher', 'dist/assets', 'dist/worldsim', 'renderD128/device', 'renderD129/device']) {
      await mkdir(join(temp, folder), { recursive: true })
    }
    await writeFile(join(temp, 'renderD128/device/vendor'), '0x8086')
    await writeFile(join(temp, 'renderD129/device/vendor'), '0x10de')
    const source = await readFile(new URL('../launcher/gravel-and-gasoline', import.meta.url), 'utf8')
    await writeFile(launcher, source.replace('/sys/class/drm/renderD*', '"$TEST_ROOT"/renderD*'), { mode: 0o700 })
    await copyFile(new URL('../launcher/serve.mjs', import.meta.url), join(temp, 'launcher/serve.mjs'))
    for (const path of ['index.html', 'assets/main-abc123.js', 'worldsim/field.bin']) {
      await writeFile(join(temp, 'dist', path), path)
    }
    await writeFile(join(temp, 'hyprctl'), '#!/bin/sh\necho \'[{"focused":true,"scale":1.6}]\'\n', { mode: 0o700 })
    await writeFile(browser, `#!/usr/bin/env node
      const args = process.argv.slice(2)
      const url = args.find(a => a.startsWith('--app=')).slice(6)
      const read = async p => (await fetch(new URL(p, url))).headers.get('cache-control')
      const response = await fetch(url)
      console.log(JSON.stringify({ args, page: await response.text(),
        opener: response.headers.get('cross-origin-opener-policy'),
        embedder: response.headers.get('cross-origin-embedder-policy'),
        field: await read('/worldsim/field.bin'), bundle: await read('/assets/main-abc123.js') }))
    `, { mode: 0o700 })
    await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
    const port = listener.address().port
    const run = () => exec(launcher, ['--query', 'perf'], { timeout: 5000, env: {
      PATH: temp + ':' + process.env.PATH, DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-1',
      HOME: temp, TEST_ROOT: temp, GG_CHROME: browser, GG_PORT: String(port),
    } })
    await expect(run()).rejects.toThrow(/failed to start local server/)
    await new Promise(resolve => listener.close(resolve))
    for (let i = 0; i < 2; ++i) {
      const { page, args, field, bundle, opener, embedder } = JSON.parse((await run()).stdout)
      expect(page).toBe('index.html')
      expect(opener).toBe('same-origin')
      expect(embedder).toBe('require-corp')
      expect(args).toContain('--app=http://127.0.0.1:' + port + '/?perf')
      expect(args).toContain('--ozone-platform=x11')
      expect(args).toContain('--force-device-scale-factor=1.6')
      expect(args).toContain('--start-fullscreen')
      expect(args).not.toContain('--use-angle=vulkan')
      expect(args).not.toContain('--use-gl=angle')
      expect(field).toBe('no-cache')
      expect(bundle).toContain('immutable')
    }
  } finally {
    if (listener.listening) listener.close()
    await rm(temp, { recursive: true, force: true })
  }
}, 15000)
