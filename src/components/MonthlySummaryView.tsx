"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SummaryBarChart } from "@/components/SummaryBarChart";
import type { MonthlySummaryWithComparison } from "@/lib/queries/summary";

export function MonthlySummaryView() {
  const [month, setMonth] = useState("");
  const [summary, setSummary] = useState<MonthlySummaryWithComparison | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadSummary() {
      try {
        const query = month ? `?month=${encodeURIComponent(month)}` : "";
        const res = await fetch(`/api/summary${query}`);
        const data = (await res.json()) as {
          summary?: MonthlySummaryWithComparison;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.summary) {
          setError(data.error ?? "Gagal memuat ringkasan bulanan.");
          return;
        }
        setSummary(data.summary);
        if (!month) {
          setMonth(data.summary.month);
        }
      } catch {
        if (!cancelled) {
          setError("Gagal terhubung ke server.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadSummary();
    return () => {
      cancelled = true;
    };
  }, [month]);

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
            Ringkasan Bulanan
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Rincian pengeluaran dan pemasukan berdasarkan zona waktu WIB.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            aria-label="Pilih bulan"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <Link
            href="/ask"
            className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-emerald-700"
          >
            Tanya Data
          </Link>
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

      {error ? (
        <p
          role="alert"
          className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </p>
      ) : null}

      {loading || !summary ? (
        <p className="text-sm text-zinc-500">Memuat ringkasan...</p>
      ) : (
        <div className="space-y-6">
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Total Pengeluaran
              </p>
              <p className="mt-2 text-2xl font-bold text-zinc-900 dark:text-zinc-50">
                Rp{summary.totalExpense.toLocaleString("id-ID")}
              </p>
              <p
                className={`mt-1.5 text-xs ${
                  summary.comparison.expenseDiff > 0
                    ? "text-red-600 dark:text-red-400"
                    : summary.comparison.expenseDiff < 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-zinc-500"
                }`}
              >
                {summary.comparison.previousExpense === 0
                  ? `Belum ada pengeluaran di ${summary.comparison.previousMonth}`
                  : summary.comparison.expenseDiff === 0
                    ? `Sama dengan ${summary.comparison.previousMonth}`
                    : `${summary.comparison.expenseDiff > 0 ? "Naik" : "Turun"} Rp${Math.abs(summary.comparison.expenseDiff).toLocaleString("id-ID")}${
                        summary.comparison.expenseDiffPct !== null
                          ? ` (${summary.comparison.expenseDiff > 0 ? "+" : ""}${summary.comparison.expenseDiffPct}%)`
                          : ""
                      } vs ${summary.comparison.previousMonth}`}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Total Pemasukan
              </p>
              <p className="mt-2 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                Rp{summary.totalIncome.toLocaleString("id-ID")}
              </p>
              <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                {summary.comparison.previousIncome === 0
                  ? `Belum ada pemasukan di ${summary.comparison.previousMonth}`
                  : `${summary.comparison.incomeDiff >= 0 ? "+" : "-"}Rp${Math.abs(summary.comparison.incomeDiff).toLocaleString("id-ID")} vs ${summary.comparison.previousMonth}`}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Selisih Bersih
              </p>
              <p
                className={`mt-2 text-2xl font-bold ${
                  summary.net >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {summary.net < 0 ? "-" : ""}Rp
                {Math.abs(summary.net).toLocaleString("id-ID")}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Jumlah Transaksi
              </p>
              <p className="mt-2 text-2xl font-bold text-zinc-900 dark:text-zinc-50">
                {summary.transactionCount}
              </p>
            </div>
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <SummaryBarChart
              title="Pengeluaran per Kategori"
              grandTotal={summary.totalExpense}
              barColorClass="bg-emerald-600"
              items={summary.byCategory.map((c) => ({
                key: c.categoryId ?? "none",
                label: c.categoryName,
                total: c.total,
                count: c.count,
              }))}
            />
            <SummaryBarChart
              title="Pengeluaran per Sumber Dana"
              grandTotal={summary.totalExpense}
              barColorClass="bg-zinc-800 dark:bg-zinc-300"
              items={summary.byAccount.map((a) => ({
                key: a.accountId ?? "none",
                label: a.accountName,
                total: a.total,
                count: a.count,
              }))}
            />
          </div>
        </div>
      )}
    </main>
  );
}
