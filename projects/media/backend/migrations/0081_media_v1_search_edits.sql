begin;

create extension if not exists vector;
set local search_path = public, extensions, pg_catalog;

create table public.media_speakers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  is_recurring boolean not null default true,
  voice_embedding vector(256),
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);

create table public.media_utterances (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null,
  start_ms bigint not null check (start_ms >= 0),
  end_ms bigint not null check (end_ms > start_ms),
  speaker_id uuid,
  diarization_label text,
  confidence real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  is_background boolean not null default false,
  language text not null default 'en' check (char_length(btrim(language)) between 2 and 20),
  text text not null check (btrim(text) <> ''),
  words jsonb not null default '[]',
  created_at timestamptz not null default now(),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade,
  foreign key (speaker_id) references public.media_speakers (id) on delete set null
);

create index media_utterances_asset_idx on public.media_utterances (owner_id, asset_id, start_ms);

alter table public.media_moments
  add column source_kind text not null default 'transcript'
    check (source_kind in ('transcript', 'visual', 'annotation')),
  add column metadata jsonb not null default '{}';

drop index media_moments_search_idx;
alter table public.media_moments drop column search_text;
alter table public.media_moments
  add column search_text tsvector generated always as (to_tsvector('simple'::regconfig, description)) stored;

create index media_moments_search_idx on public.media_moments using gin (search_text);
create index media_moments_asset_kind_idx on public.media_moments (owner_id, asset_id, source_kind, start_ms);

alter table public.media_edits alter column asset_id drop not null;
alter table public.media_edits
  add column title text not null default '' check (char_length(title) <= 200),
  add column status text not null default 'queued' check (status in ('draft', 'queued', 'rendering', 'ready', 'failed')),
  add column output_storage_key text,
  add column duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  add column error text,
  add column updated_at timestamptz not null default now(),
  add unique (owner_id, id),
  add check (status <> 'ready' or output_storage_key is not null);

create index media_edits_owner_created_idx on public.media_edits (owner_id, created_at desc, id desc);

create table public.media_caption_tracks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid,
  edit_id uuid,
  language text not null check (char_length(btrim(language)) between 2 and 20),
  format text not null default 'vtt' check (format in ('vtt', 'srt')),
  include_background boolean not null default false,
  content text not null,
  created_at timestamptz not null default now(),
  check ((asset_id is not null) <> (edit_id is not null)),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade,
  foreign key (owner_id, edit_id) references public.media_edits (owner_id, id) on delete cascade
);

create unique index media_caption_tracks_asset_unique
  on public.media_caption_tracks (owner_id, asset_id, language, format, include_background)
  where asset_id is not null;
create unique index media_caption_tracks_edit_unique
  on public.media_caption_tracks (owner_id, edit_id, language, format, include_background)
  where edit_id is not null;

alter table public.media_jobs alter column asset_id drop not null;
alter table public.media_jobs
  add column edit_id uuid,
  add column payload jsonb not null default '{}',
  add check ((asset_id is not null) <> (edit_id is not null)),
  add foreign key (owner_id, edit_id) references public.media_edits (owner_id, id) on delete cascade;

alter table public.media_jobs drop constraint media_jobs_owner_id_asset_id_job_type_key;

create unique index media_jobs_asset_unique
  on public.media_jobs (owner_id, asset_id, job_type)
  where asset_id is not null;
create unique index media_jobs_edit_unique
  on public.media_jobs (owner_id, edit_id, job_type)
  where edit_id is not null;

alter table public.media_speakers enable row level security;
alter table public.media_utterances enable row level security;
alter table public.media_caption_tracks enable row level security;

revoke all on table public.media_speakers from public, anon, authenticated;
revoke all on table public.media_utterances from public, anon, authenticated;
revoke all on table public.media_caption_tracks from public, anon, authenticated;

grant select, insert, update, delete on table public.media_speakers to service_role;
grant select, insert, update, delete on table public.media_utterances to service_role;
grant select, insert, update, delete on table public.media_caption_tracks to service_role;

