-- Plan 202 (Stage 1) — Bolånekoll: does the income surcharge apply to this
-- agreement? Lag (2026:226) abolished the extra 1 percentage point of
-- amortisation above 4.5x gross income for loans taken from 1 April 2026.
-- An older agreement keeps it until the bank agrees to a change, and only the
-- household knows whether that has happened, so the answer is stored:
--   * income_surcharge boolean, nullable, no default
--       true  = the surcharge applies
--       false = the bank has removed it, or it never applied
--       null  = not answered; the client derives the state from start_date
-- One value per agreement (public.mortgages), not per loan part: the
-- requirement follows the contract with the bank.
--
-- ROLLOUT: apply this migration BEFORE deploying the client that sends
-- income_surcharge. sync_apply_rows HARD-REJECTS a row carrying a key that is
-- not in private.sync_allowed_row_keys('mortgages') (errcode 22023), so the
-- other order makes every agreement edit fail to save. This order is safe:
-- today's client never sends the key, and an absent key leaves the column alone.
--
-- Additive + idempotent (safe to re-run). No backfill: every existing agreement
-- stays null = not answered, and no row revision changes. No RLS or grant
-- change: hh_all and the table-level grants already cover the new column, and
-- clients still have no insert/update/delete on mortgages.
--
-- Deliberately NOT re-declared:
-- * private.sync_apply_one_row builds its column list from the payload keys.
-- * public.sync_change_mortgage_bank names its insert columns, so the new
--   agreement gets null; public.sync_revert_mortgage_bank_change only updates
--   archived/end_date, so the reactivated agreement keeps its answer.

-- ── 1. Agreement column ─────────────────────────────────────────────────────
alter table public.mortgages add column if not exists income_surcharge boolean;
comment on column public.mortgages.income_surcharge is
  'Whether the pre-April-2026 extra 1 % amortisation (4.5x income) applies. Null = not answered.';

-- ── 2. Extend the sync column allowlist ─────────────────────────────────────
-- Plan-84 landmine: re-declared from the LATEST applied text
-- (20261125100000_attic_plans.sql §5). ONLY the mortgages array gains
-- 'income_surcharge'; every other arm is byte-identical.
create or replace function private.sync_allowed_row_keys(p_resource text)
returns text[] language sql immutable set search_path to '' as $$
  select case p_resource
    when 'scenarios' then array['id','created_at','name','saved_at','inputs','constants']
    when 'salary_submissions' then array['id','created_at','month','person_a_name','income_a','person_b_name','income_b','transfer_from','transfer_to','transfer_amount','equal_share','note','income_items']
    when 'monthend_items' then array['id','created_at','date_purchased','description','enter_amount','split','amount','fronted_by','owed_by','paid','pending','payment_id','note','personal_items','personal_a','personal_b']
    when 'monthend_payments' then array['id','created_at','item_ids','from_person','to_person','amount','period_label','note']
    when 'mortgage_loan_parts' then array['id','created_at','label','loan_number','start_balance','start_date','archived','mortgage_id','original_balance','original_date','planned_amortization','planned_amortization_start','planned_amortization_end']
    when 'mortgage_rate_periods' then array['id','created_at','loan_part_id','start_date','end_date','rate','rate_type']
    when 'mortgage_payments' then array['id','created_at','loan_part_id','date','kind','description','amount','balance_after','paid_by','source','is_insats','paid_split','mortgage_id']
    when 'mortgage_valuations' then array['id','created_at','date','value','note','is_purchase']
    when 'mortgage_contributions' then array['id','created_at','owner','date','amount','note']
    when 'mortgage_banks' then array['id','created_at','label','year_basis','year_basis_source','billing','billing_source','catalog_id','charge_basis','charge_basis_source']
    when 'mortgages' then array['id','created_at','bank_id','label','start_date','archived','end_date','income_surcharge']
    when 'house_items' then array['id','created_at','type','title','category','date','cost','vendor','interval_years','remind_days','notes']
    when 'attic_plans' then array['id','created_at','name','schema_version','plan']
  end
$$;
revoke all on function private.sync_allowed_row_keys(text) from public, anon, authenticated;
