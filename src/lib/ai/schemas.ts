import { Type, type Schema } from "@google/genai";
import { z } from "zod";

/**
 * Skema output mentah dari LLM sebelum dinormalisasi oleh kode.
 * `amountRaw` mengizinkan angka atau teks nominal (mis. "35rb") agar bisa
 * dinormalisasi secara deterministik oleh modul parsing.
 */
export const transactionDraftLlmSchema = z.object({
  amount: z.union([z.number(), z.string().trim().min(1)]).nullable(),
  type: z.enum(["expense", "income"]).default("expense"),
  dateText: z.string().trim().nullable().optional(),
  merchant: z.string().trim().max(100).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  categoryName: z.string().trim().max(50).nullable().optional(),
  accountName: z.string().trim().max(50).nullable().optional(),
});

export type TransactionDraftLlm = z.infer<typeof transactionDraftLlmSchema>;

/**
 * Skema draft transaksi terstruktur yang sudah dinormalisasi dan siap
 * ditampilkan ke pengguna untuk dikonfirmasi sebelum disimpan.
 */
export const transactionDraftSchema = z.object({
  amount: z
    .number()
    .int("Nominal harus bilangan bulat rupiah")
    .nonnegative("Nominal tidak boleh negatif")
    .nullable(),
  type: z.enum(["expense", "income"]),
  occurredAt: z.string().datetime({ message: "occurredAt harus ISO 8601 UTC" }),
  merchant: z.string().trim().max(100).nullable(),
  note: z.string().trim().max(500).nullable(),
  categoryId: z.string().min(1).nullable(),
  categoryName: z.string().trim().max(50).nullable(),
  accountId: z.string().min(1).nullable(),
  accountName: z.string().trim().max(50).nullable(),
  source: z.enum(["chat", "receipt"]),
  warnings: z.array(z.string()),
});

export type TransactionDraft = z.infer<typeof transactionDraftSchema>;

/**
 * Skema JSON untuk structured output Gemini API (`responseSchema`).
 */
export const transactionDraftResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    amount: {
      type: Type.STRING,
      description:
        "Nominal uang dari teks pengguna (angka atau ekspresi seperti 35rb, 2,5jt). Null jika tidak disebutkan.",
      nullable: true,
    },
    type: {
      type: Type.STRING,
      enum: ["expense", "income"],
      description: "Jenis transaksi: expense untuk pengeluaran, income untuk pemasukan.",
    },
    dateText: {
      type: Type.STRING,
      description:
        "Tanggal atau ekspresi waktu dari teks (mis. 'hari ini', 'kemarin', '2026-11-27', atau null jika tidak disebut).",
      nullable: true,
    },
    merchant: {
      type: Type.STRING,
      description: "Nama toko, warung, atau pihak transaksi. Null jika tidak ada.",
      nullable: true,
    },
    note: {
      type: Type.STRING,
      description: "Deskripsi singkat transaksi. Null jika tidak ada.",
      nullable: true,
    },
    categoryName: {
      type: Type.STRING,
      description: "Nama kategori yang paling cocok dari daftar kategori pengguna.",
      nullable: true,
    },
    accountName: {
      type: Type.STRING,
      description: "Nama sumber dana yang paling cocok dari daftar akun pengguna.",
      nullable: true,
    },
  },
  required: ["amount", "type"],
};

export const chatParseLlmSchema = z.object({
  transactions: z.array(transactionDraftLlmSchema),
  warnings: z.array(z.string()).default([]),
});

export type ChatParseLlm = z.infer<typeof chatParseLlmSchema>;

/**
 * Skema JSON structured output untuk parsing chat (mendukung multi-transaksi).
 */
export const chatParseResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    transactions: {
      type: Type.ARRAY,
      items: transactionDraftResponseSchema,
      description:
        "Daftar transaksi yang diekstrak dari kalimat pengguna. Kosong jika kalimat bukan tentang transaksi.",
    },
    warnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "Peringatan jika ada informasi yang kurang jelas atau kalimat bukan transaksi.",
    },
  },
  required: ["transactions", "warnings"],
};
