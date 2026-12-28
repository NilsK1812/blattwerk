// The form for older browsers: with Tauri the page runs in the one of the system, and that can be some years behind.
import { getDocument, GlobalWorkerOptions, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = worker
/** pdf.js takes the bytes away. */
export const openPdf = (data: Uint8Array, by?: PDFWorker) => getDocument({ data, worker: by, wasmUrl: new URL('pdf/wasm/', document.baseURI).href, standardFontDataUrl: new URL('pdf/fonts/', document.baseURI).href })

/** Twice as wide as a card, for sharp screens. */
const WIDE = 640
/** How high a card is for its width. */
const HIGH = 297 / 210
let one: PDFWorker | undefined
/** The first page as a small picture. Of slides as many as fit below each other. */
export async function firstPages(data: Uint8Array): Promise<string[]> {
  const task = openPdf(data, one ??= new PDFWorker()), out: string[] = []
  try {
    const doc = await task.promise
    for (let n = 1, high = 0; n <= doc.numPages && high < HIGH; n++) {
      const page = await doc.getPage(n), { width, height } = page.getViewport({ scale: 1 })
      if (n > 1 && width <= height) break
      const canvas = document.createElement('canvas')
      canvas.width = WIDE; canvas.height = Math.ceil(WIDE * Math.min(height / width, HIGH))
      await page.render({ canvas, viewport: page.getViewport({ scale: WIDE / width }) }).promise
      out.push(canvas.toDataURL())
      high += width > height ? height / width : HIGH
    }
  } finally { void task.destroy() }
  return out
}
