import type { TransactionDraft } from "@/lib/ai/schemas";

export const UNUSUAL_AMOUNT_THRESHOLD = 50_000_000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Menjalankan aturan validasi pada draft transaksi dan mengembalikan
 * daftar peringatan unik (tanpa menghapus peringatan yang sudah ada).
 */
export function validateTransactionDraft(
  draft: Pick<TransactionDraft, "amount" | "occurredAt" | "warnings">,
  now = new Date()
): string[] {
  const warnings = new Set<string>(draft.warnings);

  if (draft.amount === null) {
    warnings.add("Nominal tidak terbaca atau perlu diisi manual.");
  } else if (draft.amount <= 0) {
    warnings.add("Nominal 0 atau negatif, periksa kembali.");
  } else if (draft.amount >= UNUSUAL_AMOUNT_THRESHOLD) {
    warnings.add(
      `Nominal sangat besar (≥ Rp${UNUSUAL_AMOUNT_THRESHOLD.toLocaleString("id-ID")}), pastikan sudah benar.`
    );
  }

  const occurredMs = Date.parse(draft.occurredAt);
  if (Number.isNaN(occurredMs)) {
    warnings.add("Tanggal transaksi tidak valid.");
  } else {
    const nowMs = now.getTime();
    if (occurredMs > nowMs + FUTURE_TOLERANCE_MS) {
      warnings.add("Tanggal transaksi berada di masa depan.");
    } else if (occurredMs < nowMs - ONE_YEAR_MS) {
      warnings.add(
        "Tanggal transaksi lebih dari 1 tahun yang lalu, pastikan tahunnya benar."
      );
    }
  }

  return Array.from(warnings);
}
