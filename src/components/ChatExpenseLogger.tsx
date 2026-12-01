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

interface ApiDraft {
  amount: number | null;
  type: "expense" | "income";
  occurredAt: string;
  merchant: string | null;
  note: string | null;
  categoryId: string | null;
  accountId: string | null;
  warnings: string[];
}

interface DraftSnapshot {
  amount: string;
  type: "expense" | "income";
  occurredAt: string;
  merchant: string;
  note: string;
  categoryId: string;
  accountId: string;
}

interface EditableDraft extends DraftSnapshot {
  key: string;
  extractionRunId: string | null;
  initial: DraftSnapshot;
  warnings: string[];
  saving: boolean;
  error: string | null;
}

export function ChatExpenseLogger() {
  const [text, setText] = useState("");
  const [accounts, setAccounts] = useState<OptionItem[]>([]);
  const [categories, setCategories] = useState<OptionItem[]>([]);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [globalWarnings, setGlobalWarnings] = useState<string[]>([]);

  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowManualFallback, setAllowManualFallback] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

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

  async function handleParse(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAllowManualFallback(false);
    setSavedMessage(null);
    setGlobalWarnings([]);
    setParsing(true);

    try {
      const res = await fetch("/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });

      const data = (await res.json()) as {
        drafts?: ApiDraft[];
        warnings?: string[];
        extractionRunId?: string;
        error?: string;
        allowManual?: boolean;
      };

      if (!res.ok || !data.drafts) {
        setError(data.error ?? "Gagal memproses kalimat transaksi.");
        setAllowManualFallback(Boolean(data.allowManual) || res.status >= 500 || res.status === 429);
        return;
      }

      setGlobalWarnings(data.warnings ?? []);
      const runId = data.extractionRunId ?? null;
      setDrafts(
        data.drafts.map((d, idx) => {
          const snapshot: DraftSnapshot = {
            amount: d.amount !== null ? String(d.amount) : "",
            type: d.type,
            occurredAt: utcIsoToJakartaDateTimeInput(d.occurredAt),
            merchant: d.merchant ?? "",
            note: d.note ?? "",
            categoryId: d.categoryId ?? "",
            accountId: d.accountId ?? "",
          };
          return {
            key: `${Date.now()}-${idx}`,
            extractionRunId: runId,
            initial: snapshot,
            ...snapshot,
            warnings: d.warnings,
            saving: false,
            error: null,
          };
        })
      );
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      setParsing(false);
    }
  }

  function updateDraft(key: string, patch: Partial<EditableDraft>) {
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, ...patch } : d))
    );
  }

  function discardDraft(key: string) {
    setDrafts((prev) => prev.filter((d) => d.key !== key));
  }

  function createManualDraftFromText() {
    setError(null);
    setAllowManualFallback(false);
    const snapshot: DraftSnapshot = {
      amount: "",
      type: "expense",
      occurredAt: nowJakartaDateTimeInput(),
      merchant: "",
      note: text.trim(),
      categoryId: "",
      accountId: "",
    };
    setDrafts((prev) => [
      {
        key: `manual-${Date.now()}`,
        extractionRunId: null,
        initial: snapshot,
        ...snapshot,
        warnings: ["Diisi manual karena AI sedang tidak tersedia."],
        saving: false,
        error: null,
      },
      ...prev,
    ]);
  }

  function isDraftEdited(draft: EditableDraft): boolean {
    return (
      draft.amount.trim() !== draft.initial.amount.trim() ||
      draft.type !== draft.initial.type ||
      draft.occurredAt !== draft.initial.occurredAt ||
      draft.merchant.trim() !== draft.initial.merchant.trim() ||
      draft.note.trim() !== draft.initial.note.trim() ||
      draft.categoryId !== draft.initial.categoryId ||
      draft.accountId !== draft.initial.accountId
    );
  }

  async function saveDraft(draft: EditableDraft) {
    if (!/^\d+$/.test(draft.amount.trim())) {
      updateDraft(draft.key, {
        error: "Nominal harus bilangan bulat rupiah tanpa desimal.",
      });
      return;
    }
    const amount = Number.parseInt(draft.amount.trim(), 10);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      updateDraft(draft.key, { error: "Nominal harus lebih dari 0." });
      return;
    }

    updateDraft(draft.key, { saving: true, error: null });
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          type: draft.type,
          occurredAt: draft.occurredAt,
          merchant: draft.merchant.trim() || null,
          note: draft.note.trim() || null,
          categoryId: draft.categoryId || null,
          accountId: draft.accountId || null,
          source: "chat",
          extractionRunId: draft.extractionRunId,
          userEdited: isDraftEdited(draft),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        updateDraft(draft.key, {
          saving: false,
          error: data.error ?? "Gagal menyimpan transaksi.",
        });
        return;
      }

      setDrafts((prev) => prev.filter((d) => d.key !== draft.key));
      setSavedMessage(
        `Transaksi Rp${amount.toLocaleString("id-ID")} berhasil disimpan.`
      );
    } catch {
      updateDraft(draft.key, {
        saving: false,
        error: "Gagal terhubung ke server.",
      });
    }
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
            Catat via Chat
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Ketik transaksi dengan bahasa santai, lalu periksa draft sebelum
            disimpan.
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
        onSubmit={handleParse}
        className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
      >
        <label
          htmlFor="chat-input"
          className="block text-sm font-medium text-zinc-700 dark:text-zinc-300"
        >
          Kalimat Transaksi
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="chat-input"
            type="text"
            required
            placeholder='Contoh: "makan siang 35rb pakai GoPay"'
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <button
            type="submit"
            disabled={parsing}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {parsing ? "Memproses..." : "Proses"}
          </button>
        </div>
      </form>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          <p>{error}</p>
          {allowManualFallback ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={createManualDraftFromText}
                className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                Buat Draft Manual di Sini
              </button>
              <Link
                href="/transactions/new"
                className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-900/40"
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

      {globalWarnings.length > 0 ? (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
          {globalWarnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </div>
      ) : null}

      {drafts.length > 0 ? (
        <section className="mt-6 space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Draft Transaksi ({drafts.length})
          </h2>

          {drafts.map((draft, idx) => (
            <div
              key={draft.key}
              className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">
                  Draft #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => discardDraft(draft.key)}
                  className="text-xs text-zinc-500 hover:underline"
                >
                  Buang
                </button>
              </div>

              {draft.warnings.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                  <ul className="list-disc pl-4">
                    {draft.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <select
                  value={draft.type}
                  onChange={(e) =>
                    updateDraft(draft.key, {
                      type: e.target.value as "expense" | "income",
                    })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                >
                  <option value="expense">Pengeluaran</option>
                  <option value="income">Pemasukan</option>
                </select>
                <input
                  type="number"
                  step={1}
                  min={1}
                  placeholder="Nominal (Rp)"
                  value={draft.amount}
                  onChange={(e) =>
                    updateDraft(draft.key, { amount: e.target.value })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
                <input
                  type="datetime-local"
                  value={draft.occurredAt}
                  onChange={(e) =>
                    updateDraft(draft.key, { occurredAt: e.target.value })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={draft.categoryId}
                  onChange={(e) =>
                    updateDraft(draft.key, { categoryId: e.target.value })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                >
                  <option value="">-- Kategori --</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={draft.accountId}
                  onChange={(e) =>
                    updateDraft(draft.key, { accountId: e.target.value })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                >
                  <option value="">-- Sumber Dana --</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Toko / pihak (opsional)"
                  value={draft.merchant}
                  onChange={(e) =>
                    updateDraft(draft.key, { merchant: e.target.value })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
                <input
                  type="text"
                  placeholder="Catatan (opsional)"
                  value={draft.note}
                  onChange={(e) =>
                    updateDraft(draft.key, { note: e.target.value })
                  }
                  className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>

              {draft.error ? (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {draft.error}
                </p>
              ) : null}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={draft.saving}
                  onClick={() => void saveDraft(draft)}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {draft.saving ? "Menyimpan..." : "Simpan"}
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
    </main>
  );
}
