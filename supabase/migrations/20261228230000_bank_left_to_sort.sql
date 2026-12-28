-- Month-end: how many bank purchases the OTHER person in the household has left
-- to sort, per calendar month.
--
-- Why. A purchase that has not been sorted is not in the month's sum. Undecided
-- rows are private to the card's owner (bank_inbox has owner policies only), so
-- the page could not tell a final sum from one that was still missing purchases.
--
-- What it shows (owner decision 2026-12-28): a count per month. Never which
-- purchases, what they cost, the day, or whose card they are on.
--   {"2026-11": 3, "2026-12": 1}   {} = nothing left   null = may not be told
--
-- Null for a caller without a household, and for one who has an authenticator app
-- and has not entered a code in this session: the same rule as for the rows
-- themselves (private.second_factor_ok).
--
-- Undo, in a new migration: drop function public.bank_left_to_sort();
-- The page then says that it can't see it. No data is changed.
create function public.bank_left_to_sort()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when private.current_household() is null or not private.second_factor_ok() then null
    else coalesce((
      select jsonb_object_agg(left_by_month.month, left_by_month.n)
        from (
          select to_char(i.date_purchased, 'YYYY-MM') as month, count(*) as n
            from public.bank_inbox i
            join public.bank_accounts a on a.id = i.account_id
            -- Somebody who has left the household is nobody's other person.
            join public.household_members m on m.user_id = i.user_id and m.household_id = a.household_id
           where a.household_id = private.current_household()
             and i.user_id <> auth.uid()
             and i.state = 'new'
           group by 1
        ) left_by_month
    ), '{}'::jsonb)
  end;
$$;

alter function public.bank_left_to_sort() owner to postgres;
revoke all on function public.bank_left_to_sort() from public, anon, authenticated;
grant execute on function public.bank_left_to_sort() to authenticated;
