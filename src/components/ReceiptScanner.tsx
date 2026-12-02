"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  nowJakartaDateTimeInput,
  utcIsoToJakartaDateTimeInput,
} from "@/lib/date";

interface OptionItem {
  id: string;
  name: string;
}

interface ReceiptItemApi {
  name: string;
  qty: number;
  unitPrice: number | null;
  subtotal: number | null;
}

interface ReceiptDraftApi {
  merchant: string | null;
  occurredAt: string;
  items: ReceiptItemApi[];
  discount: number;
  tax: number;
  serviceFee: number;
  total: number | null;
  categoryId: string | null;
  accountId: string | null;
  warnings: string[];
}

interface EditableItem {
  id: string;
  name: string;
  qty: string;
  unitPrice: string;
  subtotal: string;
}

interface DraftSnapshot {
  merchant: string;
  occurredAt: string;
  total: string;
  categoryId: string;
  accountId: string;
  itemsCount: number;
}

export function ReceiptScanner() {
  const [accounts, setAccounts] = useState<OptionItem[]>([]);
  const [categories, setCategories] = useState<OptionItem[]>([]);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowManualFallback, setAllowManualFallback] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [hasDraft, setHasDraft] = useState(false);
  const [extractionRunId, setExtractionRunId] = useState<string | null>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<DraftSnapshot | null>(
    null
  );

  const [merchant, setMerchant] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [total, setTotal] = useState("");
  const [discount, setDiscount] = useState(0);
  const [tax, setTax] = useState(0);
  const [serviceFee, setServiceFee] = useState(0);
  const [categoryId, setCategoryId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<EditableItem[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [saveImage, setSaveImage] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadOptions() {
      try {
        const [accRes, catRes] = await Promise.all([
          fetch("/api/accounts"),
          fetch("/api/categories"),
        ]);
        if (cancelled || !accRes.ok || !catRes.ok) return;
        const accData = (await accRes.json()) as { accounts: OptionItem[] };
        const catData = (await catRes.json()) as { categories: OptionItem[] };
        if (cancelled) return;
        setAccounts(accData.accounts);
        setCategories(catData.categories);
      } catch {
        // Biarkan opsi kosong bila gagal
      }
    }
    void loadOptions();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0] ?? null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(selected ? URL.createObjectURL(selected) : null);
    setError(null);
    setAllowManualFallback(false);
    setSavedMessage(null);
  }

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Pilih foto struk terlebih dahulu.");
      return;
    }

    setError(null);
    setAllowManualFallback(false);
    setSavedMessage(null);
    setScanning(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/parse/receipt", {
        method: "POST",
        body: formData,
      });

      const data = (await res.json()) as {
        draft?: ReceiptDraftApi;
        extractionRunId?: string;
        error?: string;
        allowManual?: boolean;
      };

      if (!res.ok || !data.draft) {
        setError(data.error ?? "Gagal membaca foto struk.");
        setAllowManualFallback(
          Boolean(data.allowManual) || res.status >= 500 || res.status === 429
        );
        return;
      }

      const d = data.draft;
      const occurredInput = utcIsoToJakartaDateTimeInput(d.occurredAt);
      const totalStr = d.total !== null ? String(d.total) : "";

      setExtractionRunId(data.extractionRunId ?? null);
      setMerchant(d.merchant ?? "");
      setOccurredAt(occurredInput);
      setTotal(totalStr);
      setDiscount(d.discount);
      setTax(d.tax);
      setServiceFee(d.serviceFee);
      setCategoryId(d.categoryId ?? "");
      setAccountId(d.accountId ?? "");
      setNote("");
      setWarnings(d.warnings);
      setItems(
        d.items.map((item, idx) => ({
          id: `${Date.now()}-${idx}`,
          name: item.name,
          qty: String(item.qty),
          unitPrice: item.unitPrice !== null ? String(item.unitPrice) : "",
          subtotal: item.subtotal !== null ? String(item.subtotal) : "",
        }))
      );
      setInitialSnapshot({
        merchant: d.merchant ?? "",
        occurredAt: occurredInput,
        total: totalStr,
        categoryId: d.categoryId ?? "",
        accountId: d.accountId ?? "",
        itemsCount: d.items.length,
      });
      setHasDraft(true);
    } catch {
      setError("Gagal terhubung ke server.");
      setAllowManualFallback(true);
    } finally {
      setScanning(false);
    }
  }

  function startManualDraft() {
    setError(null);
    setAllowManualFallback(false);
    setExtractionRunId(null);
    setInitialSnapshot(null);
    setMerchant("");
    setOccurredAt(nowJakartaDateTimeInput());
    setTotal("");
    setDiscount(0);
    setTax(0);
    setServiceFee(0);
    setCategoryId("");
    setAccountId("");
    setNote("");
    setItems([]);
    setWarnings(["Diisi manual karena AI sedang tidak tersedia."]);
    setHasDraft(true);
  }

  function updateItem(id: string, patch: Partial<EditableItem>) {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  }

  function addItemRow() {
    setItems((prev) => [
      ...prev,
      { id: `${Date.now()}`, name: "", qty: "1", unitPrice: "", subtotal: "" },
    ]);
  }

  function removeItemRow(id: string) {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  const itemsSum = items.reduce((acc, item) => {
    const sub = Number.parseInt(item.subtotal.trim(), 10);
    return acc + (Number.isFinite(sub) && sub > 0 ? sub : 0);
  }, 0);

  async function handleSave() {
    setError(null);
    if (!/^\d+$/.test(total.trim())) {
      setError("Total harus berupa bilangan bulat rupiah tanpa desimal.");
      return;
    }
    const amount = Number.parseInt(total.trim(), 10);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setError("Total harus lebih dari 0.");
      return;
    }

    const receiptItems = items
      .filter((item) => item.name.trim().length > 0)
      .map((item) => {
        const qty = Number.parseFloat(item.qty) || 1;
        const price =
          Number.parseInt(item.subtotal.trim(), 10) ||
          Number.parseInt(item.unitPrice.trim(), 10) ||
          0;
        return { name: item.name.trim(), qty, price };
      });

    const userEdited = initialSnapshot
      ? merchant.trim() !== initialSnapshot.merchant.trim() ||
        occurredAt !== initialSnapshot.occurredAt ||
        total.trim() !== initialSnapshot.total.trim() ||
        categoryId !== initialSnapshot.categoryId ||
        accountId !== initialSnapshot.accountId ||
        items.length !== initialSnapshot.itemsCount
      : true;

    setSaving(true);
    try {
      const payload = {
        amount,
        type: "expense",
        occurredAt,
        merchant: merchant.trim() || null,
        note: note.trim() || null,
        categoryId: categoryId || null,
        accountId: accountId || null,
        source: "receipt",
        extractionRunId,
        userEdited,
        receiptItems,
      };

      let res: Response;
      if (saveImage && file) {
        const formData = new FormData();
        formData.append("payload", JSON.stringify(payload));
        formData.append("file", file);
        res = await fetch("/api/transactions", {
          method: "POST",
          body: formData,
        });
      } else {
        res = await fetch("/api/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Gagal menyimpan transaksi struk.");
        return;
      }

      setHasDraft(false);
      setSavedMessage(
        `Transaksi struk Rp${amount.toLocaleString("id-ID")} berhasil disimpan.`
      );
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
            Scan Foto Struk
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Unggah foto struk (JPEG/PNG/WebP, maks 5 MB), lalu periksa dan
            koreksi draft sebelum disimpan.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/transactions"
            className="rounded-lg border border-zinc-300 px-3.5 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            Daftar Transaksi
          </Link>
          <Link
            href="/"
            className="rounded-lg border border-zinc-300 px-3.5 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            Kembali
          </Link>
        </div>
      </div>

      <form
        onSubmit={handleScan}
        className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="min-w-0 flex-1 text-sm text-zinc-700 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-100 file:px-3 py-1.5 file:text-sm file:font-medium dark:text-zinc-300 dark:file:bg-zinc-800"
          />
          <button
            type="submit"
            disabled={scanning || !file}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {scanning ? "Membaca struk..." : "Baca Struk"}
          </button>
        </div>

        {previewUrl ? (
          <div className="mt-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Pratinjau foto struk"
              className="max-h-64 rounded-lg border border-zinc-200 object-contain dark:border-zinc-800"
            />
          </div>
        ) : null}
      </form>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          <p>{error}</p>
          {allowManualFallback ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startManualDraft}
                className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
              >
                Isi Draft Manual di Sini
              </button>
              <Link
                href="/transactions/new"
                className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium hover:bg-red-100 dark:border-red-800"
              >
                Buka Form Manual
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      {savedMessage ? (
        <p
          role="status"
          className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {savedMessage}
        </p>
      ) : null}

      {hasDraft ? (
        <section className="mt-6 space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Draft Struk</h2>
            <button
              type="button"
              onClick={() => setHasDraft(false)}
              className="text-xs text-zinc-500 hover:underline"
            >
              Buang
            </button>
          </div>

          {warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
              <ul className="list-disc space-y-1 pl-4">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Toko / Merchant
              </label>
              <input
                type="text"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="Nama toko"
                className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Tanggal &amp; Waktu (WIB)
              </label>
              <input
                type="datetime-local"
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Total Akhir (Rp)
              </label>
              <input
                type="number"
                step={1}
                min={1}
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Kategori
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              >
                <option value="">-- Kategori --</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Sumber Dana
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              >
                <option value="">-- Sumber Dana --</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Daftar Item (Subtotal item: Rp{itemsSum.toLocaleString("id-ID")}
                {discount > 0 ? ` · Diskon: Rp${discount.toLocaleString("id-ID")}` : ""}
                {tax > 0 ? ` · Pajak: Rp${tax.toLocaleString("id-ID")}` : ""}
                {serviceFee > 0 ? ` · Layanan: Rp${serviceFee.toLocaleString("id-ID")}` : ""})
              </span>
              <button
                type="button"
                onClick={addItemRow}
                className="text-xs font-medium text-emerald-600 hover:underline"
              >
                + Tambah Item
              </button>
            </div>

            <div className="space-y-2">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="grid grid-cols-12 items-center gap-2"
                >
                  <input
                    type="text"
                    placeholder="Nama item"
                    value={item.name}
                    onChange={(e) =>
                      updateItem(item.id, { name: e.target.value })
                    }
                    className="col-span-5 rounded border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    placeholder="Qty"
                    value={item.qty}
                    onChange={(e) =>
                      updateItem(item.id, { qty: e.target.value })
                    }
                    className="col-span-2 rounded border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <input
                    type="number"
                    step={1}
                    placeholder="Subtotal"
                    value={item.subtotal}
                    onChange={(e) =>
                      updateItem(item.id, { subtotal: e.target.value })
                    }
                    className="col-span-4 rounded border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <button
                    type="button"
                    onClick={() => removeItemRow(item.id)}
                    className="col-span-1 text-xs text-red-600 hover:underline"
                  >
                    Hapus
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Catatan (opsional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Catatan tambahan"
              className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>

          {file ? (
            <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={saveImage}
                onChange={(e) => setSaveImage(e.target.checked)}
                className="rounded border-zinc-300"
              />
              Simpan foto struk di penyimpanan lokal (default: dibuang setelah
              disimpan)
            </label>
          ) : null}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {saving ? "Menyimpan..." : "Simpan Transaksi"}
            </button>
          </div>
        </section>
      ) : null}
    </main>
  );
}
