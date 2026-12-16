// Run against the production build or Vite in a fresh browser context.
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
await mkdir('artifacts', { recursive: true })
const b = await chromium.launch({
  executablePath: process.env.CHROME,
  args: [
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
    '--enable-gpu',
    '--disable-gpu-watchdog',
    '--disable-gpu-compositing',
    '--ignore-gpu-blocklist',
  ],
})
const prefix = process.env.SHOTS || 'outpost'
try {
  const p = await b.newPage({ colorScheme: 'dark', viewport: { width: 1920, height: 1080 } })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error' || /context lost/i.test(m.text())) errors.push(m.text().slice(0, 180))
  })
  const shot = async (k) => {
    await p.evaluate(async () => {
      await document.fonts.ready
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
    })
    const out = await p.screenshot({ path: 'artifacts/' + prefix + '-' + k + '.png' })
    console.log(k, out.length)
    assert.equal(
      await p.evaluate(() => document.querySelector('canvas').getContext('webgl2').isContextLost()),
      false,
    )
  }
  const url = process.env.BASE_URL ?? 'http://127.0.0.1:5177'
  const key = (k) => p.keyboard.press(k)
  const click = (name) =>
    p.locator('#options button').filter({ hasText: name }).first().click({ timeout: 7000 })
  const career = () => p.evaluate(() => JSON.parse(localStorage.getItem('gg-career')))
  const print = async () => console.log(await p.locator('#detail').innerText())
  await p.goto(new URL('/workshop.html', url).href)
  await p.selectOption('#drawing', 'Bolted plates')
  p.once('dialog', (d) => d.accept('Lake bracket'))
  await p.click('#save')
  await shot('drawing')
  const action = (name) => p.getByRole('button', { name, exact: true }).click()
  await p.locator('#list button').first().click()
  await action('Repeat')
  await action('Make row')
  assert.equal(await p.locator('#list button').count(), 4)
  await p.click('#undo')
  await p.locator('#list button').first().click()
  await action('Mirror')
  await p.getByLabel('Plane · mm', { exact: true }).fill('150')
  await action('Mirror selection')
  assert.equal(await p.locator('#list button').count(), 3)
  await p.click('#undo')
  assert.equal(await p.locator('#list button').count(), 2)
  await p.goto(url)
  await p.waitForSelector('#loading', { state: 'hidden', timeout: 95000 })
  await p.click('#walk')
  await key('o')
  await print()
  await shot('orders')
  await click('Order equipment')
  await shot('catalog')
  await click('Drill press')
  await click('Load into Cub')
  await print()
  assert.equal(Object.values((await career()).cargo).find((c) => c.spec.job === 'outfit:drill').at, 'aboard')
  await click('Build from drawings')
  await click('Lake bracket')
  await shot('quote')
  await click('Order as a packed kit')
  await click('Load into Cub')
  await click('Freight & outposts')
  await print()
  await shot('manifest')
  await key('Escape')
  // Follow the placement preview off the runway onto the apron. Host FPS varies.
  await key('v')
  await p.keyboard.down('a')
  await p.waitForFunction(
    () => document.querySelector('#aim-hint').textContent === 'Wood-stove shelter',
    undefined,
    { timeout: 90000 },
  )
  await p.keyboard.up('a')
  await key('v')
  await key('o')
  await print()
  await click('Order equipment')
  await click('Workshop stock')
  await click('Collect on ground')
  await click('Build from drawings')
  await click('Lake bracket')
  await click('Fabricate here')
  await key('Enter')
  assert.equal((await career()).builds.length, 1)
  assert.equal(Object.values((await career()).cargo).find((c) => c.spec.job === 'outfit:stock').spec.kg, 24)
  await key('v')
  await p.keyboard.down('a')
  await p.waitForTimeout(2000)
  await p.keyboard.up('a')
  await key('o')
  await click('Order equipment')
  await click('Folding workbench')
  await click('Collect on ground')
  await print()
  await click('Set up equipment')
  await click('Folding workbench')
  await shot('ghost')
  await key('Enter')
  await p.waitForTimeout(500)
  await shot('bench')
  console.log('tip', await p.locator('#aim-hint').textContent())
  const built = (await career()).builds.find((c) => c.blueprint === 'outfit:bench')
  assert.ok(built)
  await key('o')
  await click('Pack up a machine')
  await click('Folding workbench')
  assert.equal((await career()).builds.length, 1)
  await click('Set up equipment')
  await click('Folding workbench')
  await key('Enter')
  assert.equal((await career()).builds.length, 2)
  assert.deepEqual(errors, [])
  await p.reload({ timeout: 95000 })
  await p.waitForSelector('#loading', { state: 'hidden', timeout: 110000 })
  await p.click('#walk')
  await key('o')
  await click('Freight & outposts')
  const inventory = await p.locator('#detail').innerText()
  for (const label of [
    'Lake bracket · 1 kg',
    'Drill press · 21 kg',
    'Workshop stock · 24 kg',
    'Folding workbench',
  ])
    assert.ok(inventory.includes(label), inventory)
  await shot('reload')
  await print()
  assert.deepEqual(errors, [])
  await key('Escape')
  // Inject a repeatable failure through the development inspection handle.
  // Leaving via the title must save it even before the next machine tick or autosave.
  if (await p.evaluate(() => !!window.__gg)) {
    const placed = await p.evaluate(() => {
      const { build, plane } = window.__gg
      for (let dx = 28; dx < 82; dx += 4) {
        const attempt = build.place('winch', { x: plane.x - dx, z: plane.z })
        if (!attempt.ok) continue
        const m = build.machines.runtime(attempt.id)
        const i = m.model.elementOf.get('battery')
        m.state.chargeAh[i] = 3
        m.state.open[i] = 1
        m.state.failures.push({ part: 'battery', cause: 'Failed cell', t: 0 })
        return attempt.id
      }
    })
    assert.ok(placed)
    await key('Escape')
    await click('Main menu')
    await p.click('#workshop')
    await p.waitForURL('**/workshop.html')
    const fault = await p.evaluate(
      (id) =>
        JSON.parse(localStorage.getItem('gg-career')).builds.find((b) => b.id === id)?.electrical?.battery,
      placed,
    )
    console.log('workshop transition saved', fault)
    assert.deepEqual(fault, { ah: 3, open: true, cause: 'Failed cell' })
  }
  assert.deepEqual(errors, [])
  console.log('outpost passed')
} finally {
  await b.close()
}
