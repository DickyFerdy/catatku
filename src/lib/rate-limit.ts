import { NextResponse } from "next/server";

export interface RateLimitConfig {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export type GeminiRateLimitBucket = "parse-chat" | "parse-receipt" | "ask";

export const DEFAULT_GEMINI_RATE_LIMIT = 10;
export const DEFAULT_GEMINI_RATE_WINDOW_MS = 60_000;

function parsePositiveInt(
  raw: string | undefined,
  fallback: number
): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getGeminiRateLimitConfig(): RateLimitConfig {
  return {
    limit: parsePositiveInt(
      process.env.AI_RATE_LIMIT_MAX,
      DEFAULT_GEMINI_RATE_LIMIT
    ),
    windowMs: parsePositiveInt(
      process.env.AI_RATE_LIMIT_WINDOW_MS,
      DEFAULT_GEMINI_RATE_WINDOW_MS
    ),
  };
}

/**
 * In-memory sliding-window rate limiter untuk membatasi pemanggilan API Gemini
 * per pengguna dan per endpoint tanpa dependensi eksternal.
 */
export function createSlidingWindowRateLimiter(
  baseConfig: Partial<RateLimitConfig> = {}
) {
  const defaultLimit = baseConfig.limit ?? DEFAULT_GEMINI_RATE_LIMIT;
  const defaultWindowMs = baseConfig.windowMs ?? DEFAULT_GEMINI_RATE_WINDOW_MS;
  const store = new Map<string, number[]>();

  function pruneExpiredKeys(nowMs: number, windowMs: number) {
    for (const [k, timestamps] of store.entries()) {
      const fresh = timestamps.filter((ts) => ts > nowMs - windowMs);
      if (fresh.length === 0) {
        store.delete(k);
      } else if (fresh.length !== timestamps.length) {
        store.set(k, fresh);
      }
    }
  }

  function check(
    key: string,
    nowMs = Date.now(),
    overrideConfig?: Partial<RateLimitConfig>
  ): RateLimitResult {
    const limit = overrideConfig?.limit ?? defaultLimit;
    const windowMs = overrideConfig?.windowMs ?? defaultWindowMs;

    if (store.size > 1000) {
      pruneExpiredKeys(nowMs, windowMs);
    }

    const cutoff = nowMs - windowMs;
    const existing = store.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= limit) {
      store.set(key, active);
      const oldest = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(nowMs);
    store.set(key, active);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - active.length),
      retryAfterSeconds: 0,
    };
  }

  function reset(): void {
    store.clear();
  }

  return { check, reset };
}

const geminiRateLimiter = createSlidingWindowRateLimiter();

export function checkGeminiRateLimit(
  userId: string,
  bucket: GeminiRateLimitBucket,
  nowMs = Date.now()
): RateLimitResult {
  const config = getGeminiRateLimitConfig();
  return geminiRateLimiter.check(`${bucket}:${userId}`, nowMs, config);
}

export function resetGeminiRateLimits(): void {
  geminiRateLimiter.reset();
}

export function createRateLimitResponse(
  result: RateLimitResult,
  options: { allowManual?: boolean } = {}
): NextResponse {
  const body: {
    error: string;
    code: string;
    retryAfterSeconds: number;
    allowManual?: boolean;
  } = {
    error: `Terlalu banyak permintaan ke AI. Coba lagi dalam ${result.retryAfterSeconds} detik.`,
    code: "RATE_LIMITED",
    retryAfterSeconds: result.retryAfterSeconds,
  };

  if (options.allowManual) {
    body.allowManual = true;
  }

  return NextResponse.json(body, {
    status: 429,
    headers: {
      "Retry-After": String(result.retryAfterSeconds),
      "X-RateLimit-Limit": String(result.limit),
      "X-RateLimit-Remaining": "0",
      "Cache-Control": "private, no-store",
    },
  });
}
