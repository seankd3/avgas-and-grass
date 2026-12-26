import { defineConfig } from 'vitest/config'
import { live } from './live/plugin.ts'

// Lets the page and its workers share one copy of the land (src/worldsim.ts).
// A host that serves the build should send them too.
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }

export default defineConfig({
  build: { rolldownOptions: { input: ['index.html', 'workshop.html'] } },
  plugins: [live()],
  worker: { format: 'es' },
  test: { setupFiles: ['tests/land.setup.ts'] },
  preview: { headers },
  server: { headers, watch: { ignored: ['**/.live/**', '**/artifacts/**'] } },
  // Pre-bundle three's add-ons so a new import mid-session doesn't trigger a full page reload.
  optimizeDeps: { include: ['three/addons/**/*.js'] },
})
