# CityPulse: research, architecture and plan

Research date: 2026-12-25. Every feed below was fetched directly that day; counts are from those responses.

## 1. The problem worth solving

Toronto already publishes most of what goes wrong in the city. The hard part is that almost none of it
applies to you, and nobody tells you which part does. On the research date there were 1,403 road
restrictions, 15 subway slow zones and 26,779 development applications in the feeds. A typical commuter
is touched by perhaps two of them.

**CityPulse's job is to stay quiet until something intersects your actual day, then say what to do.**

## 2. Existing products

| Product | Does well | Gap |
|---|---|---|
| [Citymapper](https://citymapper.com/news/1454/get-notified-when-your-line-is-disrupted) | Line alerts, "commute only" hours | Subscribes to a whole *line*; transit only |
| [rideTO](https://play.google.com/store/apps/details?id=ca.rideto.app), [TTC Disruption Alerts](https://apps.apple.com/ca/app/ttc-disruption-alerts/id6744258793) | Saved TTC routes, day scheduling | Route-level, transit only |
| [TTC e-alerts](https://www.ttc.ca/my-ttc-eservices/Help-and-Tips) | Official, filter by route and time | Route-level, no advice |
| [City road restrictions map](https://www.toronto.ca/services-payments/streets-parking-transportation/road-restrictions-closures/) | Complete | A map you must remember to check |
| [Zencity](https://www.weforum.org/organizations/zencity/), [Linker Vision Nexa](https://runtimewire.com/article/linker-vision-nexa-physical-ai-city-governance) | City intelligence | Sold to governments, not residents |

We found no resident-facing Toronto product combining these domains. That is absence of evidence from a
handful of searches, not proof.

### Differentiation, in order of importance

1. **Path-aware, not route-aware.** We compute the stations, stops and streets you use. A slow zone at
   Sheppard West does not matter if you board Line 1 at St Clair.
2. **Time-aware.** Closures publish daily work hours. One that works 09:00-15:00 is irrelevant to an
   08:15 drive, and we say so rather than alerting.
3. **Actionable.** "Take the 510 instead, about 6 min longer" comes from a real re-plan of your trip
   that avoids the problem, not from a language model's guess.
4. **Cross-domain.** Transit, roads, weather, planning applications and events share one model.
5. **Explains itself.** Every insight shows why you got it and links the official source.

## 3. Data availability

| Source | Access | Finding | MVP |
|---|---|---|---|
| TTC GTFS-RT alerts, `gtfsrt.ttc.ca` | Open, no key | 23 alerts; subway file empty although slow zones existed | Yes |
| TTC live alerts JSON, `alerts.ttc.ca` | Open, undocumented | 24 alerts, incl. subway slow zones with station pairs and direction that GTFS-RT lacks | Yes, as a supplement; may change without notice |
| Road restrictions v3 | Open, no key | 1,403 records with polylines, impact, daily schedules. Some fields contain truncated JSON | Yes |
| Environment Canada `weather-alerts` | Open, no key | Polygons with issue/expiry times | Yes |
| Environment Canada city page and AQHI | Open, no key | Current conditions, forecast, air quality | Yes |
| Development applications (CKAN) | Open, daily | 26,779 rows, MTM zone 10 coordinates, public meeting dates | Yes, recent and open files only |
| Festivals & Events (CKAN) | Open, nightly | One **267 MB** JSON file, a row per occurrence. The lighter calendar API returns 403 | Yes, streamed, skipped when the ETag is unchanged |
| TTC GTFS static, Toronto Centreline, Intersections, Neighbourhoods | Open | Enough to route and geocode locally | Yes, compiled at build time |
| Ontario 511 | Needs a free key | Highway incidents | Later |
| TTC vehicle positions | Open | Live vehicles | Later (bunching, gaps) |
| Building permits | Open, daily | High volume, low signal | Later |
| Toronto Fire active incidents | Open | Includes medical calls by postal area | **No.** Privacy cost outweighs usefulness |

Two consequences:

- **No third party learns where you live.** Geocoding and routing run on open data in our own process.
- **Feeds fail in boring ways.** Empty files, truncated fields and undocumented endpoints are normal, so
  validation and "do not resolve everything because a feed came back empty" are core features.

## 4. Architecture

```
 schedule ──► pulse workflow (durable)
                │  ingest: one retryable step per source
                ▼
   source adapters: fetch ► validate ► normalize (CityEvent)
                ▼
   diff + upsert ──► event_changes (outbox: created / updated / resolved)
                ▼
   matcher (deterministic): PostGIS candidates ► path ► direction ► time ► score
                ▼
   per-user agent run (durable)
       policy ceiling ► LLM triage with typed tools ► grounding check
                ▼
   insights ► held until useful ► re-validated ► push / inbox / briefing
```

### Who decides what

| Deterministic | Language model |
|---|---|
| Parsing, validation, deduplication, change detection | Turning a sentence into a watch |
| Geometry, station segments, schedules, scoring | Judging borderline relevance against memory |
| Trip re-planning and time costs | Wording |
| Whether a push is *allowed* (budget, quiet hours) | Whether to *lower* an allowed push to the digest |
| Checking every citation | |

The model can lower an alert's urgency but not raise it, and cannot cite an event it was not given. **Without
a model key the product still works**, using the policy and templates.

### Agent harness

- **Durability:** Workflow SDK. Each fetch, model call and delivery is a checkpointed, retried step.
- **Idempotency:** unique keys on (watch, event, revision), and a lease so pulses do not overlap.
- **Memory:** `memories` rows, written by explicit feedback ("not useful") or by the agent through a
  typed tool. Users can see and delete each one.
- **Observability:** `agent_runs` and `agent_steps` record inputs, decisions, tokens and timings, shown at `/status`.
- **Evaluations:** `npm run eval` runs labelled scenarios for matching, goal parsing and grounding.

### Stack

Next.js, TypeScript, MapLibre with OpenFreeMap tiles, Postgres + PostGIS, Workflow SDK, AI SDK. Supabase
is the hosted database target. Locally the same SQL runs on PGlite with PostGIS, so there is nothing to install.

Accounts are an anonymous httpOnly session for the MVP: asking for an email before showing any value would
lose people. Email sign-in for multi-device use is Phase 2.

### Adding a city

A city is a `CityConfig`: bounds, timezone, sources, network file. Every table carries `city_id`. Adding one
means writing adapters that return `CityEvent[]` and running the network build on its GTFS and street data.

## 5. Phases

| Phase | Scope | Exit test |
|---|---|---|
| **1. MVP (this build)** | Six sources, live map with vehicles and timeline, map agent, neighbourhood and route following, commute and place watches, natural-language goals, agent triage, briefings, web push, evals, status page | A new user gets a correct, personal answer in under a minute |
| **2. Trust** | Hosted deployment, email sign-in, email digest, Ontario 511, feed-drift alerts, real user feedback | Over 60% of pushes marked useful; under 1 push per user per day |
| **3. Depth** | GO Transit, permits, council agenda items, calendar connection | Users keep notifications on after 30 days |
| **4. Second city** | One more city through `CityConfig` | No changes outside `lib/cities` and `lib/sources` |

### Main risks

- **Alert fatigue.** Default to the digest, cap pushes, and re-check each alert before sending it.
- **The undocumented TTC endpoint disappears.** GTFS-RT stays primary; the status page shows degradation.
- **Wrong path.** The user sees and picks the computed trip before anything is monitored.
