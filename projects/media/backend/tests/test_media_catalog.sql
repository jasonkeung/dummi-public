begin;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');

set local role service_role;

do $$
declare
  owner_id constant uuid := '00000000-0000-0000-0000-000000000001';
  other_id constant uuid := '00000000-0000-0000-0000-000000000002';
  legacy_key constant text := 'Backup/DCIM/100MEDIA/DJI_0001.MP4';
  digest constant text := repeat('a', 64);
  verified_key constant text := 'originals/aa/' || digest || '.mp4';
  asset public.media_assets;
  repeated public.media_assets;
  job public.media_jobs;
begin
  asset := public.register_media_asset(
    owner_id, legacy_key, null, 'DJI_0001.MP4', 'video', 'video/mp4', 7, 'legacy-2', 'adopted', null, null
  );
  repeated := public.register_media_asset(
    owner_id, legacy_key, null, 'DJI_0001.MP4', 'video', 'video/mp4', 7, 'legacy-2', 'adopted', null, null
  );
  assert asset.id = repeated.id and asset.storage_key = legacy_key and asset.sha256 is null;
  assert (select count(*) from public.media_jobs where asset_id = asset.id) = 2;

  begin
    insert into public.media_derivatives (owner_id, asset_id, kind) values (other_id, asset.id, 'thumbnail');
    raise exception 'accepted a cross-owner asset reference';
  exception when foreign_key_violation then
    null;
  end;

  begin
    insert into public.media_derivatives (owner_id, asset_id, kind, status, storage_key)
    values (owner_id, asset.id, 'proxy', 'ready', legacy_key);
    raise exception 'accepted an original as a derivative';
  exception when check_violation then
    null;
  end;

  select * into strict job from public.claim_next_media_job('worker-1', array['generate_proxy']);
  assert job.asset_id = asset.id and job.job_type = 'generate_proxy';
  assert job.worker_id = 'worker-1' and job.status = 'running' and job.attempts = 1;
  assert not exists (select from public.claim_next_media_job('worker-2', array['generate_proxy']));

  repeated := public.register_media_asset(
    owner_id, verified_key, digest, 'new.mp4', 'video', 'video/mp4', 5, 'new-etag', 'verified', null, null
  );
  assert repeated.status = 'verified' and repeated.sha256 = digest;
  begin
    perform public.register_media_asset(
      owner_id, verified_key, digest, 'new.mp4', 'video', 'video/mp4', 6, 'new-etag', 'verified', null, null
    );
    raise exception 'accepted conflicting size for a verified digest';
  exception when unique_violation then
    null;
  end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

do $$
begin
  assert (select count(*) from public.media_assets) = 2;
  assert not has_table_privilege(current_user, 'public.media_assets', 'INSERT');
  assert not has_table_privilege(current_user, 'public.media_api_tokens', 'SELECT');
  assert not has_function_privilege(current_user, 'public.claim_next_media_job(text,text[])', 'EXECUTE');
  assert not has_function_privilege(
    current_user, 'public.register_media_asset(uuid,text,text,text,text,text,bigint,text,text,timestamptz,uuid)', 'EXECUTE'
  );
end;
$$;

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

do $$
begin
  assert not exists (select from public.media_assets);
end;
$$;

rollback;
