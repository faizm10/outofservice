import { z } from "zod";
import { DEFAULT_CITY, getCity, inBounds } from "@/lib/cities";
import { planOptions } from "@/lib/plan";
import { body, guard, HttpError, ok } from "@/lib/session/http";
import { pointSchema } from "@/lib/types";

const schema = z.object({ from: pointSchema, to: pointSchema, mode: z.enum(["transit", "drive", "bike"]) });
export const POST = (req: Request) => guard(async () => {
  const b = await body(req, schema);
  const city = getCity(DEFAULT_CITY);
  if (!inBounds(city, b.from) || !inBounds(city, b.to)) throw new HttpError(400, "Both places need to be in Toronto");
  const options = planOptions(city.id, b.from, b.to, b.mode);
  if (!options.length) throw new HttpError(404, b.mode === "transit" ? "No transit trip found. The two places may be within walking distance." : "No route found between these places");
  return ok(options);
});
