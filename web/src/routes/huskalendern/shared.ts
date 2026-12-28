import { ClipboardCheck, FileText, House, Landmark, Percent, Wrench, type LucideIcon } from 'lucide-react'
import { amountText } from '../../lib/hushallsbudget-edit'
import { isJob, type HouseItem } from '../../lib/huskalendern'
import type { Ahead } from '../../lib/huskalendern-view'
import type { Lang, Messages } from '../../lib/i18n/lang'
import type { m } from './messages'
import type { Kind } from './types'

export type T = Messages<typeof m.sv>

const CATEGORY_ICON: Record<string, LucideIcon> = { underhåll: Wrench, avtal: FileText, besiktning: ClipboardCheck, övrigt: House }
export const iconOf = (item: Pick<HouseItem, 'category' | 'auto'>): LucideIcon =>
  item.auto ? (item.auto.source === 'rate-end' ? Percent : Landmark) : CATEGORY_ICON[item.category] ?? House
/** The categories that have a colour of their own. */
export const toneOf = (category: string) => ({ underhåll: 'work', besiktning: 'check', avtal: 'contract' }[category] ?? 'other')

export const kindOf = (item: HouseItem): Kind => (item.type === 'log' ? 'done' : isJob(item) ? 'job' : 'contract')

export const kr = (amount: number) => `${amountText(amount) || '0'} kr`

const written = (iso: string, lang: Lang, style: Intl.DateTimeFormatOptions) => {
  const date = new Date(iso + 'T00:00:00')
  return isNaN(date.getTime()) ? iso : date.toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', style).replace(/\.$/, '')
}
export const dayText = (iso: string, lang: Lang) => written(iso, lang, { day: 'numeric', month: 'short', year: 'numeric' })
export const monthText = (iso: string, lang: Lang) => written(iso, lang, { month: 'long', year: 'numeric' })
/** Without the year: the ring's month names. */
export const shortMonth = (month: number, lang: Lang) => written(`2026-${String(month + 1).padStart(2, '0')}-01`, lang, { month: 'short' })

/** When it is: a day, or a month for what is only worked out from the last time. */
export const whenText = (one: Pick<Ahead, 'date' | 'soft'>, t: T, lang: Lang) => (one.soft ? t.about(monthText(one.date, lang)) : dayText(one.date, lang))

/** How far off it is. */
export function dueText({ days, kind, item }: Pick<Ahead, 'days' | 'kind' | 'item'>, t: T): string {
  if (days < 0 || item.auto?.expired) return kind === 'contract' ? t.due.expired(Math.max(0, -days)) : t.due.overdue(-days)
  if (days === 0) return t.due.today
  if (days < 60) return t.due.days(days)
  const months = Math.round(days / 30.44)
  if (months < 23) return t.due.months(months)
  return t.due.years(Math.round(days / 365.25))
}
