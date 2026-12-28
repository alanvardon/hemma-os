import { useMemo, useState } from 'react'
import type { useUndo } from '../../components/useUndo'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { BudgetState, Owner, Row } from '../../lib/hushallsbudget'
import { addCategory, addRow, changeRow, moveRow, removeCategory, removeRow, renameCategory, type BudgetList, type Place } from '../../lib/hushallsbudget-edit'
import { boxOf, fly } from '../../lib/page-motion'
import { defaultLabel } from '../hushallsbudgetDefaults'
import { bm } from './messages'
import { kr } from './shared'

/** Where the cost groups are found on the page, for what flies there. */
export const groupKey = (list: BudgetList, { owner, category }: Place) => `${list}-${category ?? owner}`
const groupBox = (key: string) => boxOf(document.querySelector(`.views [data-group="${CSS.escape(key)}"] .bu-group-sum`))

/** What can be done with the lines and the groups. Each removal and move can be undone. */
export function useLines({ state, edit, undo, nameOf, onOpenGroup }: {
  state: BudgetState | null
  edit: (change: (now: BudgetState) => BudgetState) => void
  undo: Pick<ReturnType<typeof useUndo>, 'offer'>
  nameOf: (owner: Owner) => string
  onOpenGroup: (key: string) => void
}) {
  const t = useMessages(bm)
  const { lang } = useLang()
  /** The line or group that was just added: it gets the focus. */
  const [fresh, setFresh] = useState<string | null>(null)
  return useMemo(() => {
    const categoryName = (id: string) => defaultLabel(state?.categories.find((one) => one.id === id)?.name ?? '', lang) || t.costs.noName
    const rowName = (row: Row) => defaultLabel(row.label, lang) || t.costs.noName
    const placeName = ({ owner, category }: Place) => (category ? categoryName(category) : t.line.own(nameOf(owner)))
    return {
      fresh, categoryName, rowName, placeName, personName: nameOf,
      /** Everywhere a line of this kind can be. */
      places: (list: BudgetList): Place[] => [
        ...(list === 'costs' ? (state?.categories ?? []).map(({ id }): Place => ({ owner: 'joint', category: id })) : []),
        { owner: 'a' }, { owner: 'b' },
      ],
      change: (list: BudgetList, id: string, change: Partial<Pick<Row, 'label' | 'amount'>>) => edit((now) => changeRow(now, list, id, change)),
      /** `label` and `amount` when they are known already: then nothing gets the focus. */
      add: (list: BudgetList, place: Place, label?: string, amount?: number): string => {
        const { id } = addRow(state!, list, place)
        edit((now) => addRow(now, list, place, label, amount).state)
        setFresh(label === undefined ? id : null)
        onOpenGroup(groupKey(list, place))
        return id
      },
      remove: (list: BudgetList, row: Row) => {
        const { undo: back } = removeRow(state!, list, row.id)
        edit((now) => removeRow(now, list, row.id).state)
        undo.offer(t.line.removed(rowName(row)), async () => edit(back))
      },
      move: (list: BudgetList, row: Row, place: Place, from?: Element | null) => {
        const { state: next, undo: back } = moveRow(state!, list, row.id, place)
        if (next === state) return
        void fly(boxOf(from), groupBox(groupKey(list, place)), { text: kr(row.amount), lift: 40 })
        edit((now) => moveRow(now, list, row.id, place).state)
        undo.offer(t.line.moved(rowName(row), placeName(place)), async () => edit(back))
      },
      addGroup: () => {
        const { id } = addCategory(state!)
        edit((now) => addCategory(now).state)
        setFresh(id)
        onOpenGroup(groupKey('costs', { owner: 'joint', category: id }))
      },
      renameGroup: (id: string, name: string) => edit((now) => renameCategory(now, id, name)),
      /** False when it is the last one. */
      removeGroup: (id: string): boolean => {
        const removed = removeCategory(state!, id)
        if (!removed) return false
        const name = categoryName(id)
        edit((now) => removeCategory(now, id)?.state ?? now)
        undo.offer(removed.moved ? t.costs.groupMoved(name, removed.moved, categoryName(removed.to.id)) : t.costs.groupRemoved(name), async () => edit(removed.undo))
        return true
      },
    }
  }, [state, edit, undo, nameOf, onOpenGroup, t, lang, fresh])
}
export type Lines = ReturnType<typeof useLines>
