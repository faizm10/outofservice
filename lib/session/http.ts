import { z } from "zod";
import { currentUser, ensureUser, type User } from "./index";

export class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export const ok = (data: unknown, init?: ResponseInit) => Response.json(data, init);

export async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  // JSON only: together with SameSite=Lax this blocks cross-site form posts.
  if (!req.headers.get("content-type")?.includes("application/json")) throw new HttpError(415, "Send JSON");
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return parsed.data;
}
export async function guard(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn(); } catch (e) {
    if (e instanceof HttpError) return ok({ error: e.message }, { status: e.status });
    console.error(e);
    return ok({ error: "Something went wrong on our side. Try again." }, { status: 500 });
  }
}
export const withUser = (fn: (u: User) => Promise<Response>, create = false) => guard(async () => {
  const u = create ? await ensureUser() : await currentUser();
  if (!u) throw new HttpError(401, "Nothing is saved in this browser yet");
  return fn(u);
});
export const uuid = z.string().uuid();
