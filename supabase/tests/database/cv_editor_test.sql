begin;

create extension if not exists pgtap with schema extensions;
select plan(58);

insert into auth.users(id, email) values
  ('71000000-0000-4000-8000-000000000001', 'cv-owner@example.invalid'),
  ('71000000-0000-4000-8000-000000000002', 'cv-partner@example.invalid');
insert into public.households(id, name)
values ('71000000-0000-4000-8000-000000000003', 'CV isolation fixture');
insert into public.household_members(household_id, user_id, role) values
  ('71000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000001', 'owner'),
  ('71000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000002', 'member');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is(public.save_cv_document(
  '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 0,
  '{"title":"Fictional master","sections":[{"id":"experience"}]}'
), 1::bigint, 'an owner can create a document');
select is(public.save_cv_document(
  '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 0,
  '{"title":"Fictional master","sections":[{"id":"experience"}]}'
), 1::bigint, 'retrying a completed insert with the same payload returns its revision');

select is(public.save_cv_theme(
  '71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 0,
  '{"name":"Synthetic theme","theme":{"colors":{"banner":"#19345C"}}}'
), 1::bigint, 'an owner can create a separate theme');
select is((select count(*) from public.cv_documents), 1::bigint, 'an owner can read their document');
select is((select count(*) from public.cv_themes), 1::bigint, 'an owner can read their theme');
select is(
  (select payload #>> '{sections,0,id}' from public.cv_documents),
  'experience',
  'nested document content round-trips'
);

select is(public.save_cv_document(
  '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 1,
  '{"title":"Fictional copy"}'
), 2::bigint, 'a matching revision updates document content');
select is(public.save_cv_document(
  '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 1,
  '{"title":"Fictional copy"}'
), 2::bigint, 'retrying a completed update with the same payload returns its revision');
select throws_ok(
  $$select public.save_cv_document(
    '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 1,
    '{"title":"Outdated edit"}'
  )$$,
  'CV409', 'CV revision conflict', 'a stale document edit cannot overwrite the winner'
);
select is(
  (select payload ->> 'title' from public.cv_documents),
  'Fictional copy',
  'the revision conflict leaves the winning document untouched'
);

select is(public.save_cv_theme(
  '71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 1,
  '{"name":"Fictional wine","theme":{"colors":{"banner":"#5B1925"}}}'
), 2::bigint, 'a matching revision updates a saved theme');
select throws_ok(
  $$select public.save_cv_theme(
    '71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 1,
    '{"name":"Outdated theme"}'
  )$$,
  'CV409', 'CV revision conflict', 'a stale theme edit cannot overwrite the winner'
);
select is((select payload ->> 'name' from public.cv_themes), 'Fictional wine', 'the winning theme is intact');

select throws_ok(
  $$update public.cv_documents set revision = 6$$,
  '42501', 'permission denied for table cv_documents', 'even the owner cannot bypass document revisions'
);
select throws_ok(
  $$update public.cv_themes set revision = 6$$,
  '42501', 'permission denied for table cv_themes', 'even the owner cannot bypass theme revisions'
);
select throws_ok(
  $$select public.save_cv_document(
    '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 2, '[]'
  )$$,
  '23514', null, 'a malformed root payload cannot replace a valid document'
);

select set_config('request.jwt.claims',
  '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select count(*) from public.cv_documents), 0::bigint, 'a partner in the same household cannot see the CV');
select is((select count(*) from public.cv_themes), 0::bigint, 'a partner in the same household cannot see the theme');
select throws_ok(
  $$select public.save_cv_document(
    '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 2, '{}'
  )$$,
  '42501', 'invalid CV owner', 'the document RPC rejects an impersonated owner'
);
select throws_ok(
  $$select public.save_cv_theme(
    '71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 2, '{}'
  )$$,
  '42501', 'invalid CV owner', 'the theme RPC rejects an impersonated owner'
);
select throws_ok(
  $$select public.save_cv_document(
    '71000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000001', 2, '{}'
  )$$,
  'CV409', 'CV revision conflict', 'the same document ID does not address another owner’s row'
);
select is(public.save_cv_document(
  '71000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000001', 0,
  '{"title":"Partner copy"}'
), 1::bigint, 'the same ID can be used independently by another owner');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok(
  $$select * from public.cv_documents$$,
  '42501', 'permission denied for table cv_documents', 'anonymous users lack document read privileges'
);
select throws_ok(
  $$select * from public.cv_themes$$,
  '42501', 'permission denied for table cv_themes', 'anonymous users lack theme read privileges'
);
select throws_ok(
  $$select public.save_cv_document(
    '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 0, '{}'
  )$$,
  '42501', 'permission denied for function save_cv_document', 'anonymous users cannot call the document writer'
);
select throws_ok(
  $$select public.save_cv_theme(
    '71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 0, '{}'
  )$$,
  '42501', 'permission denied for function save_cv_theme', 'anonymous users cannot call the theme writer'
);

select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 1)$$,
  '42501', 'permission denied for function delete_cv_document', 'anonymous users cannot call the document delete'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 1)$$,
  '42501', 'permission denied for function delete_cv_theme', 'anonymous users cannot call the theme delete'
);

