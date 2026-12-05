import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { detectImageMimeType } from "@/lib/receipt/image";

const chatEvalRowSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  now: z.string().min(1),
  category: z.string().min(1),
  expected: z.object({
    transactions: z.array(
      z.object({
        amount: z.number().int().nonnegative(),
        type: z.enum(["expense", "income"]),
        category: z.string().nullable(),
        account: z.string().nullable(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
    ),
    isNonTransaction: z.boolean(),
  }),
});

const receiptEvalRowSchema = z.object({
  id: z.string().min(1),
  imagePath: z.string().min(1),
  condition: z.string().min(1),
  expected: z.object({
    merchant: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    items: z
      .array(
        z.object({
          name: z.string().min(1),
          qty: z.number().positive(),
          unitPrice: z.number().int().nonnegative(),
          subtotal: z.number().int().nonnegative(),
        })
      )
      .min(1),
    discount: z.number().int().nonnegative(),
    tax: z.number().int().nonnegative(),
    serviceFee: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
});

describe("/eval dataset integrity", () => {
  it("validates eval/chat.jsonl has 40 valid entries covering multi-tx and non-tx", () => {
    const raw = readFileSync(resolve(process.cwd(), "eval/chat.jsonl"), "utf8");
    const lines = raw.trim().split(/\r?\n/);
    expect(lines).toHaveLength(40);

    const parsed = lines.map((line) => chatEvalRowSchema.parse(JSON.parse(line)));
    const ids = new Set(parsed.map((r) => r.id));
    expect(ids.size).toBe(40);

    expect(
      parsed.filter((r) => r.expected.transactions.length > 1).length
    ).toBeGreaterThanOrEqual(4);
    expect(
      parsed.filter((r) => r.expected.isNonTransaction).length
    ).toBeGreaterThanOrEqual(4);
  });

  it("validates eval/receipts.jsonl has 25 valid entries and existing JPEG images", () => {
    const raw = readFileSync(
      resolve(process.cwd(), "eval/receipts.jsonl"),
      "utf8"
    );
    const lines = raw.trim().split(/\r?\n/);
    expect(lines).toHaveLength(25);

    const parsed = lines.map((line) =>
      receiptEvalRowSchema.parse(JSON.parse(line))
    );
    const ids = new Set(parsed.map((r) => r.id));
    expect(ids.size).toBe(25);

    for (const row of parsed) {
      const imgAbsPath = resolve(process.cwd(), row.imagePath);
      expect(existsSync(imgAbsPath)).toBe(true);
      const buf = readFileSync(imgAbsPath);
      expect(detectImageMimeType(buf)).toBe("image/jpeg");

      const itemsSum = row.expected.items.reduce(
        (acc, item) => acc + item.subtotal,
        0
      );
      const computedTotal =
        itemsSum -
        row.expected.discount +
        row.expected.tax +
        row.expected.serviceFee;
      expect(computedTotal).toBe(row.expected.total);
    }
  });
});
