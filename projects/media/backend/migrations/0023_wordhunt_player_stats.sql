create table if not exists public.wordhunt_player_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  games_played integer not null default 0,
  best_score integer not null default 0,
  best_word text not null default '',
  best_word_score integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create index if not exists wordhunt_player_stats_user_id_idx
  on public.wordhunt_player_stats (user_id);

alter table public.wordhunt_player_stats enable row level security;

drop policy if exists wordhunt_player_stats_owner_all on public.wordhunt_player_stats;
create policy wordhunt_player_stats_owner_all
  on public.wordhunt_player_stats
  for all
  to authenticated
  using (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id))
  with check (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id));
