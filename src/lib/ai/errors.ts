export type GeminiErrorCode =
  | "RATE_LIMIT"
  | "TIMEOUT"
  | "CONFIG"
  | "INVALID_RESPONSE"
  | "UNAVAILABLE";

export const DEFAULT_GEMINI_TIMEOUT_MS = 15_000;

export class GeminiServiceError extends Error {
  readonly code: GeminiErrorCode;
  readonly status: number;

  constructor(code: GeminiErrorCode, status: number, message: string) {
    super(message);
    this.name = "GeminiServiceError";
    this.code = code;
    this.status = status;
  }
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs = DEFAULT_GEMINI_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new GeminiServiceError(
          "TIMEOUT",
          504,
          "Permintaan ke AI melewati batas waktu. Silakan coba lagi atau isi transaksi secara manual."
        )
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function mapGeminiError(error: unknown): GeminiServiceError {
  if (error instanceof GeminiServiceError) {
    return error;
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();
  const statusProp =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
      ? (error as { status: number }).status
      : undefined;

  if (
    statusProp === 429 ||
    lower.includes("429") ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit")
  ) {
    return new GeminiServiceError(
      "RATE_LIMIT",
      429,
      "Batas pemakaian AI (rate limit) tercapai. Coba lagi sebentar atau isi transaksi secara manual."
    );
  }

  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("aborted")
  ) {
    return new GeminiServiceError(
      "TIMEOUT",
      504,
      "Permintaan ke AI melewati batas waktu. Silakan coba lagi atau isi transaksi secara manual."
    );
  }

  if (
    statusProp === 401 ||
    statusProp === 403 ||
    lower.includes("gemini_api_key") ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key")
  ) {
    return new GeminiServiceError(
      "CONFIG",
      503,
      "Layanan AI belum dikonfigurasi dengan benar. Anda tetap bisa mengisi transaksi secara manual."
    );
  }

  return new GeminiServiceError(
    "UNAVAILABLE",
    503,
    "Layanan AI sedang tidak tersedia. Silakan coba lagi atau isi transaksi secara manual."
  );
}
