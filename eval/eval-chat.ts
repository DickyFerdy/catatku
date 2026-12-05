import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseChat } from "@/lib/parsing/chat";
import {
  aggregateChatReport,
  scoreChatCase,
  type ChatCaseScore,
  type ChatEvalCase,
} from "./metrics";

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

function parseCliFlag(name: string): number | undefined {
  const prefix = `--${name}=`;
  const arg = process.argv.find((a) => a.startsWith(prefix));
  if (!arg) return undefined;
  const num = Number.parseInt(arg.slice(prefix.length), 10);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  loadDotEnvIfNeeded();

  const limit = parseCliFlag("limit");
  const delayMs = parseCliFlag("delay") ?? 200;

  const raw = readFileSync(resolve(process.cwd(), "eval/chat.jsonl"), "utf8");
  const allCases: ChatEvalCase[] = raw
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line) as ChatEvalCase);

  const cases = limit !== undefined ? allCases.slice(0, limit) : allCases;
  const scores: ChatCaseScore[] = [];

  for (let i = 0; i < cases.length; i += 1) {
    const item = cases[i]!;
    const startedAt = Date.now();
    try {
      const res = await parseChat(item.text, {
        now: new Date(item.now),
        accounts: EVAL_ACCOUNTS,
        categories: EVAL_CATEGORIES,
      });
      scores.push(
        scoreChatCase(item, res.drafts, {
          latencyMs: res.latencyMs,
          inputTokens: res.usage.inputTokens ?? 0,
          outputTokens: res.usage.outputTokens ?? 0,
        })
      );
    } catch (err) {
      scores.push(
        scoreChatCase(item, [], {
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

  const report = aggregateChatReport(scores);

  const outDir = resolve(process.cwd(), "eval/results");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    resolve(outDir, "chat-latest.json"),
    JSON.stringify({ report, scores }, null, 2),
    "utf8"
  );

  console.log("=== Evaluasi Chat Teks (parse-v1) ===");
  console.log(`Total kasus   : ${report.totalCases} (error: ${report.errorCount})`);
  console.log(`Nominal       : ${report.amountAccuracyPct}%`);
  console.log(`Tanggal (WIB) : ${report.dateAccuracyPct}%`);
  console.log(`Sumber dana   : ${report.accountAccuracyPct}%`);
  console.log(`Kategori      : ${report.categoryAccuracyPct}%`);
  console.log(`Non-transaksi : ${report.nonTransactionAccuracyPct}%`);
  console.log(`Latency p50   : ${report.p50LatencyMs} ms`);
  console.log(`Latency p95   : ${report.p95LatencyMs} ms`);
  console.log(
    `Avg tokens    : in=${report.avgInputTokens}, out=${report.avgOutputTokens} (~$${report.avgCostUsd.toFixed(6)}/req)`
  );

  if (report.failures.length > 0) {
    console.log(`\nKasus gagal (${report.failures.length}):`);
    for (const f of report.failures) {
      console.log(`- [${f.id}] "${f.text}" -> ${f.reasons.join("; ")}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
