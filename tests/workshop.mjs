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
          '--ignore-gpu-blocklist',
        ]
      : ['--enable-unsafe-swiftshader'],
})
try {
  const p = await browser.newPage({ colorScheme: 'dark', viewport: { width: 1280, height: 720 } })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  const choice = (k) => p.selectOption('#drawing', k)
  const pick = (k) => p.locator('#list button').filter({ hasText: k }).first().click()
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const out = () => p.locator('#inspect output').first().innerText()
  await mkdir('artifacts', { recursive: true })
  const capture = async (name) => {
    await p.evaluate(async () => {
      await document.fonts.ready
      await new Promise(requestAnimationFrame)
    })
    await p.screenshot({ path: 'artifacts/' + name + '.png' })
  }
  await p.goto(new URL('/workshop.html', process.env.BASE_URL ?? 'http://127.0.0.1:5177').href)
  await p.waitForSelector('#list button')
  await capture('workshop')
  await pick('pack')
  await p.click('#run')
  await p.keyboard.down('w')
  await p.waitForFunction(() => parseFloat(document.querySelector('#inspect output')?.textContent) > 1)
  await p.keyboard.up('w')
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
  await p.locator('button').filter({ hasText: 'fastened' }).click()
  await click('+ Join ports')
  await p.getByLabel('From', { exact: true }).selectOption('hole-1')
  await p.getByLabel('Port', { exact: true }).selectOption('hole-2')
  await click('Make joint')
  assert.match(await p.innerText('#stats'), /1 JOINT/)
  await p.reload()
  await pick('plate-b')
  await p.click('#run')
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
  p.once('dialog', (d) => d.accept('Frame'))
  await click('Save module')
  await choice('Empty bench')
  await click('+ Parts')
  await pick('Frame')
  await click('Unpack')
  assert.equal(await p.locator('#list button').count(), 2)
  await p.reload()
  await p.waitForSelector('#list button')
  assert.equal(await p.locator('#list button').count(), 2)
  assert.deepEqual(errors, [])
  console.log('Workshop · drive, material, join, reload, load test and reusable kit passed')
} finally {
  await browser.close()
}
