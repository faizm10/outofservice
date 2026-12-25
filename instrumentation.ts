/** Connect before the first visitor arrives, so they do not wait for it. In development, also stand in for Vercel Schedules by pulsing once a minute. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") void import("@/lib/db").then(async ({ getDb }) => (await getDb()).query("select 1")).catch(() => {});
  if (process.env.NEXT_RUNTIME === "edge" || process.env.NODE_ENV === "production" || process.env.CITYPULSE_TICKER === "off") return;
  const g = globalThis as { __citypulseTicker?: NodeJS.Timeout };
  if (g.__citypulseTicker) return;
  const url = `http://localhost:${process.env.PORT ?? 3000}/api/dev/pulse`;
  const tick = () => void fetch(url, { method: "POST" }).catch(() => {});
  setTimeout(tick, 4000);
  g.__citypulseTicker = setInterval(tick, 60_000);
}
