import { useMemo, useRef, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import type { IncomeItem, SalarySubmission } from '../../lib/hushallsbudget'
import { loadBudget } from '../../lib/hushallsbudget-store'
import { replaceHalf, type MonthView, type Slot } from '../../lib/loner'
import { toPersistenceError } from '../../lib/persistence-error'
import * as salaryDraftsStore from '../../lib/salary-drafts-store'
import { SalaryHalfConflict, SalaryHalfForbidden, type SaveHalfStatus } from '../../lib/salary-drafts-store'
import * as salaryStore from '../../lib/salary-store'
import { monthsToChoose } from '../../lib/salary-year'
import { m } from '../Loner.messages'
import type { HalfTarget } from './EditPanel'
import type { Salaries } from './useSalaries'

/** Saves what is in the panel. Says what is wrong when the panel has to stay open for it. */
export type SaveHalf = (target: HalfTarget, month: string, items: IncomeItem[], note: string) => Promise<'conflict' | 'forbidden' | null>

/** What the budget says this person earns: the start of a new month. */
async function fromBudget(slot: Slot): Promise<IncomeItem[]> {
  try {
    const budget = await loadBudget()
    return (budget?.incomes ?? [])
      .filter((row) => (row.owner === 'b') === (slot === 'b'))
      .map(({ label, amount }) => ({ label, amount }))
  } catch { return [] }
}
const itemsOf = (row: SalarySubmission, slot: Slot): IncomeItem[] => (
  (row.income_items ?? []).filter((item) => item.owner === slot).map(({ label, amount }) => ({ label, amount })))

/** Opens one person's half of a month, and saves it: a new or waiting half in the
 *  drafts, one of a finished month in the month itself (plan 139). */
export function useHalfEditor({ thisMonth, salaries, showToast, onSaved, onEdited }: {
  thisMonth: string
  salaries: Salaries
  showToast: (text: string) => void
  onSaved: (status: SaveHalfStatus, slot: Slot, month: string) => void
  /** A finished month was changed. */
  onEdited: (rowId: string) => void
}) {
  const t = useMessages(m).msg
  const [target, setTarget] = useState<HalfTarget | null>(null)
  const key = useRef(0)
  const months = useMemo(() => monthsToChoose(thisMonth), [thisMonth])
  const open = (next: Omit<HalfTarget, 'key'>) => setTarget({ ...next, key: ++key.current })
  const close = () => setTarget(null)

  async function openNew(month: string, slot: Slot) {
    open({ mode: 'new', month, slot, items: await fromBudget(slot), note: '', draftUpdatedAt: null, rowId: null, otherTotal: null, notice: null })
  }
  function openFinished(row: SalarySubmission, slot: Slot, written?: { items: IncomeItem[]; note: string }) {
    open({
      mode: 'complete', month: row.month, slot, items: written?.items ?? itemsOf(row, slot), note: written?.note ?? row.note ?? '',
      draftUpdatedAt: null, rowId: row.id ?? null, otherTotal: (slot === 'a' ? row.income_b : row.income_a) || 0, notice: written ? t.alreadyLogged : null,
    })
  }
  function openHalf(view: MonthView, slot: Slot, row: SalarySubmission | null) {
    if (row) { openFinished(row, slot); return }
    const half = view.halves[slot]
    if (half) open({ mode: 'draft', month: view.month, slot, items: half.items, note: half.note ?? '', draftUpdatedAt: half.draftUpdatedAt, rowId: null, otherTotal: null, notice: null })
  }

  const save: SaveHalf = async (from, month, items, note) => {
    try {
      if (from.mode === 'complete') {
        // Read again, so that a change never starts from an old copy.
        const row = (await salaryStore.list()).find((one) => one.id === from.rowId)
        if (!row) { showToast(t.monthGone); return null }
        await salaryStore.update(replaceHalf(row, from.slot, items, note || null))
        close()
        void salaries.reload()
        if (from.rowId) onEdited(from.rowId)
        return null
      }
      const { status } = await salaryDraftsStore.saveHalf(month, from.slot, items, note || null, from.mode === 'draft' ? from.draftUpdatedAt : null)
      if (status === 'already_logged') {
        // The month was finished while this was written: keep it, as a change of the finished month.
        const row = (await salaries.reload()).find((view) => view.month === month)?.submission
        if (row) openFinished(row, from.slot, { items, note })
        else { close(); showToast(t.saveFailed) }
        return null
      }
      close()
      void salaries.reload()
      if (status === 'finalized') void salaries.reloadConfirmations()
      onSaved(status, from.slot, month)
      return null
    } catch (error) {
      if (error instanceof SalaryHalfConflict) return 'conflict'
      if (error instanceof SalaryHalfForbidden) return 'forbidden'
      // The app's own notice lets them choose which one to keep; here it stays written.
      if (from.mode === 'complete' && toPersistenceError(error).category === 'conflict') return 'conflict'
      showToast(t.saveFailed)
      return null
    }
  }

  /** After a conflict: opens again on what the server has now. */
  async function reopen(month: string, slot: Slot) {
    const view = (await salaries.reload()).find((one) => one.month === month)
    if (view?.submission || view?.halves[slot]) openHalf(view, slot, view.submission)
    else void openNew(month, slot)
  }

  return { target, months, openNew, openHalf, save, reopen, close }
}
