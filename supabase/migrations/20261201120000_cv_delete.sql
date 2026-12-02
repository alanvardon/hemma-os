-- Let the signed-in person delete their own CVs and saved theme presets.
--
-- Decisions (plan 164, confirmed by the owner 2026-12-01):
-- * Hard delete. There is no trash bin; the JSON export is the backup.
-- * Deleting a master leaves its copies intact. Copies are independent
--   documents whose payload sourceId may then point at a missing master.
-- * Revision-checked. The caller states the revision it saw, so a tab that
--   missed a newer save gets CV409 instead of deleting newer work.
-- * A missing row is success, so retrying after a lost response does not error.
--
-- These RPCs are the only delete path: no table-level delete grant or policy.
create function public.delete_cv_document(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint
)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if p_owner_id is null or p_owner_id is distinct from auth.uid() then
    raise exception 'invalid CV owner' using errcode = '42501';
  end if;
  if p_id is null or p_expected_revision is null
    or p_expected_revision not between 1 and 9007199254740991 then
    raise exception 'invalid CV delete' using errcode = '22023';
  end if;

  delete from public.cv_documents
   where owner_id = p_owner_id and id = p_id and revision = p_expected_revision;

  if not found and exists (
    select 1 from public.cv_documents where owner_id = p_owner_id and id = p_id
  ) then
    raise exception 'CV revision conflict' using errcode = 'CV409';
  end if;
end;
$$;

create function public.delete_cv_theme(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint
)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if p_owner_id is null or p_owner_id is distinct from auth.uid() then
    raise exception 'invalid CV owner' using errcode = '42501';
  end if;
  if p_id is null or p_expected_revision is null
    or p_expected_revision not between 1 and 9007199254740991 then
    raise exception 'invalid CV delete' using errcode = '22023';
  end if;

  delete from public.cv_themes
   where owner_id = p_owner_id and id = p_id and revision = p_expected_revision;

  if not found and exists (
    select 1 from public.cv_themes where owner_id = p_owner_id and id = p_id
  ) then
    raise exception 'CV revision conflict' using errcode = 'CV409';
  end if;
end;
$$;

revoke all on function public.delete_cv_document(uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.delete_cv_theme(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.delete_cv_document(uuid, uuid, bigint) to authenticated;
grant execute on function public.delete_cv_theme(uuid, uuid, bigint) to authenticated;
