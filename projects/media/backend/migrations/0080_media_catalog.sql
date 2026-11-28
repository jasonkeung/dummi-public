begin;

create extension if not exists vector;
set local search_path = public, extensions, pg_catalog;

create table public.media_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  auto_clear_verified boolean not null default false,
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid,
  storage_key text not null check (storage_key <> ''),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  filename text not null check (filename <> ''),
  media_type text not null check (media_type in ('video', 'image', 'audio')),
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  etag text not null check (etag <> ''),
  status text not null check (status in ('adopted', 'verified')),
  captured_at timestamptz,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  check (status <> 'verified' or sha256 is not null),
  unique (owner_id, id),
  unique (owner_id, storage_key),
  unique (owner_id, sha256),
  foreign key (owner_id, device_id) references public.media_devices (owner_id, id)
);

create index media_assets_library_idx
  on public.media_assets (owner_id, captured_at desc nulls last, created_at desc, id desc);
create index media_assets_device_idx on public.media_assets (owner_id, device_id);

create table public.media_derivatives (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null,
  kind text not null check (kind in ('thumbnail', 'proxy', 'audio')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'failed')),
  storage_key text,
  created_at timestamptz not null default now(),
  check (status <> 'ready' or storage_key is not null),
  check (storage_key = 'derivatives/' || asset_id || '/' || case kind
    when 'thumbnail' then 'thumb.jpg' when 'proxy' then 'proxy_720p.mp4' when 'audio' then 'audio.m4a'
  end),
  unique (owner_id, asset_id, kind),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade
);

create table public.media_collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);

create table public.media_collection_items (
  owner_id uuid not null references auth.users(id) on delete cascade,
  collection_id uuid not null,
  asset_id uuid not null,
  position integer not null default 0 check (position >= 0),
  created_at timestamptz not null default now(),
  primary key (owner_id, collection_id, asset_id),
  foreign key (owner_id, collection_id) references public.media_collections (owner_id, id) on delete cascade,
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade
);

create table public.media_annotations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null,
  body text not null check (btrim(body) <> ''),
  offset_ms bigint check (offset_ms >= 0),
  created_at timestamptz not null default now(),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade
);

create table public.media_moments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null,
  start_ms bigint not null check (start_ms >= 0),
  end_ms bigint not null check (end_ms > start_ms),
  description text not null default '',
  search_text tsvector generated always as (to_tsvector('english'::regconfig, description)) stored,
  embedding vector(1536),
  created_at timestamptz not null default now(),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade
);

create index media_moments_embedding_idx on public.media_moments using hnsw (embedding vector_cosine_ops);
create index media_moments_search_idx on public.media_moments using gin (search_text);

create table public.media_edits (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null,
  instructions jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade
);

create table public.media_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null,
  job_type text not null check (job_type <> ''),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts > 0),
  worker_id text,
  error text,
  available_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, asset_id, job_type),
  foreign key (owner_id, asset_id) references public.media_assets (owner_id, id) on delete cascade
);

create index media_jobs_queue_idx
  on public.media_jobs (available_at, created_at, id) where status = 'queued';

create table public.media_api_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null check (
    cardinality(scopes) > 0
    and array_position(scopes, null) is null
    and scopes <@ array['ingest:write', 'catalog:read', 'annotations:write', 'edits:write', 'media:presign']
  ),
  created_at timestamptz not null default now()
);

do $$
declare
  catalog_table text;
begin
  foreach catalog_table in array array[
    'media_devices', 'media_assets', 'media_derivatives', 'media_collections',
    'media_collection_items', 'media_annotations', 'media_moments', 'media_edits',
    'media_jobs', 'media_api_tokens'
  ] loop
    execute format('alter table public.%I enable row level security', catalog_table);
    execute format('revoke all on table public.%I from public, anon, authenticated', catalog_table);
    execute format('grant select, insert, update, delete on table public.%I to service_role', catalog_table);
    if catalog_table not in ('media_jobs', 'media_api_tokens') then
      execute format('grant select on table public.%I to authenticated', catalog_table);
      execute format(
        'create policy owner_read on public.%I for select to authenticated using (owner_id = (select auth.uid()))',
        catalog_table
      );
    end if;
  end loop;
end;
$$;

create function public.register_media_asset(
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
  on conflict (owner_id, asset_id, job_type) do nothing;
  return asset;
end;
$$;

create function public.claim_next_media_job(p_worker_id text, p_job_types text[])
returns setof public.media_jobs
language sql
set search_path = ''
as $$
  with candidate as (
    select id
    from public.media_jobs
    where status = 'queued'
      and available_at <= now()
      and attempts < max_attempts
      and job_type = any(p_job_types)
      and nullif(btrim(p_worker_id), '') is not null
    order by available_at, created_at, id
    limit 1
    for update skip locked
  )
  update public.media_jobs as job
  set status = 'running', worker_id = p_worker_id, claimed_at = now(), attempts = attempts + 1
  from candidate
  where job.id = candidate.id
  returning job.*;
$$;

revoke execute on function public.register_media_asset(uuid, text, text, text, text, text, bigint, text, text, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.register_media_asset(uuid, text, text, text, text, text, bigint, text, text, timestamptz, uuid)
  to service_role;
revoke execute on function public.claim_next_media_job(text, text[]) from public, anon, authenticated;
grant execute on function public.claim_next_media_job(text, text[]) to service_role;

commit;
