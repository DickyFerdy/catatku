import { Type, type Schema } from "@google/genai";
import { z } from "zod";

export const receiptItemLlmSchema = z.object({
  name: z.string().trim().min(1),
  qty: z.number().positive().default(1),
  unitPrice: z.union([z.number(), z.string()]).nullable().optional(),
  subtotal: z.union([z.number(), z.string()]).nullable().optional(),
});

export const receiptLlmSchema = z.object({
  merchant: z.string().trim().max(100).nullable().optional(),
  dateText: z.string().trim().nullable().optional(),
  items: z.array(receiptItemLlmSchema).default([]),
  discount: z.union([z.number(), z.string()]).nullable().optional(),
  tax: z.union([z.number(), z.string()]).nullable().optional(),
  serviceFee: z.union([z.number(), z.string()]).nullable().optional(),
  total: z.union([z.number(), z.string()]).nullable(),
  categoryName: z.string().trim().max(50).nullable().optional(),
  accountName: z.string().trim().max(50).nullable().optional(),
  warnings: z.array(z.string()).default([]),
});

export type ReceiptLlmOutput = z.infer<typeof receiptLlmSchema>;

export const receiptItemSchema = z.object({
  name: z.string().trim().min(1),
  qty: z.number().positive(),
  unitPrice: z.number().int().nonnegative().nullable(),
  subtotal: z.number().int().nonnegative().nullable(),
});

export type ReceiptItem = z.infer<typeof receiptItemSchema>;

export const receiptDraftSchema = z.object({
  merchant: z.string().trim().max(100).nullable(),
  occurredAt: z.string().datetime({ message: "occurredAt harus ISO 8601 UTC" }),
  items: z.array(receiptItemSchema),
  discount: z.number().int().nonnegative(),
  tax: z.number().int().nonnegative(),
  serviceFee: z.number().int().nonnegative(),
  total: z.number().int().nonnegative().nullable(),
  categoryId: z.string().min(1).nullable(),
  categoryName: z.string().trim().max(50).nullable(),
  accountId: z.string().min(1).nullable(),
  accountName: z.string().trim().max(50).nullable(),
  strategy: z.enum(["A", "B"]),
  warnings: z.array(z.string()),
});

export type ReceiptDraft = z.infer<typeof receiptDraftSchema>;

export const receiptResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    merchant: {
      type: Type.STRING,
      description: "Nama toko atau merchant yang tertera di struk.",
      nullable: true,
    },
    dateText: {
      type: Type.STRING,
      description:
        "Tanggal transaksi pada struk (utamakan format YYYY-MM-DD atau salin apa yang tertulis). Null jika tidak terbaca.",
      nullable: true,
    },
    items: {
      type: Type.ARRAY,
      description: "Daftar item belanja pada struk.",
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          qty: { type: Type.NUMBER },
          unitPrice: { type: Type.INTEGER, nullable: true },
          subtotal: { type: Type.INTEGER, nullable: true },
        },
        required: ["name", "qty"],
      },
    },
    discount: {
      type: Type.INTEGER,
      description: "Total diskon (bilangan bulat positif rupiah), 0 jika tidak ada.",
      nullable: true,
    },
    tax: {
      type: Type.INTEGER,
      description: "Total pajak/PPN (bilangan bulat rupiah), 0 jika tidak ada.",
      nullable: true,
    },
    serviceFee: {
      type: Type.INTEGER,
      description: "Biaya layanan/ongkir (bilangan bulat rupiah), 0 jika tidak ada.",
      nullable: true,
    },
    total: {
      type: Type.INTEGER,
      description:
        "Angka total akhir yang tertera di struk (bukan hasil hitungan ulang). Null jika tidak terbaca.",
      nullable: true,
    },
    categoryName: {
      type: Type.STRING,
      description: "Kategori paling cocok dari daftar kategori pengguna.",
      nullable: true,
    },
    accountName: {
      type: Type.STRING,
      description: "Sumber dana/metode bayar paling cocok dari daftar pengguna.",
      nullable: true,
    },
    warnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Peringatan bila ada bagian struk yang buram atau meragukan.",
    },
  },
  required: ["items", "total", "warnings"],
};
