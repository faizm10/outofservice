import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { DEFAULT_CITY } from "@/lib/cities";
import { getDb } from "@/lib/db";

const COOKIE = "cp_session";
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
export interface User { id: string; cityId: string }

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const [u] = await db.query<{ id: string; city_id: string }>("select id, city_id from users where token_hash = $1", [hash(token)]);
  return u ? { id: u.id, cityId: u.city_id } : null;
}

/** Anonymous by design: the account is a random cookie, created the first time there is something to save. */
export async function ensureUser(): Promise<User> {
  const u = await currentUser();
  if (u) return u;
  const token = randomBytes(32).toString("base64url");
  const db = await getDb();
  const [r] = await db.query<{ id: string }>("insert into users (city_id, token_hash) values ($1, $2) returning id", [DEFAULT_CITY, hash(token)]);
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 400 * 86400 });
  return { id: r.id, cityId: DEFAULT_CITY };
}
export async function forgetUser() { (await cookies()).delete(COOKIE); }
