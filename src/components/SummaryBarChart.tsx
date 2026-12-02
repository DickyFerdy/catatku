export interface BarChartDatum {
  key: string;
  label: string;
  total: number;
  count: number;
}

interface SummaryBarChartProps {
  title: string;
  items: BarChartDatum[];
  grandTotal: number;
  barColorClass?: string;
  emptyMessage?: string;
}

export function SummaryBarChart({
  title,
  items,
  grandTotal,
  barColorClass = "bg-emerald-600",
  emptyMessage = "Belum ada data pengeluaran pada bulan ini.",
}: SummaryBarChartProps) {
  const maxVal = items.reduce((m, item) => Math.max(m, item.total), 0);

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
        {title}
      </h2>

      {items.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
          {emptyMessage}
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {items.map((item) => {
            const widthPct =
              maxVal > 0 ? Math.max(4, Math.round((item.total / maxVal) * 100)) : 0;
            const sharePct =
              grandTotal > 0 ? Math.round((item.total / grandTotal) * 100) : 0;

            return (
              <div key={item.key}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">
                    {item.label}{" "}
                    <span className="text-xs font-normal text-zinc-500">
                      ({item.count}×)
                    </span>
                  </span>
                  <span className="font-semibold text-zinc-900 dark:text-zinc-50">
                    Rp{item.total.toLocaleString("id-ID")}{" "}
                    <span className="text-xs font-normal text-zinc-500">
                      ({sharePct}%)
                    </span>
                  </span>
                </div>
                <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <div
                    className={`h-full rounded-full transition-all ${barColorClass}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
