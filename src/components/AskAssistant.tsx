"use client";

import Link from "next/link";
import { useState } from "react";

interface ToolCallView {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
}

interface QaEntry {
  id: string;
  question: string;
  answer: string;
  toolCalls: ToolCallView[];
  latencyMs: number;
}

const QUICK_QUESTIONS = [
  "Berapa pengeluaran makan bulan ini?",
  "Tampilkan belanja di atas 200 ribu",
  "Di mana saya paling sering jajan?",
  "Lebih boros mana, bulan ini atau bulan lalu?",
];

export function AskAssistant() {
  const [question, setQuestion] = useState("");
  const [entries, setEntries] = useState<QaEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;

    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });

      const data = (await res.json()) as {
        answer?: string;
        toolCalls?: ToolCallView[];
        latencyMs?: number;
        error?: string;
      };

      if (!res.ok || !data.answer) {
        setError(data.error ?? "Gagal memproses pertanyaan.");
        return;
      }

      setEntries((prev) => [
        {
          id: `${Date.now()}`,
          question: trimmed,
          answer: data.answer!,
          toolCalls: data.toolCalls ?? [],
          latencyMs: data.latencyMs ?? 0,
        },
        ...prev,
      ]);
      setQuestion("");
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
            Tanya Data Keuangan
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Ajukan pertanyaan tentang transaksi Anda. Semua angka dihitung
            langsung dari database.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/summary"
            className="rounded-lg border border-zinc-300 px-3.5 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            Ringkasan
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
        onSubmit={handleSubmit}
        className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
      >
        <label
          htmlFor="ask-input"
          className="block text-sm font-medium text-zinc-700 dark:text-zinc-300"
        >
          Pertanyaan
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="ask-input"
            type="text"
            required
            placeholder='Contoh: "Berapa pengeluaran makan bulan ini?"'
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {loading ? "Mencari..." : "Tanya"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => {
                setQuestion(q);
                void submitQuestion(q);
              }}
              className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              {q}
            </button>
          ))}
        </div>
      </form>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </p>
      ) : null}

      {entries.length > 0 ? (
        <section className="mt-6 space-y-4">
          {entries.map((entry) => (
            <article
              key={entry.id}
              className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
            >
              <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
                Pertanyaan
              </p>
              <p className="mt-1 font-medium text-zinc-900 dark:text-zinc-50">
                {entry.question}
              </p>

              <p className="mt-4 text-xs font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                Jawaban
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-zinc-800 dark:text-zinc-200">
                {entry.answer}
              </p>

              {entry.toolCalls.length > 0 ? (
                <details className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950">
                  <summary className="cursor-pointer font-medium text-zinc-600 dark:text-zinc-400">
                    Lihat data sumber ({entry.toolCalls.length} query database ·{" "}
                    {entry.latencyMs} ms)
                  </summary>
                  <div className="mt-2 space-y-2">
                    {entry.toolCalls.map((tc, i) => (
                      <div key={i} className="overflow-x-auto">
                        <p className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                          {tc.name}({JSON.stringify(tc.args)})
                        </p>
                        <pre className="mt-1 rounded bg-white p-2 text-[11px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                          {JSON.stringify(tc.result, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
            </article>
          ))}
        </section>
      ) : null}
    </main>
  );
}
