import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import {
  type AllowedImageMimeType,
  validateAndPreprocessReceiptImage,
} from "@/lib/receipt/image";

const MIME_TO_EXT: Record<AllowedImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const EXT_TO_MIME: Record<string, AllowedImageMimeType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export function getReceiptsDir(): string {
  const dataDir = process.env.DATA_DIR?.trim() || "./data";
  return resolve(process.cwd(), dataDir, "receipts");
}

function resolveSafeReceiptPath(relativePath: string): string {
  const baseDir = getReceiptsDir();
  const target = resolve(baseDir, relativePath);
  if (target !== baseDir && !target.startsWith(`${baseDir}${sep}`)) {
    throw new Error("Path gambar struk tidak valid.");
  }
  return target;
}

/**
 * Memvalidasi ulang gambar dan menyimpannya ke <DATA_DIR>/receipts/<userId>/<receiptId>.<ext>.
 * Mengembalikan path relatif terhadap direktori receipts.
 */
export async function saveReceiptImage(
  userId: string,
  receiptId: string,
  rawBuffer: Buffer
): Promise<string> {
  const preprocessed = await validateAndPreprocessReceiptImage(rawBuffer);
  const ext = MIME_TO_EXT[preprocessed.mimeType];
  const safeUserDir = basename(userId);
  const safeFile = `${basename(receiptId)}.${ext}`;
  const relativePath = `${safeUserDir}/${safeFile}`;
  const fullPath = resolveSafeReceiptPath(relativePath);

  await mkdir(resolve(getReceiptsDir(), safeUserDir), { recursive: true });
  await writeFile(fullPath, preprocessed.buffer);

  return relativePath;
}

export async function readReceiptImage(
  relativePath: string
): Promise<{ buffer: Buffer; mimeType: AllowedImageMimeType } | null> {
  try {
    const fullPath = resolveSafeReceiptPath(relativePath);
    const buffer = await readFile(fullPath);
    const ext = relativePath.split(".").pop()?.toLowerCase() ?? "";
    const mimeType = EXT_TO_MIME[ext] ?? "image/jpeg";
    return { buffer, mimeType };
  } catch {
    return null;
  }
}

export async function deleteReceiptImage(
  relativePath: string | null | undefined
): Promise<void> {
  if (!relativePath) return;
  try {
    const fullPath = resolveSafeReceiptPath(relativePath);
    await unlink(fullPath);
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code: unknown }).code === "ENOENT"
    ) {
      return;
    }
    throw err;
  }
}
