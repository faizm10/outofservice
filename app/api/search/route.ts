import type { NextRequest } from "next/server";
import { DEFAULT_CITY } from "@/lib/cities";
import { searchPlaces } from "@/lib/plan/search";
import { guard, ok } from "@/lib/session/http";

export const GET = (req: NextRequest) => guard(async () => ok(searchPlaces(DEFAULT_CITY, (req.nextUrl.searchParams.get("q") ?? "").slice(0, 80))));
