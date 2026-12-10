import sharp from "sharp";

export const MAX_RECEIPT_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_RECEIPT_DIMENSION = 1600;
export const MAX_RECEIPT_INPUT_PIXELS = 25_000_000; // 25 MP (cegah decompression bomb)

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export class ReceiptImageError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ReceiptImageError";
    this.status = status;
  }
}

export interface PreprocessedReceiptImage {
  buffer: Buffer;
  mimeType: AllowedImageMimeType;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Mendeteksi tipe gambar sebenarnya dari magic bytes biner (bukan dari ekstensi atau header HTTP).
 */
export function detectImageMimeType(
  buffer: Buffer
): AllowedImageMimeType | null {
  if (buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Memvalidasi ukuran, tipe file sebenarnya (JPEG/PNG/WebP), memperbaiki
 * orientasi EXIF, dan mengecilkan resolusi gambar struk sebelum diproses AI.
 */
export async function validateAndPreprocessReceiptImage(
  input: Buffer,
  maxBytes = MAX_RECEIPT_IMAGE_BYTES
): Promise<PreprocessedReceiptImage> {
  if (input.length === 0) {
    throw new ReceiptImageError("File gambar kosong.", 400);
  }

  if (input.length > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new ReceiptImageError(
      `Ukuran gambar melebihi batas maksimal ${maxMb} MB.`,
      413
    );
  }

  const detectedMime = detectImageMimeType(input);
  if (!detectedMime) {
    throw new ReceiptImageError(
      "Format gambar tidak didukung. Gunakan file JPEG, PNG, atau WebP yang valid.",
      400
    );
  }

  try {
    const pipeline = sharp(input, {
      limitInputPixels: MAX_RECEIPT_INPUT_PIXELS,
    })
      .rotate()
      .resize({
        width: MAX_RECEIPT_DIMENSION,
        height: MAX_RECEIPT_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      });

    let outputBuffer: Buffer;
    if (detectedMime === "image/png") {
      outputBuffer = await pipeline.png({ compressionLevel: 8 }).toBuffer();
    } else if (detectedMime === "image/webp") {
      outputBuffer = await pipeline.webp({ quality: 85 }).toBuffer();
    } else {
      outputBuffer = await pipeline.jpeg({ quality: 85 }).toBuffer();
    }

    const meta = await sharp(outputBuffer).metadata();
    if (!meta.width || !meta.height) {
      throw new ReceiptImageError("Gagal membaca dimensi gambar struk.", 400);
    }

    return {
      buffer: outputBuffer,
      mimeType: detectedMime,
      width: meta.width,
      height: meta.height,
      sizeBytes: outputBuffer.length,
    };
  } catch (err) {
    if (err instanceof ReceiptImageError) {
      throw err;
    }
    throw new ReceiptImageError(
      "File gambar rusak atau tidak dapat diproses.",
      400
    );
  }
}
