-- Kineta: private per-user media storage, so songs from your own files follow you to every device
-- (Windows <-> Mac). Each user can only read/write objects under their own user-id folder.
-- Run once in Supabase SQL Editor (safe to re-run).
insert into storage.buckets (id, name, public, file_size_limit)
values ('kineta-media', 'kineta-media', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "kineta media read own" on storage.objects;
drop policy if exists "kineta media insert own" on storage.objects;
drop policy if exists "kineta media update own" on storage.objects;
drop policy if exists "kineta media delete own" on storage.objects;

create policy "kineta media read own" on storage.objects for select to authenticated
  using (bucket_id = 'kineta-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "kineta media insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'kineta-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "kineta media update own" on storage.objects for update to authenticated
  using (bucket_id = 'kineta-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "kineta media delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'kineta-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
