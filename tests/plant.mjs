// Vite playtest. The development handle shortens the trip to a clear strip.
// All purchases, wiring, starting, fabrication and collection use the game controls.
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
await mkdir('artifacts', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args:
    process.env.ANGLE === 'vulkan'
      ? [
          '--use-angle=vulkan',
          '--enable-features=Vulkan',
          '--disable-vulkan-surface',
          '--enable-gpu',
          '--disable-gpu-watchdog',
          '--disable-gpu-compositing',
          '--ignore-gpu-blocklist',
        ]
      : [],
})
// CUSTOM=1 exercises editable shop equipment on the apron, fuelled from a can.
const custom = process.env.CUSTOM === '1'
const prefix = custom ? 'homebuilt-' : 'shop-'
const drill = custom ? /^Cedar drill №/ : /^Drill press №/
const baseline = process.env.BASELINE === '1'
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5177'
const errors = []
try {
  const p = await browser.newPage({ colorScheme: 'dark', viewport: { width: 1920, height: 1080 } })
  p.setDefaultTimeout(120000)
  p.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error' || /context lost/i.test(m.text())) errors.push(m.text().slice(0, 145))
  })
  const key = (k) => p.keyboard.press(k)
  const click = async (text) => {
    const button = p.locator('#options button').filter({ hasText: text }).first()
    if (!(await button.count()))
      throw Error('Missing ' + text + ' in ' + (await p.locator('#overlay').innerText()))
    await button.click()
  }
  // B or Escape climbs one page at a time. Leave the clipboard from wherever it is.
  const leave = async () => {
    while (await p.locator('#overlay').isVisible()) await key('Escape')
  }
  const shot = async (name) => {
    await p.evaluate(() => window.__gg.stage.waitFrames(2))
    await p.screenshot({ path: 'artifacts/' + prefix + name + '.png' })
    assert.equal(await p.evaluate(() => window.__gg.renderer.getContext().isContextLost()), false)
  }
  await p.goto(base + '/workshop.html')
  if (custom) {
    for (const [preset, name] of [
      ['Skid generator', 'Ridge set'],
      ['Belt drill', 'Cedar drill'],
    ]) {
      await p.selectOption('#drawing', preset)
      const source = preset === 'Skid generator'
      await p
        .locator('#list button')
        .filter({ hasText: source ? 'engine' : 'driven' })
        .first()
        .click()
      const param = p.getByLabel(source ? /Displacement/i : /Radius/i).first()
      await param.fill(source ? '170' : '0.06')
      await param.press('Tab')
      await p.click('#run')
      if (source) {
        const load = p.getByLabel(/Load bank/)
        await load.fill('950')
        await load.press('Tab')
      }
      await p.waitForFunction(() =>
        /[1-9]\d{3,} rpm · [1-9]\d{2,} W/.test(document.querySelector('#inspect').innerText),
      )
      console.log((await p.locator('#inspect').innerText()).split('LIVE PROBE')[0])
      await p.screenshot({ path: 'artifacts/' + prefix + (source ? 'generator' : 'drill') + '.png' })
      await p.click('#run')
      await p.click('#more')
      await p.fill('#save-name', name)
      await p.click('#save')
    }
  }
  await p.selectOption('#drawing', 'Bolted plates')
  await p.locator('#list button').first().click()
  await p.getByRole('button', { name: 'Drill', exact: true }).click()
  await p.locator('#plan svg').click()
  await p.getByLabel('X · mm', { exact: true }).fill('20')
  await p.getByRole('button', { name: 'Drill through', exact: true }).click()
  await p.click('#more')
  await p.fill('#save-name', 'Bearing plate')
  await p.click('#save')
  await p.goto(base)
  await p.waitForSelector('#loading', { state: 'hidden' })
  await p.click('#walk')
  // Orders are taken in the hangar. Stand on its floor in front of the workbench.
  const besideCub = await p.evaluate(() => {
    const { build, onFoot } = window.__gg
    const feet = onFoot.snapshot().feet
    const bench = build.plant.devices.get('hangar:bench').pose
    onFoot.restore({ ...onFoot.snapshot(), feet: [bench.x, bench.y + 0.12, bench.z + 2.5] })
    return feet
  })
  await key('o')
  for (const purchase of [
    'Workshop stock',
    'Folding workbench',
    ...(custom ? [] : ['Drill press', 'Generator']),
  ]) {
    await click('Order equipment')
    await click(purchase)
    await click('Order')
  }
  if (custom)
    for (const name of ['Cedar drill', 'Ridge set']) {
      await click('Build from drawings')
      await click(name)
      await click('Order as a packed kit')
      await click('Order')
    }
  console.log('ordered', await p.locator('#detail').innerText())
  await leave()
  // Stand-in for carrying each crate from the hangar floor to the Cub, and walking back beside it.
  await p.evaluate((feet) => {
    const { career, onFoot } = window.__gg
    const m = career.model()
    for (const c of Object.values(m.state.cargo))
      if (c.at === 'ground' && c.spec.id.startsWith('shop-') && m.load(c.spec.id) !== true)
        throw Error('No room for ' + c.spec.label)
    onFoot.restore({ ...onFoot.snapshot(), feet })
  }, besideCub)
  const location = await p.evaluate(
    ({ custom, perf }) => {
      const { build, plane, onFoot, career, stage } = window.__gg
      const z = plane.z - (custom || perf ? 48 : 105)
      let x = plane.x - 32
      for (const [tool, dx, dz] of [
        ['bench', 0, 0],
        ['drill', -1.8, 0.32],
        ['generator', 1.85, 1.05],
      ]) {
        const kit =
          custom &&
          tool !== 'bench' &&
          Object.values(career.model().state.cargo).find(
            (c) => c.spec.label === (tool === 'drill' ? 'Cedar drill' : 'Ridge set'),
          )
        const placed = build.place(kit ? 'packed:' + kit.spec.id : 'outfit:' + tool, { x: x + dx, z: z + dz })
        if (!placed.ok) throw Error(tool + ' ' + placed.reason)
      }
      const y = build.list()[0].pose.y
      const stock = Object.values(career.model().state.cargo).find((c) => c.spec.job === 'outfit:stock')
      career.model().unload(stock.spec.id, x + 2, z + 2.7)
      onFoot.restore({ ...onFoot.snapshot(), feet: [x, y + 0.12, z + 3.2], yaw: 0, pitch: -0.22 })
      stage.lock({
        hour: 13,
        preset: 'clear',
        scale: 0.8,
        fixedDt: 1 / 24,
        afterCamera(camera) {
          camera.position.set(x + 0.45, y + 1.53, z + 4.75)
          camera.lookAt(x, y + 0.78, z + 0.35)
          camera.updateMatrixWorld()
        },
      })
      return { x, y, z }
    },
    { custom, perf: !!process.env.PERF },
  )
  console.log('shop', location)
  async function sample(label) {
    for (const [width, height, scale] of [
      [1920, 1080, 0.8],
      [3456, 2160, 0.5],
    ]) {
      await p.setViewportSize({ width, height })
      const raw = await p.evaluate(
        async ({ x, y, z, scale }) => {
          const { stage } = window.__gg
          stage.lock({
            hour: 13,
            preset: 'clear',
            scale,
            fixedDt: 1 / 24,
            afterCamera(camera) {
              camera.position.set(x + 0.45, y + 1.53, z + 4.75)
              camera.lookAt(x, y + 0.78, z + 0.35)
              camera.updateMatrixWorld()
            },
          })
          await stage.waitFrames(18)
          stage.record(true)
          await stage.waitFrames(45)
          return stage.record(false)
        },
        { ...location, scale },
      )
      await writeFile('artifacts/' + prefix + label + '-' + width + '.json', JSON.stringify(raw))
      console.log(label, width, raw.calls, raw.tris, raw.cpuMs.length, raw.gpuMs.length)
      await shot(label + '-' + width)
    }
    await p.setViewportSize({ width: 1920, height: 1080 })
  }
  if (baseline) await sample('before')
  else {
    await key('o')
    await click('Build from drawings')
    await click('Bearing plate')
    assert.match(await p.locator('#detail').innerText(), /Connect Drill press/)
    await click('Power & machinery')
    await click(drill)
    await click('Connect Folding')
    await click('Back')
    await click('Power & machinery')
    await click(custom ? /^Ridge set №/ : /^Generator №/)
    await click('Connect Folding')
    await leave()
    // Pour a can into a dry homebuilt set, then start the generator at the set.
    await p.evaluate((custom) => {
      const { build, onFoot } = window.__gg
      const set = [...build.plant.devices.values()].find((s) => !s.fixed && s.tool === 'generator')
      if (custom) set.drive.fuelL = 4
      build.plant.command(onFoot.feet(), set.id, 'operate')
    }, custom)
    await p.evaluate(() => window.__gg.stage.waitFrames(35))
    await shot('wired')
    if (process.env.PERF) await sample('powered')
    await key('o')
    await click('Build from drawings')
    await click('Bearing plate')
    await click('Start at Folding')
    await p.waitForFunction(() =>
      [...window.__gg.build.plant.devices.values()].some(
        (s) =>
          !s.fixed &&
          s.tool === 'drill' &&
          s.drive.rpm > 800 &&
          window.__gg.build.plant.readings.get(s.id)?.load,
      ),
    )
    await shot('machining')
    await key('o')
    await click('Power & machinery')
    await click(drill)
    const details = await p.locator('#detail').innerText()
    console.log(details)
    assert.match(details, /^Working/)
    assert.doesNotMatch(details, /rpm|breaker heat|lead loss/)
    await shot('cut')
    await leave()
    await p.waitForFunction(() =>
      Object.values(window.__gg.career.model().state.cargo).some((c) => c.spec.job === 'outfit:kit'),
    )
    await shot('done')
    await key('o')
    await click('Set up equipment')
    await click('Bearing plate')
    await key('Enter')
    const result = await p.evaluate(() => ({
      cargo: Object.values(window.__gg.career.model().state.cargo).map((c) => [c.spec.job, c.spec.kg]),
      builds: window.__gg.build.list().map((v) => v.name),
      fuel: [...window.__gg.build.plant.devices.values()].find((s) => s.tool === 'generator').drive.fuelL,
    }))
    console.log(result)
    assert.deepEqual(result.cargo, [['outfit:stock', 24]])
    assert.ok(result.builds.includes('Bearing plate'))
    assert.ok(result.fuel > 0 && result.fuel < (custom ? 4 : 2))
  }
  assert.deepEqual(errors, [])
  console.log('Shop passed')
} finally {
  await browser.close()
}
