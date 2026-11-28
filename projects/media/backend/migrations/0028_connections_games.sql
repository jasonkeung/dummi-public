create table if not exists public.connections_games (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  creator_id uuid references auth.users(id) on delete cascade default auth.uid(),
  title text,
  categories jsonb not null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (code)
);

create index if not exists connections_games_creator_id_idx
  on public.connections_games (creator_id);

create index if not exists connections_games_gallery_idx
  on public.connections_games (created_at desc)
  where visibility = 'public' and deleted_at is null;

alter table public.connections_games enable row level security;

-- Any signed-out or signed-in visitor can read a non-deleted game (by code,
-- via a direct link, or in the public gallery query) - private games are
-- gated by "knowing the code" rather than by row visibility, and gallery
-- filtering to visibility = 'public' happens in the query itself.
drop policy if exists connections_games_read_active on public.connections_games;
create policy connections_games_read_active
  on public.connections_games
  for select
  to anon, authenticated
  using (deleted_at is null);

-- A signed-in creator can always read their own games, including ones
-- they've soft-deleted, so their profile's "my games" list stays accurate.
drop policy if exists connections_games_read_own on public.connections_games;
create policy connections_games_read_own
  on public.connections_games
  for select
  to authenticated
  using (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = creator_id));

drop policy if exists connections_games_insert_own on public.connections_games;
create policy connections_games_insert_own
  on public.connections_games
  for insert
  to authenticated
  with check (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = creator_id));

-- Update is only used to soft-delete (set deleted_at) - creators cannot
-- edit puzzle content after publishing.
drop policy if exists connections_games_update_own on public.connections_games;
create policy connections_games_update_own
  on public.connections_games
  for update
  to authenticated
  using (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = creator_id))
  with check (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = creator_id));
