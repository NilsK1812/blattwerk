import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readdirSync, readFileSync } from 'node:fs'

/** What the PDF view needs besides its code: decoders for pictures and the standard letters. Browsers never load these. */
const pdfParts = {
  name: 'pdf-parts',
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: Uint8Array }) => void }) {
    for (const [from, to] of [['wasm', 'wasm'], ['standard_fonts', 'fonts']]) {
      const dir = `node_modules/pdfjs-dist/${from}`
      for (const f of readdirSync(dir)) if (!/quickjs/i.test(f)) this.emitFile({ type: 'asset', fileName: `pdf/${to}/${f}`, source: readFileSync(`${dir}/${f}`) })
    }
  },
}

export default defineConfig({
  base: './',
  plugins: [react(), pdfParts],
  build: { chunkSizeWarningLimit: 900 },
})
