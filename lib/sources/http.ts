export class SourceError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = "SourceError"; }
}
export async function get(url: string, opts: { headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<Response> {
  const res = await fetch(url, { headers: { "user-agent": "CityPulse/0.1", ...opts.headers }, signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000), cache: "no-store" });
  if (!res.ok && res.status !== 304) throw new SourceError(`HTTP ${res.status} from ${new URL(url).host}`, res.status);
  return res;
}
export const clean = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
export const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);
