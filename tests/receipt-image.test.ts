import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  detectImageMimeType,
  MAX_RECEIPT_DIMENSION,
  ReceiptImageError,
  validateAndPreprocessReceiptImage,
} from "@/lib/receipt/image";

describe("receipt image validation & preprocessing", () => {
  it("detects real JPEG, PNG, and WebP magic bytes and rejects spoofed files", async () => {
    const jpeg = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#ffffff" },
    })
      .jpeg()
      .toBuffer();
    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const webp = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#ffffff" },
    })
      .webp()
      .toBuffer();

    expect(detectImageMimeType(jpeg)).toBe("image/jpeg");
    expect(detectImageMimeType(png)).toBe("image/png");
    expect(detectImageMimeType(webp)).toBe("image/webp");

    const fakeFile = Buffer.from("%PDF-1.4 fake image content");
    expect(detectImageMimeType(fakeFile)).toBeNull();
    await expect(validateAndPreprocessReceiptImage(fakeFile)).rejects.toThrow(
      ReceiptImageError
    );
  });

  it("rejects empty files and files exceeding max byte size", async () => {
    await expect(
      validateAndPreprocessReceiptImage(Buffer.alloc(0))
    ).rejects.toMatchObject({ status: 400 });

    const jpeg = await sharp({
      create: { width: 50, height: 50, channels: 3, background: "#ffffff" },
    })
      .jpeg()
      .toBuffer();

    await expect(
      validateAndPreprocessReceiptImage(jpeg, 100)
    ).rejects.toMatchObject({ status: 413 });
  });

  it("resizes large images to MAX_RECEIPT_DIMENSION while preserving aspect ratio", async () => {
    const largePng = await sharp({
      create: { width: 3200, height: 1600, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();

    const result = await validateAndPreprocessReceiptImage(largePng);
    expect(result.mimeType).toBe("image/png");
    expect(result.width).toBe(MAX_RECEIPT_DIMENSION);
    expect(result.height).toBe(800);
  });

  it("auto-orients EXIF rotated images", async () => {
    // 200x100 image with EXIF orientation 6 (90 deg CW -> becomes 100x200)
    const rotatedJpeg = await sharp({
      create: { width: 200, height: 100, channels: 3, background: "#ffffff" },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const result = await validateAndPreprocessReceiptImage(rotatedJpeg);
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.width).toBe(100);
    expect(result.height).toBe(200);
  });
});
