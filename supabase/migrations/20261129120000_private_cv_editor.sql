-- CVs and design presets belong to the signed-in person. The composite keys
-- keep each account's revision history independent, even for matching UUIDs.
create table public.cv_documents (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 1048576
  ),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table public.cv_themes (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 1048576
  ),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

alter table public.cv_documents enable row level security;
alter table public.cv_themes enable row level security;

create policy cv_documents_owner_read on public.cv_documents
  for select to authenticated using (owner_id = (select auth.uid()));
create policy cv_themes_owner_read on public.cv_themes
  for select to authenticated using (owner_id = (select auth.uid()));

revoke all on public.cv_documents, public.cv_themes from public, anon, authenticated;
grant select on public.cv_documents, public.cv_themes to authenticated;

-- Include the expected owner in every mutation so an account switch between
-- preparing the draft and sending the request cannot save it to another user.
-- A repeated write of the same snapshot can recover a lost HTTP response,
-- but only while the record is still at the revision that write produced.
create function public.save_cv_document(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint, p_payload jsonb
)
returns bigint
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_revision bigint;
begin
  if p_owner_id is null or p_owner_id is distinct from auth.uid() then
    raise exception 'invalid CV owner' using errcode = '42501';
  end if;
  if p_id is null or p_expected_revision is null or p_expected_revision not between 0 and 9007199254740990
    or p_payload is null then
    raise exception 'invalid CV write' using errcode = '22023';
  end if;

  if p_expected_revision = 0 then
    insert into public.cv_documents(owner_id, id, payload)
    values (p_owner_id, p_id, p_payload)
    on conflict (owner_id, id) do nothing
    returning revision into v_revision;
  else
    update public.cv_documents
       set payload = p_payload, revision = revision + 1, updated_at = now()
     where owner_id = p_owner_id and id = p_id and revision = p_expected_revision
     returning revision into v_revision;
  end if;

  if v_revision is null then
    select revision into v_revision from public.cv_documents
     where owner_id = p_owner_id and id = p_id
       and revision = p_expected_revision + 1 and payload = p_payload;
  end if;
  if v_revision is null then
    raise exception 'CV revision conflict' using errcode = 'CV409';
  end if;
  return v_revision;
end;
$$;

create function public.save_cv_theme(
  p_owner_id uuid, p_id uuid, p_expected_revision bigint, p_payload jsonb
)
returns bigint
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_revision bigint;
begin
  if p_owner_id is null or p_owner_id is distinct from auth.uid() then
    raise exception 'invalid CV owner' using errcode = '42501';
  end if;
  if p_id is null or p_expected_revision is null or p_expected_revision not between 0 and 9007199254740990
    or p_payload is null then
    raise exception 'invalid CV write' using errcode = '22023';
  end if;

  if p_expected_revision = 0 then
    insert into public.cv_themes(owner_id, id, payload)
    values (p_owner_id, p_id, p_payload)
    on conflict (owner_id, id) do nothing
    returning revision into v_revision;
  else
    update public.cv_themes
       set payload = p_payload, revision = revision + 1, updated_at = now()
     where owner_id = p_owner_id and id = p_id and revision = p_expected_revision
     returning revision into v_revision;
  end if;

  if v_revision is null then
    select revision into v_revision from public.cv_themes
     where owner_id = p_owner_id and id = p_id
       and revision = p_expected_revision + 1 and payload = p_payload;
  end if;
  if v_revision is null then
    raise exception 'CV revision conflict' using errcode = 'CV409';
  end if;
  return v_revision;
end;
$$;

revoke all on function public.save_cv_document(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.save_cv_theme(uuid, uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.save_cv_document(uuid, uuid, bigint, jsonb) to authenticated;
grant execute on function public.save_cv_theme(uuid, uuid, bigint, jsonb) to authenticated;
