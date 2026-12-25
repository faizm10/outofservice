-- CityPulse schema. Runs unchanged on Supabase and on the embedded PGlite used for local development.
create extension if not exists postgis;

create table if not exists events (
  id            text primary key,
  city_id       text not null,
  source        text not null,
  category      text not null,
  kind          text not null,
  severity      smallint not null check (severity between 0 and 4),
  title         text not null,
  summary       text not null default '',
  starts_at     timestamptz,
  ends_at       timestamptz,
  schedule      jsonb,
  geom          geometry(Geometry, 4326),
  transit       jsonb,
  tags          text[] not null default '{}',
  url           text,
  content_hash  text not null,
  revision      integer not null default 1,
  status        text not null default 'active' check (status in ('active', 'resolved')),
  first_seen_at timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  resolved_at   timestamptz
);
create index if not exists events_geog_idx on events using gist ((geom::geography));
create index if not exists events_active_idx on events (city_id, category) where status = 'active';
create index if not exists events_source_idx on events (source, status);

-- Outbox. Written in the same transaction as the event; consumed by the matcher.
create table if not exists event_changes (
  id           bigint generated always as identity primary key,
  city_id      text not null,
  event_id     text not null references events (id) on delete cascade,
  revision     integer not null,
  change       text not null check (change in ('created', 'updated', 'resolved')),
  escalated    boolean not null default false,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists event_changes_pending_idx on event_changes (city_id, id) where processed_at is null;

create table if not exists source_state (
  city_id        text not null,
  source         text not null,
  etag           text,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error     text,
  failures       integer not null default 0,
  item_count     integer not null default 0,
  rejected_count integer not null default 0,
  note           text,
  meta           jsonb not null default '{}',
  primary key (city_id, source)
);

create table if not exists users (
  id           uuid primary key default gen_random_uuid(),
  city_id      text not null,
  token_hash   text not null unique,
  settings     jsonb not null default '{}',
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists commutes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  data       jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists watches (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  goal       text not null,
  spec       jsonb not null,
  -- Coarse search area. Null means city-wide or route-only.
  geom       geometry(Geometry, 4326),
  radius_m   integer not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists watches_user_idx on watches (user_id) where active;
create index if not exists watches_geog_idx on watches using gist ((geom::geography));

create table if not exists insights (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users (id) on delete cascade,
  watch_id      uuid not null references watches (id) on delete cascade,
  event_id      text not null references events (id) on delete cascade,
  revision      integer not null,
  score         real not null,
  ceiling       text not null check (ceiling in ('notify', 'digest', 'suppress')),
  decision      text not null check (decision in ('pending', 'notify', 'digest', 'suppress')),
  decided_by    text not null default 'policy',
  headline      text not null,
  body          text not null default '',
  action        text,
  reasons       jsonb not null default '[]',
  evidence      jsonb not null default '{}',
  deliver_after timestamptz,
  delivered_at  timestamptz,
  cancelled_at  timestamptz,
  feedback      text check (feedback in ('useful', 'not_useful')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (watch_id, event_id)
);
create index if not exists insights_user_idx on insights (user_id, created_at desc);
create index if not exists insights_due_idx on insights (deliver_after) where decision = 'notify' and delivered_at is null and cancelled_at is null;

create table if not exists memories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  kind       text not null check (kind in ('mute', 'preference', 'fact')),
  content    text not null,
  rule       jsonb not null default '{}',
  source     text not null default 'user',
  created_at timestamptz not null default now(),
  unique (user_id, kind, content)
);

create table if not exists briefings (
  user_id    uuid not null references users (id) on delete cascade,
  day        date not null,
  content    jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null references users (id) on delete cascade,
  keys       jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists agent_runs (
  id          uuid primary key default gen_random_uuid(),
  city_id     text not null,
  user_id     uuid references users (id) on delete cascade,
  kind        text not null,
  status      text not null default 'running',
  workflow_id text,
  stats       jsonb not null default '{}',
  error       text,
  started_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists agent_runs_recent_idx on agent_runs (city_id, started_at desc);

create table if not exists agent_steps (
  id         bigint generated always as identity primary key,
  run_id     uuid not null references agent_runs (id) on delete cascade,
  name       text not null,
  detail     jsonb not null default '{}',
  ms         integer,
  created_at timestamptz not null default now()
);
create index if not exists agent_steps_run_idx on agent_steps (run_id, id);

create table if not exists leases (
  name       text primary key,
  holder     text not null,
  expires_at timestamptz not null
);

-- The app talks to Postgres from the server only. Enabling RLS with no policies keeps Supabase's
-- auto-generated REST API from exposing any of these tables to the anon key.
do $$
declare t text;
begin
  foreach t in array array['events','event_changes','source_state','users','commutes','watches','insights',
    'memories','briefings','push_subscriptions','agent_runs','agent_steps','leases'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
