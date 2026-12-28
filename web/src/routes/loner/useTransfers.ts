import { useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { useConfirm } from '../../components/useConfirm'
import type { useUndo } from '../../components/useUndo'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import * as salaryTransferStore from '../../lib/salary-transfer-store'
import { m } from '../Loner.messages'
import type { Salaries } from './useSalaries'
import type { Who } from './useWho'

/** Plan 172: the one who pays says that the transfer is made. It is only shown;
 *  no sum anywhere depends on it (D8). */
export function useTransfers({ salaries, who, undo, showToast }: {
  salaries: Salaries
  who: Who
  undo: ReturnType<typeof useUndo>
  showToast: (text: string) => void
}) {
  const t = useMessages(m).confirm
  const confirm = useConfirm()
  const [busy, setBusy] = useState<Record<string, boolean>>({})

  async function run(id: string, action: () => Promise<void>, failure: string) {
    if (busy[id]) return
    setBusy((now) => ({ ...now, [id]: true }))
    try {
      await action()
    } catch (error) {
      const code = error instanceof salaryTransferStore.SalaryTransferError ? error.code : null
      if (code === '40001') {
        // The figure changed since it was seen: show the new one and ask again.
        await Promise.all([salaries.reload(), salaries.reloadConfirmations()])
        showToast(t.changed)
      } else showToast(code === '42501' ? t.notPayer : failure)
    } finally {
      setBusy((now) => ({ ...now, [id]: false }))
    }
  }
  const takeBack = async (id: string) => {
    await salaryTransferStore.undo(id)
    await salaries.reloadConfirmations()
  }

  return {
    statusOf: salaries.transferOf,
    read: salaries.transfersRead,
    isPayer: who.isPayer,
    isBusy: (row: SalarySubmission) => !!row.id && busy[row.id] === true,
    mark(row: SalarySubmission) {
      const { id, transfer_from: from } = row
      if (!id || (from !== 'a' && from !== 'b')) return
      void run(id, async () => {
        await salaryTransferStore.confirm(id, from, row.transfer_amount)
        await salaries.reloadConfirmations()
        undo.offer(t.marked, () => takeBack(id))
      }, t.confirmFailed)
    },
    async takeBack(row: SalarySubmission) {
      const { id } = row
      if (!id || !(await confirm({ title: t.undoTitle, message: t.undoMessage, confirmLabel: t.undo }))) return
      await run(id, async () => {
        await takeBack(id)
        undo.clear()
        showToast(t.unmarked)
      }, t.undoFailed)
    },
    /** The payer sends their own email again; the other one reminds the payer (S15). */
    remind(row: SalarySubmission) {
      const { id, transfer_from: from } = row
      if (!id) return
      void run(id, async () => {
        const answer = await salaryTransferStore.resendEmail(id)
        const queued = !who.isPayer(row) && (from === 'a' || from === 'b') ? t.remindQueued(who.name(from)) : t.resendQueued
        showToast(answer === 'queued' ? queued : t.resendAlready)
      }, t.resendFailed)
    },
  }
}
export type Transfers = ReturnType<typeof useTransfers>
