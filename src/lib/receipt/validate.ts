import { validateTransactionDraft } from "@/lib/parsing/validate-draft";
import type { ReceiptDraft } from "@/lib/receipt/schemas";

export const RECEIPT_TOTAL_TOLERANCE = 10;

export interface ReceiptValidationResult {
  warnings: string[];
  computedItemsTotal: number;
  expectedTotal: number;
}

/**
 * Memvalidasi konsistensi item vs total, tanggal, dan nominal pada draft struk.
 * Seluruh peringatan digabungkan tanpa duplikasi dan tidak mengubah angka asli struk.
 */
export function validateReceiptDraft(
  draft: ReceiptDraft,
  now = new Date()
): ReceiptValidationResult {
  const warnings = new Set<string>(
    validateTransactionDraft(
      {
        amount: draft.total,
        occurredAt: draft.occurredAt,
        warnings: draft.warnings,
      },
      now
    )
  );

  let computedItemsTotal = 0;
  let allItemsPriced = draft.items.length > 0;
  let hasMissingItemPrice = false;

  for (const item of draft.items) {
    if (item.unitPrice !== null && item.subtotal !== null) {
      const expectedLine = Math.round(item.qty * item.unitPrice);
      if (Math.abs(expectedLine - item.subtotal) > 1) {
        warnings.add(
          `Subtotal "${item.name}" (Rp${item.subtotal.toLocaleString("id-ID")}) tidak sama dengan qty × harga satuan (Rp${expectedLine.toLocaleString("id-ID")}).`
        );
      }
    }

    if (item.subtotal !== null) {
      computedItemsTotal += item.subtotal;
    } else if (item.unitPrice !== null) {
      computedItemsTotal += Math.round(item.qty * item.unitPrice);
    } else {
      allItemsPriced = false;
      hasMissingItemPrice = true;
    }
  }

  if (hasMissingItemPrice) {
    warnings.add("Ada item pada struk yang harganya belum terbaca.");
  }

  const expectedTotal =
    computedItemsTotal - draft.discount + draft.tax + draft.serviceFee;

  if (allItemsPriced && draft.total !== null) {
    const diff = Math.abs(expectedTotal - draft.total);
    if (diff > RECEIPT_TOTAL_TOLERANCE) {
      warnings.add(
        `Jumlah item + pajak/layanan - diskon (Rp${expectedTotal.toLocaleString("id-ID")}) tidak cocok dengan total struk (Rp${draft.total.toLocaleString("id-ID")}), selisih Rp${diff.toLocaleString("id-ID")}.`
      );
    }
  }

  return {
    warnings: Array.from(warnings),
    computedItemsTotal,
    expectedTotal,
  };
}
