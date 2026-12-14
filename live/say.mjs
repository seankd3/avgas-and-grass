#!/usr/bin/env node
// Update the crew radio panel in the running live game.
//   node live/say.mjs working "Making the stall horn louder"
//   node live/say.mjs done "Louder stall horn"
//   node live/say.mjs idle
const [what, ...words] = process.argv.slice(2)
const text = words.join(' ').trim()
const update = { working: { working: text }, done: { done: text }, idle: { working: '' } }[what]
if (!update || (what !== 'idle' && !text)) {
  console.error('usage: say.mjs working|done TEXT, or say.mjs idle')
  process.exit(2)
}
const base = process.env.LIVE_URL ?? 'http://127.0.0.1:5178'
const res = await fetch(base + '/__live/status', { method: 'POST', body: JSON.stringify(update) })
if (!res.ok) {
  console.error('live server replied ' + res.status)
  process.exit(1)
}