-- Delete: hard, revision-checked and owner-scoped; copies survive their master.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  public.save_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 0, '{"title":"Fictional deletable master"}'),
  1::bigint, 'fixture: an owner creates a master to delete'
);
select is(
  public.save_cv_document(
    '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000003', 0,
    '{"title":"Fictional tailored copy","sourceId":"72000000-0000-4000-8000-000000000002"}'
  ),
  1::bigint, 'fixture: an owner creates a copy of that master'
);
select is(
  public.save_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 0, '{"name":"Fictional deletable theme"}'),
  1::bigint, 'fixture: an owner creates a theme to delete'
);
select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', null, 1)$$,
  '22023', 'invalid CV delete', 'a document delete without an ID is rejected'
);
select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', null)$$,
  '22023', 'invalid CV delete', 'a document delete without a revision is rejected'
);
select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 0)$$,
  '22023', 'invalid CV delete', 'a document delete below revision 1 is rejected'
);
select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 9007199254740992)$$,
  '22023', 'invalid CV delete', 'a document delete above the safe revision range is rejected'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', null, 1)$$,
  '22023', 'invalid CV delete', 'a theme delete without an ID is rejected'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', null)$$,
  '22023', 'invalid CV delete', 'a theme delete without a revision is rejected'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 0)$$,
  '22023', 'invalid CV delete', 'a theme delete below revision 1 is rejected'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 9007199254740992)$$,
  '22023', 'invalid CV delete', 'a theme delete above the safe revision range is rejected'
);
select is(
  public.save_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 1, '{"title":"Fictional newer master"}'),
  2::bigint, 'another tab saves the master to revision 2'
);
select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 1)$$,
  'CV409', 'CV revision conflict', 'a stale document delete raises a revision conflict'
);
select is(
  (select revision from public.cv_documents where id = '72000000-0000-4000-8000-000000000002'),
  2::bigint, 'the stale delete leaves the newer document in place'
);
select is(
  public.save_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 1, '{"name":"Fictional newer theme"}'),
  2::bigint, 'another tab saves the theme to revision 2'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 1)$$,
  'CV409', 'CV revision conflict', 'a stale theme delete raises a revision conflict'
);
select is(
  (select revision from public.cv_themes where id = '73000000-0000-4000-8000-000000000002'),
  2::bigint, 'the stale delete leaves the newer theme in place'
);
select set_config('request.jwt.claims',
  '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 2)$$,
  '42501', 'invalid CV owner', 'the document delete rejects an impersonated owner'
);
select throws_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 2)$$,
  '42501', 'invalid CV owner', 'the theme delete rejects an impersonated owner'
);
select lives_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000002', 2)$$,
  'another account deleting a document ID it does not own is a no-op'
);
select lives_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000002', '73000000-0000-4000-8000-000000000002', 2)$$,
  'another account deleting a theme ID it does not own is a no-op'
);
select set_config('request.jwt.claims',
  '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  (select revision from public.cv_documents where id = '72000000-0000-4000-8000-000000000002'),
  2::bigint, 'another account cannot delete the owner’s document'
);
select is(
  (select revision from public.cv_themes where id = '73000000-0000-4000-8000-000000000002'),
  2::bigint, 'another account cannot delete the owner’s theme'
);
select lives_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 2)$$,
  'an owner deletes their document at the current revision'
);
select is(
  (select count(*) from public.cv_documents where id = '72000000-0000-4000-8000-000000000002'),
  0::bigint, 'the deleted document is gone'
);
select is(
  (select payload ->> 'sourceId' from public.cv_documents where id = '72000000-0000-4000-8000-000000000003' and revision = 1),
  '72000000-0000-4000-8000-000000000002', 'deleting a master leaves its copy untouched'
);
select lives_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 2)$$,
  'an owner deletes their theme at the current revision'
);
select is(
  (select count(*) from public.cv_themes where id = '73000000-0000-4000-8000-000000000002'),
  0::bigint, 'the deleted theme is gone'
);
select lives_ok(
  $$select public.delete_cv_document('71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 2)$$,
  'retrying a completed document delete succeeds'
);
select lives_ok(
  $$select public.delete_cv_theme('71000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', 2)$$,
  'retrying a completed theme delete succeeds'
);

select * from finish();
rollback;
