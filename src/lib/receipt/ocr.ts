import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { MAX_RECEIPT_INPUT_PIXELS } from "@/lib/receipt/image";

export interface OcrResult {
  text: string;
  confidence: number;
  ocrLatencyMs: number;
}

export interface RunReceiptOcrOptions {
  langs?: string;
  cachePath?: string;
}

/**
 * Pra-pemrosesan gambar struk sebelum OCR:
 * - auto-rotasi dari EXIF
 * - konversi grayscale
 * - normalisasi kontras agar teks pudar/gelap lebih terbaca
 * - penajaman ringan dan output PNG lossless
 */
export async function preprocessImageForOcr(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer, { limitInputPixels: MAX_RECEIPT_INPUT_PIXELS })
    .rotate()
    .grayscale()
    .normalize()
    .sharpen()
    .toColourspace("b-w")
    .png()
    .toBuffer();
}

function getDefaultTessdataCachePath(): string {
  const baseDir = process.env.DATA_DIR ?? "./data";
  return resolve(process.cwd(), baseDir, "tessdata");
}

/**
 * Menjalankan OCR lokal pada gambar struk menggunakan tesseract.js (bahasa Indonesia + Inggris).
 * Tidak pernah mencatat isi teks hasil OCR ke log demi menjaga privasi data keuangan.
 */
export async function runReceiptOcr(
  buffer: Buffer,
  options: RunReceiptOcrOptions = {}
): Promise<OcrResult> {
  const startedAt = Date.now();
  const langs = options.langs ?? "ind+eng";
  const cachePath = options.cachePath ?? getDefaultTessdataCachePath();
  mkdirSync(cachePath, { recursive: true });

  const preprocessed = await preprocessImageForOcr(buffer);
  const { createWorker } = await import("tesseract.js");

  const worker = await createWorker(langs, undefined, {
    cachePath,
  });

  try {
    const result = await worker.recognize(preprocessed);
    return {
      text: result.data.text.trim(),
      confidence: result.data.confidence,
      ocrLatencyMs: Date.now() - startedAt,
    };
  } finally {
    await worker.terminate();
  }
}
