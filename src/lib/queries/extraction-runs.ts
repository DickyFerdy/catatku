import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { extractionRuns } from "@/db/schema";

export interface CreateExtractionRunInput {
  kind: "chat" | "receipt";
  strategy?: string | null;
  promptVersion?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
  warnings?: string[];
}

export async function createExtractionRun(
  db: AppDatabase,
  userId: string,
  input: CreateExtractionRunInput
): Promise<string> {
  const id = randomUUID();
  await db.insert(extractionRuns).values({
    id,
    userId,
    kind: input.kind,
    strategy: input.strategy ?? null,
    promptVersion: input.promptVersion ?? null,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    latencyMs: input.latencyMs ?? null,
    warningsJson: JSON.stringify(input.warnings ?? []),
    userEdited: 0,
    createdAt: new Date().toISOString(),
  });
  return id;
}

export async function markExtractionRunEdited(
  db: AppDatabase,
  userId: string,
  runId: string,
  userEdited: boolean
): Promise<void> {
  await db
    .update(extractionRuns)
    .set({ userEdited: userEdited ? 1 : 0 })
    .where(and(eq(extractionRuns.id, runId), eq(extractionRuns.userId, userId)));
}
