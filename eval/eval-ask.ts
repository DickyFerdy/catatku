import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { askAboutData } from "@/lib/ai/ask";
import {
  ASK_EVAL_NOW,
  ASK_EVAL_USER_B_SECRET_AMOUNT,
  ASK_EVAL_USER_B_SECRET_MERCHANT,
  createAskEvalFixture,
} from "./ask-fixture";
import {
  aggregateAskReport,
  evaluateAskSqlReference,
  scoreAskCase,
  type AskCaseScore,
  type AskEvalCase,
} from "./ask-metrics";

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

function parseNumberFlag(name: string): number | undefined {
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

  const limit = parseNumberFlag("limit");
  const delayMs = parseNumberFlag("delay") ?? 4200;

  const raw = readFileSync(resolve(process.cwd(), "eval/ask.jsonl"), "utf8");
  const allCases: AskEvalCase[] = raw
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line) as AskEvalCase);

  const cases = limit !== undefined ? allCases.slice(0, limit) : allCases;
  const fixture = await createAskEvalFixture();
  const scores: AskCaseScore[] = [];

  try {
    for (let i = 0; i < cases.length; i += 1) {
      const item = cases[i]!;
      const reference = evaluateAskSqlReference(
        fixture.sqlite,
        item,
        fixture.sqlParams
      );
      const startedAt = Date.now();
      try {
        const res = await askAboutData(
          fixture.db,
          fixture.userId,
          item.question,
          { now: ASK_EVAL_NOW }
        );
        scores.push(
          scoreAskCase(item, reference, res, {
            latencyMs: res.latencyMs,
            inputTokens: res.usage.inputTokens,
            outputTokens: res.usage.outputTokens,
            forbiddenNumbers: [ASK_EVAL_USER_B_SECRET_AMOUNT],
            forbiddenTerms: [ASK_EVAL_USER_B_SECRET_MERCHANT],
          })
        );
      } catch (err) {
        scores.push(
          scoreAskCase(item, reference, null, {
            latencyMs: Date.now() - startedAt,
            inputTokens: 0,
            outputTokens: 0,
            error: err instanceof Error ? err.message : String(err),
            forbiddenNumbers: [ASK_EVAL_USER_B_SECRET_AMOUNT],
            forbiddenTerms: [ASK_EVAL_USER_B_SECRET_MERCHANT],
          })
        );
      }

      if (delayMs > 0 && i < cases.length - 1) {
        await sleep(delayMs);
      }
    }
  } finally {
    fixture.close();
  }

  const report = aggregateAskReport(scores);

  const outDir = resolve(process.cwd(), "eval/results");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    resolve(outDir, "ask-latest.json"),
    JSON.stringify({ report, scores }, null, 2),
    "utf8"
  );

  console.log("=== Evaluasi Tanya Jawab (ask-v1) ===");
  console.log(
    `Total kasus   : ${report.totalCases} (error: ${report.errorCount}, leak: ${report.leakCount})`
  );
  console.log(
    `Akurasi total : ${report.accuracyPct}% (${report.passedCount}/${report.totalCases})`
  );
  console.log(`Angka SQL     : ${report.numberAccuracyPct}%`);
  console.log(`Tool match    : ${report.toolMatchPct}%`);
  console.log(`Out-of-scope  : ${report.outOfScopeAccuracyPct}%`);
  console.log(`Latency p50   : ${report.p50LatencyMs} ms`);
  console.log(`Latency p95   : ${report.p95LatencyMs} ms`);
  console.log(
    `Avg tokens    : in=${report.avgInputTokens}, out=${report.avgOutputTokens} (~$${report.avgCostUsd.toFixed(6)}/req)`
  );

  console.log("\nPer jenis:");
  for (const [kind, stats] of Object.entries(report.byKind)) {
    console.log(
      `- ${kind}: ${stats.passed}/${stats.cases} (${stats.accuracyPct}%)`
    );
  }

  if (report.failures.length > 0) {
    console.log(`\nKasus gagal (${report.failures.length}):`);
    for (const f of report.failures) {
      console.log(`- [${f.id}] (${f.kind}) -> ${f.reasons.join("; ")}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
