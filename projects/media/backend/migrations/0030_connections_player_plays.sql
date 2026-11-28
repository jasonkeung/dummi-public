-- game_id has no FK "on delete" action tied to hard deletes because games
-- are always soft-deleted (connections_games.deleted_at); code/title are
-- denormalized snapshots so a play's history still reads fine even after
-- the game it points to is deleted.
create table if not exists public.connections_player_plays (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  game_id uuid references public.connections_games(id) on delete set null,
  code text not null,
  title text,
  won boolean not null default false,
  mistakes integer not null default 0,
  played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, code)
);

create index if not exists connections_player_plays_user_played_at_idx
  on public.connections_player_plays (user_id, played_at desc);

alter table public.connections_player_plays enable row level security;

drop policy if exists connections_player_plays_owner_all on public.connections_player_plays;
create policy connections_player_plays_owner_all
  on public.connections_player_plays
  for all
  to authenticated
  using (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id))
  with check (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id));
