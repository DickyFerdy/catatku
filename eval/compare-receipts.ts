import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  compareReceiptReports,
  type ReceiptCaseScore,
  type ReceiptEvalReport,
} from "./receipt-metrics";

interface StoredReceiptEvalResult {
  report: ReceiptEvalReport;
  scores: ReceiptCaseScore[];
}

function loadResult(strategy: "A" | "B"): StoredReceiptEvalResult {
  const filePath = resolve(
    process.cwd(),
    "eval/results",
    `receipt-${strategy}-latest.json`
  );
  if (!existsSync(filePath)) {
    throw new Error(
      `File hasil evaluasi Strategi ${strategy} tidak ditemukan: ${filePath}. Jalankan \`npm run eval:receipt:${strategy.toLowerCase()}\` terlebih dahulu.`
    );
  }
  return JSON.parse(
    readFileSync(filePath, "utf8")
  ) as StoredReceiptEvalResult;
}

function summarizeSuccessOnly(scores: ReadonlyArray<ReceiptCaseScore>): {
  okCount: number;
  totalPct: number;
  datePct: number;
  merchantPct: number;
  avgItemF1Pct: number;
} {
  const ok = scores.filter((s) => !s.error);
  if (ok.length === 0) {
    return {
      okCount: 0,
      totalPct: 0,
      datePct: 0,
      merchantPct: 0,
      avgItemF1Pct: 0,
    };
  }
  const pct = (n: number) => Math.round((n / ok.length) * 1000) / 10;
  const f1Sum = ok.reduce((acc, s) => acc + s.itemF1, 0);
  return {
    okCount: ok.length,
    totalPct: pct(ok.filter((s) => s.totalExact).length),
    datePct: pct(ok.filter((s) => s.dateExact).length),
    merchantPct: pct(ok.filter((s) => s.merchantExact).length),
    avgItemF1Pct: Math.round((f1Sum / ok.length) * 1000) / 10,
  };
}

function fmtSigned(n: number, suffix = ""): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${n}${suffix}`;
}

function main() {
  const dataA = loadResult("A");
  const dataB = loadResult("B");

  const cmp = compareReceiptReports(dataA.report, dataB.report);
  const okA = summarizeSuccessOnly(dataA.scores);
  const okB = summarizeSuccessOnly(dataB.scores);

  console.log("=== Perbandingan Strategi A vs B ===");
  console.log("| Metrik | Strategi A | Strategi B | Selisih (B - A) |");
  console.log("|---|---|---|---|");
  console.log(
    `| Kasus sukses | ${okA.okCount}/${cmp.strategyA.totalCases} (err ${cmp.strategyA.errorCount}) | ${okB.okCount}/${cmp.strategyB.totalCases} (err ${cmp.strategyB.errorCount}) | ${fmtSigned(-cmp.deltaBMinusA.errorCount)} sukses |`
  );
  console.log(
    `| Total cocok (agregat) | ${cmp.strategyA.totalAccuracyPct}% | ${cmp.strategyB.totalAccuracyPct}% | ${fmtSigned(cmp.deltaBMinusA.totalAccuracyPct, "%")} |`
  );
  console.log(
    `| Tanggal WIB (agregat) | ${cmp.strategyA.dateAccuracyPct}% | ${cmp.strategyB.dateAccuracyPct}% | ${fmtSigned(cmp.deltaBMinusA.dateAccuracyPct, "%")} |`
  );
  console.log(
    `| Nama toko (agregat) | ${cmp.strategyA.merchantAccuracyPct}% | ${cmp.strategyB.merchantAccuracyPct}% | ${fmtSigned(cmp.deltaBMinusA.merchantAccuracyPct, "%")} |`
  );
  console.log(
    `| Avg Item F1 (agregat) | ${cmp.strategyA.avgItemF1Pct}% | ${cmp.strategyB.avgItemF1Pct}% | ${fmtSigned(cmp.deltaBMinusA.avgItemF1Pct, "%")} |`
  );
  console.log(
    `| Total cocok (sukses saja) | ${okA.totalPct}% (${okA.okCount}) | ${okB.totalPct}% (${okB.okCount}) | ${fmtSigned(Math.round((okB.totalPct - okA.totalPct) * 10) / 10, "%")} |`
  );
  console.log(
    `| Avg Item F1 (sukses saja) | ${okA.avgItemF1Pct}% | ${okB.avgItemF1Pct}% | ${fmtSigned(Math.round((okB.avgItemF1Pct - okA.avgItemF1Pct) * 10) / 10, "%")} |`
  );
  console.log(
    `| Latency p50 | ${cmp.strategyA.p50LatencyMs} ms | ${cmp.strategyB.p50LatencyMs} ms | ${fmtSigned(cmp.deltaBMinusA.p50LatencyMs, " ms")} |`
  );
  console.log(
    `| Latency p95 | ${cmp.strategyA.p95LatencyMs} ms | ${cmp.strategyB.p95LatencyMs} ms | ${fmtSigned(cmp.deltaBMinusA.p95LatencyMs, " ms")} |`
  );
  console.log(
    `| Avg token (in / out) | ${cmp.strategyA.avgInputTokens} / ${cmp.strategyA.avgOutputTokens} | ${cmp.strategyB.avgInputTokens} / ${cmp.strategyB.avgOutputTokens} | ${fmtSigned(cmp.deltaBMinusA.avgInputTokens)} / ${fmtSigned(cmp.deltaBMinusA.avgOutputTokens)} |`
  );
  console.log(
    `| Avg biaya/req | $${cmp.strategyA.avgCostUsd.toFixed(6)} | $${cmp.strategyB.avgCostUsd.toFixed(6)} | ${fmtSigned(cmp.deltaBMinusA.avgCostUsd)} |`
  );

  console.log("\nPer kondisi:");
  for (const [cond, row] of Object.entries(cmp.byCondition)) {
    console.log(
      `- ${cond} (${row.cases}): A total ${row.aTotalExact}/${row.cases} (F1 ${row.aAvgItemF1Pct}%) | B total ${row.bTotalExact}/${row.cases} (F1 ${row.bAvgItemF1Pct}%)`
    );
  }

  console.log(`\nRekomendasi otomatis: Strategi ${cmp.recommendedStrategy}`);
}

main();
