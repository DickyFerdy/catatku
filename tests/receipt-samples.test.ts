import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { listTransactions } from "@/lib/queries/transactions";
import { extractReceipt, type ExtractReceiptDeps } from "@/lib/receipt/extract";
import {
  MAX_RECEIPT_DIMENSION,
  validateAndPreprocessReceiptImage,
} from "@/lib/receipt/image";
import { POST as createTransactionPost } from "@/app/api/transactions/route";

async function renderMaskedReceiptImage(
  lines: string[],
  options?: { width?: number; height?: number; format?: "jpeg" | "png" | "webp"; orientation?: number }
): Promise<Buffer> {
  const width = options?.width ?? 600;
  const height = options?.height ?? 800;
  const textSvg = lines
    .map(
      (line, i) =>
        `<text x="40" y="${70 + i * 42}" font-family="monospace" font-size="24" fill="#111">${line}</text>`
    )
    .join("");
  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#fff"/>${textSvg}</svg>`
  );

  let pipeline = sharp(svg);
  if (options?.orientation) {
    pipeline = pipeline.withMetadata({ orientation: options.orientation });
  }
  if (options?.format === "png") return pipeline.png().toBuffer();
  if (options?.format === "webp") return pipeline.webp().toBuffer();
  return pipeline.jpeg().toBuffer();
}

describe("masked sample receipts end-to-end flow", () => {
  const cleanups: Array<() => void> = [];
  const now = new Date("2026-12-02T05:00:00.000Z");
  let db: dbModule.AppDatabase;
  let userId: string;

  beforeEach(async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    db = conn.db;
    vi.spyOn(dbModule, "getDb").mockReturnValue(db);

    const reg = await registerUser(db, {
      email: "sample@example.com",
      password: "password123",
    });
    if (!reg.ok) throw new Error("Failed to seed user");
    userId = reg.user.id;
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("processes masked minimarket receipt (JPEG) with discount & tax cleanly and saves on confirmation", async () => {
    const rawBuffer = await renderMaskedReceiptImage(
      [
        "TOKO CONTOH A (TERSAMARKAN)",
        "TGL: 28/11/2026",
        "ROTI TAWAR    1x  15.000",
        "SUSU UHT      2x  14.000",
        "DISKON            -2.000",
        "PPN                2.970",
        "TOTAL             29.970",
      ],
      { format: "jpeg" }
    );

    const preprocessed = await validateAndPreprocessReceiptImage(rawBuffer);
    expect(preprocessed.mimeType).toBe("image/jpeg");

    const accounts = await listAccounts(db, userId);
    const categories = await listCategories(db, userId);

    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        merchant: "Toko Contoh A",
        dateText: "28/11/2026",
        items: [
          { name: "Roti Tawar", qty: 1, unitPrice: 15000, subtotal: 15000 },
          { name: "Susu UHT", qty: 2, unitPrice: 7000, subtotal: 14000 },
        ],
        discount: 2000,
        tax: 2970,
        serviceFee: 0,
        total: 29970,
        categoryName: "Belanja",
        accountName: "GoPay",
        warnings: [],
      }),
      usageMetadata: { promptTokenCount: 410, candidatesTokenCount: 110 },
    });

    const deps: ExtractReceiptDeps = {
      client: { models: { generateContent } } as unknown as ExtractReceiptDeps["client"],
    };

    const extracted = await extractReceipt(
      { buffer: preprocessed.buffer, mimeType: preprocessed.mimeType },
      { now, accounts, categories, strategy: "A" },
      deps
    );

    expect(extracted.draft.warnings).toEqual([]);
    expect(extracted.draft.total).toBe(29970);
    expect(extracted.draft.occurredAt).toBe("2026-11-28T05:00:00.000Z");
    expect(extracted.draft.categoryName).toBe("Belanja");
    expect(extracted.draft.accountName).toBe("GoPay");

    const saveRes = await createTransactionPost(
      new Request("http://localhost/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: extracted.draft.total,
          type: "expense",
          occurredAt: extracted.draft.occurredAt,
          merchant: extracted.draft.merchant,
          categoryId: extracted.draft.categoryId,
          accountId: extracted.draft.accountId,
          source: "receipt",
          receiptItems: extracted.draft.items.map((i) => ({
            name: i.name,
            qty: i.qty,
            price: i.subtotal ?? 0,
          })),
        }),
      })
    );
    expect(saveRes.status).toBe(201);
    expect(await listTransactions(db, userId)).toHaveLength(1);
  });

  it("flags total mismatch on masked cafe receipt (PNG) for user review", async () => {
    const rawBuffer = await renderMaskedReceiptImage(
      [
        "KAFE CONTOH B (TERSAMARKAN)",
        "TGL: 01/12/2026",
        "KOPI SUSU     2x  40.000",
        "SERVICE            4.000",
        "TOTAL             55.000",
      ],
      { format: "png" }
    );

    const preprocessed = await validateAndPreprocessReceiptImage(rawBuffer);
    expect(preprocessed.mimeType).toBe("image/png");

    const deps: ExtractReceiptDeps = {
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: JSON.stringify({
              merchant: "Kafe Contoh B",
              dateText: "01/12/2026",
              items: [
                { name: "Kopi Susu", qty: 2, unitPrice: 20000, subtotal: 40000 },
              ],
              discount: 0,
              tax: 0,
              serviceFee: 4000,
              total: 55000,
              warnings: [],
            }),
          }),
        },
      } as unknown as ExtractReceiptDeps["client"],
    };

    const extracted = await extractReceipt(
      { buffer: preprocessed.buffer, mimeType: preprocessed.mimeType },
      { now, accounts: [], categories: [] },
      deps
    );

    expect(
      extracted.draft.warnings.some((w) =>
        w.includes("tidak cocok dengan total struk")
      )
    ).toBe(true);
  });

  it("resizes & auto-orients oversized masked receipt (WebP/JPEG) before extraction", async () => {
    const oversizedRotated = await renderMaskedReceiptImage(
      ["WARUNG CONTOH C", "TGL: 02/12/2026", "TOTAL 18.000"],
      { width: 2400, height: 1200, format: "jpeg", orientation: 6 }
    );

    const preprocessed =
      await validateAndPreprocessReceiptImage(oversizedRotated);
    expect(preprocessed.width).toBeLessThanOrEqual(MAX_RECEIPT_DIMENSION);
    expect(preprocessed.height).toBeLessThanOrEqual(MAX_RECEIPT_DIMENSION);
    expect(preprocessed.height).toBe(MAX_RECEIPT_DIMENSION);
    expect(preprocessed.width).toBe(800);

    const deps: ExtractReceiptDeps = {
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: JSON.stringify({
              merchant: "Warung Contoh C",
              dateText: "02/12/2026",
              items: [
                { name: "Nasi Uduk", qty: 1, unitPrice: 18000, subtotal: 18000 },
              ],
              discount: 0,
              tax: 0,
              serviceFee: 0,
              total: 18000,
              warnings: [],
            }),
          }),
        },
      } as unknown as ExtractReceiptDeps["client"],
    };

    const extracted = await extractReceipt(
      { buffer: preprocessed.buffer, mimeType: preprocessed.mimeType },
      { now, accounts: [], categories: [] },
      deps
    );
    expect(extracted.draft.total).toBe(18000);
    expect(extracted.draft.warnings).toEqual([]);
  });
});
