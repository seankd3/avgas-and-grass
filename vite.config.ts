import { defineConfig } from 'vitest/config'
import { live } from './live/plugin.ts'

export default defineConfig({
  build: { rolldownOptions: { input: ['index.html', 'workshop.html'] } },
  plugins: [live()],
  worker: { format: 'es' },
  test: { setupFiles: ['tests/land.setup.ts'] },
  server: { watch: { ignored: ['**/.live/**', '**/artifacts/**'] } },
  // Pre-bundle three's add-ons so a new import mid-session doesn't trigger a full page reload.
  optimizeDeps: { include: ['three/addons/**/*.js'] },
})
