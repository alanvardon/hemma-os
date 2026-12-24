-- Plan 170, stage 5 — keep no planner statistics on the contents of the bank inbox.
--
-- Postgres keeps a sample of every column (common values, ranges) to plan its
-- queries, and its row estimates are built from that sample. The sample covers
-- the whole table, so row security does not apply to it. Waiting purchases are
-- private to one user, also within the household. The columns that describe a
-- purchase therefore keep no sample: text, date and amount.
--
-- Both halves are needed. `set statistics 0` stops new samples. Rewriting a
-- column to the type it already has removes the one that was collected before.
--
-- Nothing else changes: no rows, types, constraints, grants or policies. The
-- queries on this table go by user, state and id, whose statistics stay, and it
-- holds a few hundred rows, so they don't get slower.
--
-- Undo, in a new migration (the next ANALYZE collects samples again):
--   alter table public.bank_inbox
--     alter column description set statistics default,
--     alter column date_purchased set statistics default,
--     alter column charge set statistics default;
alter table public.bank_inbox
  alter column description type text,
  alter column date_purchased type date,
  alter column charge type numeric(12,2),
  alter column description set statistics 0,
  alter column date_purchased set statistics 0,
  alter column charge set statistics 0;
