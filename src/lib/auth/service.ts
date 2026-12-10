import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { users } from "@/db/schema";
import { seedDefaultAccountsAndCategories } from "@/lib/queries/accounts-categories";
import { hashPassword, verifyPassword } from "./password";
import type { AuthInput } from "./schemas";

const DUMMY_PASSWORD_HASH =
  "$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234";

export type AuthUser = {
  id: string;
  email: string;
};

type AuthResult =
  | { ok: true; user: AuthUser }
  | { ok: false; status: 401 | 409; error: string };

export async function registerUser(
  db: AppDatabase,
  input: AuthInput
): Promise<AuthResult> {
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (existing.length > 0) {
    return { ok: false, status: 409, error: "Email sudah terdaftar" };
  }

  const id = randomUUID();
  const passwordHash = await hashPassword(input.password);
  const createdAt = new Date().toISOString();

  await db.insert(users).values({
    id,
    email: input.email,
    passwordHash,
    createdAt,
  });

  await seedDefaultAccountsAndCategories(db, id);

  return { ok: true, user: { id, email: input.email } };
}

export async function loginUser(
  db: AppDatabase,
  input: AuthInput
): Promise<AuthResult> {
  const found = await db
    .select({
      id: users.id,
      email: users.email,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  const user = found[0];
  if (!user) {
    // Jalankan verifikasi terhadap hash dummy agar waktu respons konsisten (mitigasi timing side-channel).
    await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
    return { ok: false, status: 401, error: "Email atau password salah" };
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    return { ok: false, status: 401, error: "Email atau password salah" };
  }

  return { ok: true, user: { id: user.id, email: user.email } };
}
