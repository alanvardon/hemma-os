import { useMemo } from 'react'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { usePersonIdentity } from '../../components/usePersonIdentity'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import type { Slot } from '../../lib/loner'
import { genitive } from '../loner-labels'
import { m } from '../Loner.messages'

export const SLOTS = ['a', 'b'] as const
export const otherOf = (slot: Slot): Slot => (slot === 'a' ? 'b' : 'a')

/** Who is who, and who may do what. The server decides the same (and enforces it). */
export function useWho(subs: readonly SalarySubmission[]) {
  const { editor: t, you } = useMessages(m)
  const { lang } = useLang()
  const { identity, people, myPerson, status } = usePersonIdentity()
  return useMemo(() => {
    const myId = identity?.myPersonId ?? null
    // From the household, not from what this tool once called them (D2/D3).
    const mine: Slot | null = myPerson?.slot ?? people.find((one) => one.id === myId)?.slot ?? null
    const personOf = (slot: Slot) => people.find((one) => one.slot === slot) ?? null
    const named = subs.find((row) => row.person_a_name || row.person_b_name)
    const names: Record<Slot, string> = {
      a: personOf('a')?.display_name || named?.person_a_name || 'Person A',
      b: personOf('b')?.display_name || named?.person_b_name || 'Person B',
    }
    // Until this is known nothing is offered, so that no button is shown and then taken away.
    const ready = status === 'ready'
    // Your own half, or that of somebody without an account (D2/D3).
    const canCreate = (slot: Slot) => ready && (mine === slot || (personOf(slot)?.assigned_email ?? null) === null)
    return {
      mine, ready, canCreate,
      name: (slot: Slot) => names[slot],
      /** "Väntar på dig" */
      nameOrYou: (slot: Slot) => (mine === slot ? you : names[slot]),
      /** As they were called when the month was finished. */
      nameIn: (row: SalarySubmission, slot: Slot) => (slot === 'a' ? row.person_a_name : row.person_b_name) || names[slot],
      isPayer: (row: SalarySubmission) => (row.transfer_from === 'a' || row.transfer_from === 'b') && canCreate(row.transfer_from),
      submitLabel: (slot: Slot) => (mine === slot ? t.submitOwn : t.submitFor(names[slot])),
      fillLabel: (slot: Slot) => (mine === slot ? t.fillOwn : t.fillFor(names[slot])),
      editLabel: (slot: Slot) => (mine === slot ? t.editOwn : t.editOther(genitive(names[slot], lang))),
    }
  }, [subs, identity, people, myPerson, status, t, you, lang])
}
export type Who = ReturnType<typeof useWho>
