import { build, defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { offlineStudio } from './build/offline.js'
// The pinned graph (including Tidal's two WASMs) needs to load in an
// opaque-origin worker, without any imports back into the host origin.
function isolatedLanguage() {
  const id = 'virtual:strudel-language'
  return {
    name: 'strudel-language',
    resolveId(name) { if (name === id) return '\0' + id },
    async load(name) {
      if (name !== '\0' + id) return
      const [result] = await build({
        configFile:false, logLevel:'error',
        build:{
          write:false, target:'es2022',
          lib:{entry:'src/strudel/worker.js', formats:['es'], fileName:'language'},
          rollupOptions:{output:{inlineDynamicImports:true}},
        },
      })
      const chunk = result.output.find(x=>x.isEntry)
      for (const file of Object.keys(chunk.modules)) if (file.startsWith('/')) this.addWatchFile(file)
      return 'export default ' + JSON.stringify(chunk.code)
    },
  }
}

export default defineConfig({
  plugins: [react(), isolatedLanguage(), offlineStudio()],
  base: './',
  optimizeDeps: {
    // The isolated worker normally loads as a bundled string. Scan its
    // imports up front so direct score queries don't reload a running set.
    entries: ['index.html', 'src/strudel/worker.js'],
    include: [
      '@csound/browser',
      'paho-mqtt',
      'pinned-acorn',
      '@strudel/core',
      '@strudel/mini',
      '@strudel/transpiler',
      '@breezystack/lamejs',
    ],
  },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
})