grant select on table public.media_speakers to authenticated;
grant select on table public.media_utterances to authenticated;
grant select on table public.media_caption_tracks to authenticated;

create policy owner_read on public.media_speakers
  for select to authenticated using (owner_id = (select auth.uid()));
create policy owner_read on public.media_utterances
  for select to authenticated using (owner_id = (select auth.uid()));
create policy owner_read on public.media_caption_tracks
  for select to authenticated using (owner_id = (select auth.uid()));

create function public.search_media_moments(
  p_owner_id uuid,
  p_query_text text default null,
  p_query_embedding vector(1536) default null,
  p_source_kind text default null,
  p_asset_id uuid default null,
  p_limit integer default 20
)
returns table (
  id uuid,
  asset_id uuid,
  start_ms bigint,
  end_ms bigint,
  source_kind text,
  description text,
  metadata jsonb,
  score double precision
)
language sql
set search_path = public, extensions, pg_catalog
as $$
  select
    m.id,
    m.asset_id,
    m.start_ms,
    m.end_ms,
    m.source_kind,
    m.description,
    m.metadata,
    (
      coalesce(
        case
          when m.embedding is not null and p_query_embedding is not null
          then 1 - (m.embedding <=> p_query_embedding)
        end,
        0::double precision
      )
      +
      coalesce(
        case
          when nullif(btrim(coalesce(p_query_text, '')), '') is not null
          then ts_rank_cd(m.search_text, websearch_to_tsquery('simple'::regconfig, p_query_text))
        end,
        0::double precision
      )
    )::double precision as score
  from public.media_moments m
  where m.owner_id = p_owner_id
    and (p_source_kind is null or m.source_kind = p_source_kind)
    and (p_asset_id is null or m.asset_id = p_asset_id)
    and (
      (p_query_embedding is not null and m.embedding is not null)
      or (
        nullif(btrim(coalesce(p_query_text, '')), '') is not null
        and m.search_text @@ websearch_to_tsquery('simple'::regconfig, p_query_text)
      )
    )
  order by score desc, m.start_ms asc
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

revoke execute on function public.search_media_moments(uuid, text, vector, text, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.search_media_moments(uuid, text, vector, text, uuid, integer)
  to service_role;

create or replace function public.register_media_asset(
  p_owner_id uuid, p_storage_key text, p_sha256 text, p_filename text,
  p_media_type text, p_content_type text, p_size_bytes bigint, p_etag text,
  p_status text, p_captured_at timestamptz, p_device_id uuid
) returns public.media_assets
language plpgsql
set search_path = ''
as $$
declare
  asset public.media_assets;
begin
  insert into public.media_assets (
    owner_id, storage_key, sha256, filename, media_type, content_type,
    size_bytes, etag, status, captured_at, device_id
  ) values (
    p_owner_id, p_storage_key, p_sha256, p_filename, p_media_type, p_content_type,
    p_size_bytes, p_etag, p_status, p_captured_at, p_device_id
  ) on conflict do nothing
  returning * into asset;

  if not found then
    select a.* into asset
    from public.media_assets a
    where a.owner_id = p_owner_id
      and (a.storage_key = p_storage_key or a.sha256 = p_sha256)
    order by (a.storage_key = p_storage_key) desc
    limit 1;
    if not found or (p_status = 'verified' and (
      asset.sha256 is distinct from p_sha256
      or asset.status <> 'verified'
      or asset.size_bytes <> p_size_bytes
      or asset.etag <> p_etag
    )) then
      raise exception using errcode = '23505', message = 'Media asset conflicts with existing catalog entry';
    end if;
  end if;

  insert into public.media_jobs (owner_id, asset_id, job_type)
  values (asset.owner_id, asset.id, 'extract_metadata'), (asset.owner_id, asset.id, 'generate_proxy')
  on conflict (owner_id, asset_id, job_type) where asset_id is not null do nothing;
  return asset;
end;
$$;

commit;
