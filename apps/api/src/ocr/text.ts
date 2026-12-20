import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * Teksti i një dokumenti, pa shërbime të jashtme: PDF-ja me shtresë teksti lexohet drejtpërdrejt; PDF-ja e skanuar
 * (vetëm figurë) vizatohet si imazh dhe kalon në OCR; fotot (JPG/PNG/WebP) kalojnë në OCR me Tesseract (shqip + anglisht).
 */
const req = createRequire(__filename);
const MAX_PAGES = 3;

type Worker = { recognize(img: Buffer): Promise<{ data: { text: string; confidence: number } }>; terminate(): Promise<unknown> };
let worker: Promise<Worker> | null = null;
let idle: NodeJS.Timeout | null = null;

/** Një punëtor Tesseract për gjithë procesin; mbyllet pas 5 minutash pa punë (lirohet memoria). */
async function ocrWorker(): Promise<Worker> {
  if (!worker) {
    const T = req('tesseract.js') as { createWorker(langs: string[], oem: number, opts: object): Promise<Worker> };
    // Të dhënat e gjuhëve vijnë nga paketat npm: pa shkarkim nga interneti
    const langPath = path.join(path.dirname(req.resolve('@tesseract.js-data/sqi/package.json')), '4.0.0_best_int');
    const engPath = path.join(path.dirname(req.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
    worker = (async () => {
      const fs = await import('node:fs/promises');
      // Tesseract kërkon një dosje për të dyja gjuhët: kopje në dosjen e përkohshme të procesit
      const os = await import('node:os');
      const dir = path.join(os.tmpdir(), 'kontabilist-tessdata');
      await fs.mkdir(dir, { recursive: true });
      for (const [p, f] of [[langPath, 'sqi.traineddata.gz'], [engPath, 'eng.traineddata.gz']] as const) {
        const to = path.join(dir, f);
        if (!(await fs.stat(to).catch(() => null))) await fs.copyFile(path.join(p, f), to);
      }
      return T.createWorker(['sqi', 'eng'], 1, { langPath: dir, cacheMethod: 'none', gzip: true });
    })();
    worker.catch(() => { worker = null; });
  }
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { const w = worker; worker = null; void w?.then((x) => x.terminate()); }, 5 * 60_000);
  idle.unref();
  return worker;
}

export async function ocrImage(img: Buffer) {
  const w = await ocrWorker();
  const r = await w.recognize(img);
  return { text: r.data.text, confidence: r.data.confidence };
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
const pdfjs = (): Promise<PdfJs> => import('pdfjs-dist/legacy/build/pdf.mjs');

export type ExtractedText = { text: string; source: 'pdf-text' | 'pdf-ocr' | 'image-ocr'; pages: number; confidence?: number; truncated?: boolean };

export async function extractText(buffer: Buffer, mime: string, scanScale = 2): Promise<ExtractedText> {
  if (mime.startsWith('image/')) {
    const r = await ocrImage(buffer);
    return { text: r.text, source: 'image-ocr', pages: 1, confidence: r.confidence };
  }
  if (mime !== 'application/pdf') throw new Error('Lexohen vetëm PDF-të dhe fotot');
  const { getDocument } = await pdfjs();
  const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages = Math.min(doc.numPages, MAX_PAGES);
    let text = '';
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const c = await page.getTextContent();
      // Rreshtat sipas pozicionit vertikal: elementet me të njëjtin y bashkohen në një rresht
      const rows = new Map<number, { x: number; s: string }[]>();
      for (const it of c.items as { str: string; transform: number[] }[]) {
        if (!it.str?.trim()) continue;
        const y = Math.round(it.transform[5] / 3) * 3;
        const row = rows.get(y) ?? [];
        row.push({ x: it.transform[4], s: it.str });
        rows.set(y, row);
      }
      text += [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => r.sort((a, b) => a.x - b.x).map((x) => x.s).join(' ')).join('\n') + '\n';
    }
    if (text.replace(/\s/g, '').length >= 40) return { text, source: 'pdf-text', pages, truncated: pages < doc.numPages };
    // Kufizo madhësinë e figurës kur rritet rezolucioni për barkodet dhe çmimet.
    const { createCanvas } = req('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
    let ocr = '';
    let conf = 0;
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(scanScale, Math.sqrt(6_000_000 / (base.width * base.height))) });
      const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.render({ canvas: canvas as any, canvasContext: canvas.getContext('2d') as any, viewport: vp }).promise;
      const r = await ocrImage(canvas.toBuffer('image/png'));
      ocr += r.text + '\n';
      conf += r.confidence;
    }
    return { text: ocr, source: 'pdf-ocr', pages, confidence: conf / pages, truncated: pages < doc.numPages };
  } finally {
    await task.destroy();
  }
}
