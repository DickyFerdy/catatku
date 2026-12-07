import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractReceipt } from "@/lib/receipt/extract";
import { validateAndPreprocessReceiptImage } from "@/lib/receipt/image";
import {
  aggregateReceiptReport,
  scoreReceiptCase,
  type ReceiptCaseScore,
  type ReceiptEvalCase,
} from "./receipt-metrics";

const EVAL_ACCOUNTS = [
  { id: "acc-tunai", name: "Tunai", type: "cash" },
  { id: "acc-gopay", name: "GoPay", type: "ewallet" },
  { id: "acc-bca", name: "BCA", type: "bank" },
];

const EVAL_CATEGORIES = [
  { id: "cat-makan", name: "Makan" },
  { id: "cat-transport", name: "Transport" },
  { id: "cat-belanja", name: "Belanja" },
  { id: "cat-tagihan", name: "Tagihan" },
  { id: "cat-hiburan", name: "Hiburan" },
  { id: "cat-kesehatan", name: "Kesehatan" },
  { id: "cat-gaji", name: "Gaji" },
  { id: "cat-lainnya", name: "Lainnya" },
];

function loadDotEnvIfNeeded(): void {
  if (process.env.GEMINI_API_KEY) return;
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return;

  const content = readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function parseStringFlag(name: string): string | undefined {
  const prefix = `--${name}=`;
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : undefined;
}

function parseNumberFlag(name: string): number | undefined {
  const raw = parseStringFlag(name);
  if (!raw) return undefined;
  const num = Number.parseInt(raw, 10);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  loadDotEnvIfNeeded();

  const strategyRaw = parseStringFlag("strategy") ?? "A";
  const strategy: "A" | "B" = strategyRaw === "B" ? "B" : "A";
  const limit = parseNumberFlag("limit");
  const delayMs = parseNumberFlag("delay") ?? 4200;

  const raw = readFileSync(
    resolve(process.cwd(), "eval/receipts.jsonl"),
    "utf8"
  );
  const allCases: ReceiptEvalCase[] = raw
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line) as ReceiptEvalCase);

  const cases = limit !== undefined ? allCases.slice(0, limit) : allCases;
  const scores: ReceiptCaseScore[] = [];

  for (let i = 0; i < cases.length; i += 1) {
    const item = cases[i]!;
    const startedAt = Date.now();
    try {
      const rawBuffer = readFileSync(resolve(process.cwd(), item.imagePath));
      const preprocessed = await validateAndPreprocessReceiptImage(rawBuffer);
      const res = await extractReceipt(
        { buffer: preprocessed.buffer, mimeType: preprocessed.mimeType },
        {
          accounts: EVAL_ACCOUNTS,
          categories: EVAL_CATEGORIES,
          strategy,
        }
      );

      scores.push(
        scoreReceiptCase(item, res.draft, {
          latencyMs: res.latencyMs,
          inputTokens: res.usage.inputTokens ?? 0,
          outputTokens: res.usage.outputTokens ?? 0,
        })
      );
    } catch (err) {
      scores.push(
        scoreReceiptCase(item, null, {
          latencyMs: Date.now() - startedAt,
          inputTokens: 0,
          outputTokens: 0,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }

    if (delayMs > 0 && i < cases.length - 1) {
      await sleep(delayMs);
    }
  }

  const report = aggregateReceiptReport(strategy, scores);

  const outDir = resolve(process.cwd(), "eval/results");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    resolve(outDir, `receipt-${strategy}-latest.json`),
    JSON.stringify({ report, scores }, null, 2),
    "utf8"
  );

  console.log(`=== Evaluasi Struk (Strategi ${strategy}) ===`);
  console.log(
    `Total struk  : ${report.totalCases} (error: ${report.errorCount})`
  );
  console.log(`Total cocok  : ${report.totalAccuracyPct}%`);
  console.log(`Tanggal (WIB): ${report.dateAccuracyPct}%`);
  console.log(`Nama toko    : ${report.merchantAccuracyPct}%`);
  console.log(`Avg Item F1  : ${report.avgItemF1Pct}%`);
  console.log(`Latency p50  : ${report.p50LatencyMs} ms`);
  console.log(`Latency p95  : ${report.p95LatencyMs} ms`);
  console.log(
    `Avg tokens   : in=${report.avgInputTokens}, out=${report.avgOutputTokens} (~$${report.avgCostUsd.toFixed(6)}/req)`
  );

  console.log("\nPer kondisi:");
  for (const [cond, stats] of Object.entries(report.byCondition)) {
    console.log(
      `- ${cond}: total ${stats.totalExact}/${stats.cases}, item F1 ${stats.avgItemF1Pct}%`
    );
  }

  if (report.failures.length > 0) {
    console.log(`\nKasus bermasalah (${report.failures.length}):`);
    for (const f of report.failures) {
      console.log(`- [${f.id}] (${f.condition}) -> ${f.reasons.join("; ")}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
