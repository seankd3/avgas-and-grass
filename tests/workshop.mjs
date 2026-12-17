// Use a running Vite dev or preview server. All storage is in an isolated browser context.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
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
      : ['--enable-unsafe-swiftshader'],
})
try {
  const p = await browser.newPage({ colorScheme: 'dark', viewport: { width: 1280, height: 720 } })
  const errors = []
  p.on('console', (m) => {
    if (m.type() === 'error' || /context lost/i.test(m.text())) errors.push(m.text().slice(0, 500))
  })
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  const choice = (k) => p.selectOption('#drawing', k)
  const pick = (k) => p.locator('#list button').filter({ hasText: k }).first().click()
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const out = () => p.locator('#inspect output').first().innerText()
  // Tucked-away sections stay as the viewer left them: open one only if it is shut.
  const unfold = async (name) => {
    const section = p.locator('#inspect details').filter({ has: p.locator('summary', { hasText: name }) }).first()
    if (!(await section.evaluate((d) => d.open))) await section.locator('summary').first().click()
  }
  await mkdir('artifacts', { recursive: true })
  const capture = async (name) => {
    await p.evaluate(async () => {
      await document.fonts.ready
      await new Promise(requestAnimationFrame)
    })
    const png = await p.screenshot({ path: 'artifacts/' + name + '.png' })
    assert.ok(png.length > 32000, name + ' appears blank')
    assert.equal(
      await p.evaluate(() => document.querySelector('#scene canvas').getContext('webgl2').isContextLost()),
      false,
    )
  }
  await p.goto(new URL('/workshop.html', process.env.BASE_URL ?? 'http://127.0.0.1:5177').href)
  await p.waitForSelector('#list button')
  await capture('workshop')
  // Nothing selected: no inspector, only the machine.
  assert.equal(await p.locator('#inspect').isVisible(), false)
  assert.ok(
    await p
      .locator('#tools button')
      .evaluateAll((buttons) => buttons.every((b) => b.scrollWidth <= b.clientWidth)),
  )
  await pick('pack')
  assert.ok(await p.locator('#inspect').isVisible())
  await p.click('#run')
  await p.keyboard.down('w')
  await p.waitForFunction(() => parseFloat(document.querySelector('#inspect output')?.textContent) > 1)
  await p.keyboard.up('w')
  await click('Pause')
  await pick('front-right')
  await click('Fit')
  await p.keyboard.press('f')
  await pick('pack')
  await p.locator('#scene canvas').click()
  assert.match(await p.innerText('#list .chosen'), /front-right/)
  await capture('workshop-focus')
  assert.match(await out(), /[1-9][\d.]* m travelled/)
  await p.click('#run')
  await choice('Bolted plates')
  await pick('plate-a')
  const mat = p.getByLabel('Material', { exact: true })
  assert.equal(await mat.inputValue(), 'al-6061-t6')
  await mat.selectOption('steel-4130')
  assert.match(await p.innerText('#stats'), /0\.42 kg|0\.43 kg/)
  await p.click('#undo')
  await pick('plate-b')
  await p.getByRole('button', { name: 'Disconnect plate-a · hole-2' }).click()
  assert.match(await p.innerText('#stats'), /0 JOINTS/)
  await p.click('#undo')
  assert.match(await p.innerText('#stats'), /1 JOINT/)
  await p.reload()
  await pick('plate-b')
  await p.click('#run')
  await unfold('Static pull test')
  await click('Apply load')
  assert.match(await p.innerText('#inspect'), /N shear/)
  await capture('workshop-pull')
  await p.click('#run')
  await choice('Empty bench')
  await click('+ Parts')
  await pick('square tube')
  await click('Duplicate')
  await p
    .locator('#list button')
    .first()
    .click({ modifiers: ['Shift'] })
  await click('Pack assembly')
  await p.getByLabel('Save module name').fill('Frame')
  await click('Save module')
  await choice('Empty bench')
  await click('+ Parts')
  await pick('Frame')
  await click('Unpack')
  assert.equal(await p.locator('#list button').count(), 2)
  await p.reload()
  await p.waitForSelector('#list button')
  assert.equal(await p.locator('#list button').count(), 2)
  await pick('square-tube')
  await click('Saw')
  await click('Cut stock')
  assert.equal(await p.getByLabel('Length · m', { exact: true }).inputValue(), '0.5')
  await choice('Bolted plates')
  await pick('plate-a')
  await p.getByLabel('Torque · N·m').fill('13')
  await p.keyboard.press('Tab')
  assert.equal(await p.getByLabel('Torque · N·m').inputValue(), '13')
  await click('Drill')
  await p.locator('#plan svg').click()
  await p.getByLabel('X · mm', { exact: true }).fill('20')
  await capture('workshop-drill')
  await click('Drill through')
  await p.reload()
  assert.ok(await p.evaluate(() => Object.values(localStorage).some((v) => v.includes('[[20,'))))
  await choice('Cargo rack')
  await pick('bar-front')
  const torques = p.getByLabel('Torque · N·m')
  const initial = Number(await torques.first().inputValue())
  await torques.first().fill(String(initial + 2))
  await p.keyboard.press('Tab')
  assert.equal(Number(await torques.first().inputValue()), initial + 2)
  assert.equal(Number(await torques.nth(1).inputValue()), initial)
  await choice('Lift truck')
  await p.click('#run')
  await p.keyboard.down('e')
  await p.waitForFunction(() => parseFloat(document.querySelector('#inspect output')?.textContent) > 3)
  await p.keyboard.up('e')
  assert.ok(Number((await out()).match(/(\d+) mm/)[1]) > 200)
  await capture('workshop-lift')
  await p.click('#run')
  for (const name of ['Trail buggy', 'Lake skimmer', 'Survey glider', 'Bush trailer']) {
    await choice(name)
    if (name === 'Trail buggy') {
      await pick('rail1')
      await click('Saw')
      await p.getByLabel('Keep · mm').fill('1980')
      await click('Cut stock')
      await p.evaluate(() => {
        document.querySelector('#valley').click()
        document.querySelector('#run').click()
      })
    }
    if (name === 'Bush trailer') {
      await p.locator('#list button').first().click()
      await p.keyboard.press('Control+a')
      await click('Pack assembly')
      await unfold('Position')
      await p.getByLabel('X', { exact: true }).fill('10')
      await p.keyboard.press('Tab')
    }
    const before = await p.innerText('#stats')
    await p.click('#valley')
    await p.waitForFunction(() => document.querySelector('#run').textContent.includes('Stop'), undefined, {
      timeout: 90000,
    })
    await p.keyboard.press('h')
    await p.keyboard.down('w')
    await p.waitForFunction(
      () => parseFloat(document.querySelector('#inspect output')?.textContent) > 3,
      undefined,
      { timeout: 90000 },
    )
    if (name === 'Bush trailer') {
      await p.keyboard.down('d')
      await p.waitForFunction(() => parseFloat(document.querySelector('#inspect output')?.textContent) > 4)
      await p.keyboard.up('d')
    }
    await p.keyboard.up('w')
    assert.ok(parseFloat((await p.textContent('#gauges')).split('\n')[1]) > 1)
    console.log(name, await p.textContent('#gauges'))
    await capture('workshop-' + name.split(' ')[0])
    await p.keyboard.press('Escape')
    assert.equal(await p.innerText('#stats'), before)
    if (name === 'Trail buggy') {
      await pick('rail1')
      assert.equal(await p.getByLabel('Length · m', { exact: true }).inputValue(), '1.98')
    }
  }
  await capture('workshop-return')
  assert.deepEqual(errors, [])
  console.log('Workshop · drawings, tools, bench, hydraulics and field runs passed')
} finally {
  await browser.close()
}
