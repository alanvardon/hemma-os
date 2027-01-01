import { useCallback, useEffect, useRef, useState } from 'react'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { useConfirm } from '../../components/useConfirm'
import { usePersonIdentity } from '../../components/usePersonIdentity'
import type { useUndo } from '../../components/useUndo'
import type { Payment } from '../../lib/manadsavslut'
import { settlementTransfer, transferOf, type SettlementConfirmation, type SettlementTransfer } from '../../lib/settlement-transfer'
import * as TransferStore from '../../lib/settlement-transfer-store'
import { shortDate } from '../loner-labels'
import { vm } from './views/messages'

/** The one who pays says that the transfer of a settlement is made. Only shown: no sum
 *  depends on it. */
export function useSettlementTransfers({ payments, undo, showToast, refresh }: {
  payments: readonly Payment[]
  undo: ReturnType<typeof useUndo>
  showToast: (text: string) => void
  refresh: () => Promise<void>
}) {
  const t = useMessages(vm).transfer
  const { lang } = useLang()
  const confirm = useConfirm()
  const { people, myPerson, status: identity } = usePersonIdentity()
  /** Null: not read, or it failed. Then nothing is said, never a guessed "waiting". */
  const [known, setKnown] = useState<ReadonlyMap<string, SettlementConfirmation> | null>(null)
  const [busy, setBusy] = useState(false)

  const latest = useRef(0)
  const load = useCallback(async () => {
    const mine = ++latest.current
    const rows = await TransferStore.list().catch(() => null)
    if (mine === latest.current) setKnown(rows)
  }, [])
  // Also when one is settled or opened again.
  useEffect(() => {
    void load()
    // An answer that comes after the page is closed, or after a newer question, is not used.
    return () => { latest.current++ }
  }, [load, payments])

  const statusOf = (payment: Payment): SettlementTransfer | null => known && settlementTransfer(payment, known.get(payment.id))
  /** Your own, or that of somebody without an account. The database has the same rule. */
  const isPayer = (payment: Payment) => {
    const from = transferOf(payment)?.from
    return !!from && identity === 'ready' && (myPerson?.slot === from || !people.find((one) => one.slot === from)?.assigned_email)
  }

  /** There is an account to send an email to. */
  const canRemind = (payment: Payment) => !!people.find((one) => one.slot === payment.from_person)?.assigned_email

  async function run(action: () => Promise<void>, failure: string) {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (error) {
      const code = error instanceof TransferStore.SettlementTransferError ? error.code : null
      // It changed since it was seen: show it as it is now.
      if (code === '40001' || code === 'P0002') { await refresh(); await load() }
      showToast(code === '40001' ? t.changed : code === '42501' ? t.notPayer : code === 'P0002' ? t.notThere : failure)
    } finally {
      setBusy(false)
    }
  }
  const takeBack = async (id: string) => { await TransferStore.undo(id); await load() }

  return {
    statusOf, isPayer, canRemind, busy,
    /** It waits for the one who looks at it. */
    isMyTurn: (payment: Payment) => isPayer(payment) && ['awaiting', 'stale'].includes(statusOf(payment)?.kind ?? ''),
    isConfirmed: (id: string) => !!known?.get(id)?.confirmed,
    /** For a list: made, or not yet. */
    textOf(payment: Payment): string | null {
      const status = statusOf(payment)
      if (status?.kind === 'confirmed') return t.done(shortDate(status.at, lang))
      return status?.kind === 'awaiting' || status?.kind === 'stale' ? t.awaiting : null
    },
    mark(payment: Payment) {
      const transfer = transferOf(payment)
      if (transfer) void run(async () => {
        await TransferStore.confirm(payment.id, transfer.from, transfer.amount)
        await load()
        undo.offer(t.marked, () => takeBack(payment.id))
      }, t.markFailed)
    },
    async unmark({ id }: Payment) {
      if (!await confirm({ title: t.undoTitle, message: t.undoMessage, confirmLabel: t.undo })) return
      await run(async () => { await takeBack(id); undo.clear(); showToast(t.unmarked) }, t.undoFailed)
    },
    /** The payer gets their own email again; the other one reminds them. */
    remind(payment: Payment, payer: string) {
      void run(async () => {
        const answer = await TransferStore.remind(payment.id)
        showToast(answer === 'already_queued' ? t.remindAlready : myPerson?.slot === payment.from_person ? t.resendQueued : t.remindQueued(payer))
      }, t.remindFailed)
    },
  }
}
export type SettlementTransfers = ReturnType<typeof useSettlementTransfers>
