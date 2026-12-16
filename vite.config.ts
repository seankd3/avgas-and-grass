import { defineConfig } from 'vite'
import { live } from './live/plugin.ts'

export default defineConfig({
  build: { rolldownOptions: { input: ['index.html', 'workshop.html'] } },
  plugins: [live()],
  worker: { format: 'es' },
  server: { watch: { ignored: ['**/.live/**', '**/artifacts/**'] } },
  // Pre-bundle three's add-ons so a new import mid-session doesn't trigger a full page reload.
  optimizeDeps: { include: ['three/addons/**/*.js'] },
})
