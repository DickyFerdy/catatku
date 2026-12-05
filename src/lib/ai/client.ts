import { GoogleGenAI } from "@google/genai";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

/**
 * Mengembalikan instance GoogleGenAI menggunakan GEMINI_API_KEY dari environment.
 */
export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY belum diatur di environment.");
  }
  return new GoogleGenAI({ apiKey });
}
