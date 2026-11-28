create table if not exists public.connections_player_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  played integer not null default 0,
  wins integer not null default 0,
  current_streak integer not null default 0,
  max_streak integer not null default 0,
  mistake_distribution jsonb not null default '[0,0,0,0,0]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create index if not exists connections_player_stats_user_id_idx
  on public.connections_player_stats (user_id);

alter table public.connections_player_stats enable row level security;

drop policy if exists connections_player_stats_owner_all on public.connections_player_stats;
create policy connections_player_stats_owner_all
  on public.connections_player_stats
  for all
  to authenticated
  using (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id))
  with check (((select auth.uid() as uid) is not null) and ((select auth.uid() as uid) = user_id));
