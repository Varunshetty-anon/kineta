-- Kineta cloud schema for Supabase (free tier is enough).
-- Applied via Supabase MCP or SQL Editor: Authentication -> Sign In / Providers -> enable "Allow anonymous sign-ins"
-- (or use email + password in the app's cloud settings instead).

-- ---------------------------------------------------------------- per-user data
create table if not exists public.kineta_profiles (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  taste      jsonb not null default '{}'::jsonb,   -- taste engine affinities, islands & sonic vector
  genome     jsonb not null default '{}'::jsonb,   -- style genome: learned weights + bred scenes (show/genome.js)
  prefs      jsonb not null default '{}'::jsonb,
  device     text,
  updated_at timestamptz not null default now()
);

create table if not exists public.kineta_tracks (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  track_id   text not null,
  data       jsonb not null,                       -- metadata only (title, artist, source ids, liked, plays...)
  updated_at timestamptz not null default now(),
  primary key (user_id, track_id)
);

create table if not exists public.kineta_plays (
  id        bigserial primary key,
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  track_id  text not null,
  listened  real,
  duration  real,
  reason    text,                                  -- ended | skip | switch | stop | dj
  at        timestamptz not null default now()
);
create index if not exists kineta_plays_track_at on public.kineta_plays (track_id, at desc);
create index if not exists kineta_plays_user_id  on public.kineta_plays (user_id);

-- ---------------------------------------------------------------- shared community catalog
-- Every install contributes the online tracks it discovers; everyone can read it.
create table if not exists public.kineta_catalog (
  track_id  text primary key,
  source    text not null,                         -- 'audius'
  title     text,
  artist    text,
  data      jsonb not null,                        -- normalized track record (stream url, cover, tags, bpm...)
  added_by  uuid default auth.uid(),
  added_at  timestamptz not null default now()
);
create index if not exists kineta_catalog_added_by on public.kineta_catalog (added_by);

-- ---------------------------------------------------------------- data API grants
grant select, insert, update, delete on public.kineta_profiles, public.kineta_tracks, public.kineta_plays, public.kineta_catalog to authenticated;
grant usage, select on sequence public.kineta_plays_id_seq to authenticated;

-- ---------------------------------------------------------------- row level security
alter table public.kineta_profiles enable row level security;
alter table public.kineta_tracks   enable row level security;
alter table public.kineta_plays    enable row level security;
alter table public.kineta_catalog  enable row level security;

drop policy if exists "own profile" on public.kineta_profiles;
create policy "own profile" on public.kineta_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own tracks" on public.kineta_tracks;
create policy "own tracks" on public.kineta_tracks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own plays read" on public.kineta_plays;
create policy "own plays read" on public.kineta_plays for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own plays write" on public.kineta_plays;
create policy "own plays write" on public.kineta_plays for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "catalog read" on public.kineta_catalog;
create policy "catalog read" on public.kineta_catalog for select to authenticated using (true);
drop policy if exists "catalog add" on public.kineta_catalog;
create policy "catalog add" on public.kineta_catalog for insert to authenticated with check (added_by = (select auth.uid()));
drop policy if exists "catalog update" on public.kineta_catalog;
create policy "catalog update" on public.kineta_catalog for update to authenticated
  using (added_by = (select auth.uid())) with check (added_by = (select auth.uid()));

-- ---------------------------------------------------------------- community "hot" list
-- Aggregates real listens (>30 s, last 14 days) across all users without exposing who listened.
create or replace function public.kineta_hot_tracks(lim int default 40)
returns table (track_id text, listens bigint, listeners bigint)
language plpgsql security definer set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated';
  end if;
  return query
  select p.track_id, count(*)::bigint as listens, count(distinct p.user_id)::bigint as listeners
  from public.kineta_plays p
  join public.kineta_catalog c on c.track_id = p.track_id
  where p.at > now() - interval '14 days' and coalesce(p.listened, 0) > 30
  group by p.track_id
  order by listeners desc, listens desc
  limit least(lim, 200);
end;
$$;
revoke all on function public.kineta_hot_tracks(int) from public, anon;
grant execute on function public.kineta_hot_tracks(int) to authenticated;
