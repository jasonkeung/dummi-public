create table if not exists public.wordhunt_player_games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  game_id text not null,
  letters jsonb not null default '[]'::jsonb,
  grid_size integer not null default 5,
  score integer not null default 0,
  found_words jsonb not null default '[]'::jsonb,
  played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, game_id)
);

create index if not exists wordhunt_player_games_user_played_at_idx
  on public.wordhunt_player_games (user_id, played_at desc);

alter table public.wordhunt_player_games enable row level security;

drop policy if exists wordhunt_player_games_owner_all on public.wordhunt_player_games;
create policy wordhunt_player_games_owner_all
  on public.wordhunt_player_games
  for all
  to authenticated
  using (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id))
  with check (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id));
