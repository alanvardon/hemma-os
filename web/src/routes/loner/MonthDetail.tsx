import type { ReactNode } from 'react'
import { ChevronRight, Mail } from 'lucide-react'
import { Money } from '../../components/AnimatedNumber'
import { Why } from '../../components/Explain'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import type { MonthView, Slot } from '../../lib/loner'
import type { ResultsEmailStatus } from '../../lib/salary-email-store'
import type { MonthEntry } from '../../lib/salary-year'
import { monthStatusText, monthTitle, shortDate, wasEdited } from '../loner-labels'
import { m } from '../Loner.messages'
import { kr } from './shared'
import SplitLines from './SplitLines'
import TransferState from './TransferState'
import type { ResultEmails } from './useResultEmails'
import type { Transfers } from './useTransfers'
import { otherOf, SLOTS, type Who } from './useWho'

export interface MonthTools {
  who: Who
  transfers: Transfers
  emails: ResultEmails
  emailStatus: ReadonlyMap<string, ResultsEmailStatus>
  onNew: (month: string, slot: Slot) => void
  onEdit: (view: MonthView, slot: Slot, row: SalarySubmission | null) => void
  onRemove: (row: SalarySubmission) => void
}

/** One month, however far it has come: what is owed, the two salaries, and what is left to do. */
export default function MonthDetail({ entry, who, transfers, emails, emailStatus, onNew, onEdit, onRemove, inYear = false, explain = false, figure }: MonthTools & {
  entry: MonthEntry
  /** Under the year's columns: smaller, and the month can be removed. */
  inYear?: boolean
  explain?: boolean
  figure?: (element: HTMLElement | null) => void
}) {
  const t = useMessages(m)
  const v = t.month
  const { lang } = useLang()
  const { view, row, duplicate } = entry
  const month = monthTitle(view.month, lang)
  const nameOf = (slot: Slot) => (row ? who.nameIn(row, slot) : who.name(slot))
  const missing = SLOTS.filter((slot) => !view.halves[slot])
  const moves = row !== null && (row.transfer_amount || 0) >= 0.5
  const from: Slot = row?.transfer_from === 'b' ? 'b' : 'a'
  // Your own first. What the headline's button is for isn't offered again below it.
  const asked = [who.mine, ...missing].find((slot): slot is Slot => slot !== null && missing.includes(slot) && who.canCreate(slot)) ?? null
  const totalOf = (slot: Slot) => (row ? (slot === 'a' ? row.income_a : row.income_b) || 0 : view.halves[slot]?.total ?? null)

  const say = (text: string, below?: ReactNode) => (<><p className="lo-say">{text}</p>{below && <p className="lo-below">{below}</p>}</>)
  const status = () => {
    if (row) return moves ? <p className="big" ref={figure}><Money value={row.transfer_amount} /></p> : <p className="lo-say">{v.even}</p>
    if (view.status === 'empty') return say(v.none, v.waitingHint)
    return say(monthStatusText(view, who.nameOrYou, t.status), view.status === 'zero_total' ? v.zeroHint : v.waitingHint)
  }
  const headline = moves ? v.pays(nameOf(from), nameOf(otherOf(from))) : null

  const mail = row?.id ? mailText(row, emailStatus.get(row.id)) : null
  /** `changed`: the month was changed after its last results email. One in the queue has it already. */
  function mailText(of: SalarySubmission, sent: ResultsEmailStatus | undefined): { text: string; changed: boolean } {
    if (sent?.queued) return { text: t.email.onTheWay, changed: false }
    const at = Date.parse(sent?.last_sent_at ?? ''), changedAt = Date.parse(of.updated_at ?? '')
    if (Number.isFinite(at) && changedAt > at) return { text: t.email.changed, changed: true }
    const date = shortDate(sent?.last_sent_at, lang)
    return { text: date ? t.email.lastSent(date) : '', changed: false }
  }

  return (
    <>
      <section className={'lo-month' + (inYear ? ' is-in-year' : '')} aria-label={month}>
        <div className="lo-top">
          <div>
            {inYear
              ? <><h2>{month}</h2>{headline && <p className="view-soft">{headline}</p>}</>
              : <h2 className="view-soft">{month}{headline && ' · ' + headline}</h2>}
            {status()}
            {row && row.equal_share > 0 && <p className="lo-share">{v.getEach(kr(row.equal_share))}</p>}
            {row && !moves && <p className="lo-below">{v.evenText}</p>}
          </div>
          {row && <TransferState key={entry.key} row={row} transfers={transfers} who={who} />}
          {asked && <button type="button" className="btn-go is-tall" onClick={() => onNew(view.month, asked)}>{who.submitLabel(asked)}</button>}
        </div>
        {who.ready && who.mine === null && missing.length > 0 && !asked && <p className="view-note lo-note">{v.noSlotHint}</p>}
        {duplicate && <p className="view-note lo-note"><b>{t.year.duplicate}.</b> {t.year.duplicateText}</p>}
        {explain && row && moves && (
          <Why text={v.whyText} rows={[
            { label: nameOf('a'), value: kr(row.income_a) }, { label: nameOf('b'), value: kr(row.income_b) },
            { label: v.difference, value: kr(Math.abs(row.income_a - row.income_b)) }, { label: v.half, value: kr(row.transfer_amount), total: true },
          ]} />
        )}
      </section>

      <section className="lo-drawing">
        <SplitLines id={entry.key} a={totalOf('a')} b={totalOf('b')} each={row?.equal_share || 0} nameOf={nameOf}
          transfer={row ? { amount: row.transfer_amount || 0, from } : null} moved={!!row && transfers.statusOf(row)?.kind === 'confirmed'} />
      </section>

      <section aria-label={v.people}>
        <ul className="lines">
          {SLOTS.map((slot) => {
            const half = view.halves[slot]
            const items = row ? (row.income_items ?? []).filter((item) => item.owner === slot) : half?.items ?? []
            const total = totalOf(slot)
            const name = <PersonLabel name={nameOf(slot)} self={who.mine === slot} other={who.mine !== null && who.mine !== slot} />
            if (total === null) {
              return (
                <li key={slot} className="line">
                  <span className="line-text">{name}<small>{v.notSubmitted}</small></span>
                  {slot !== asked && who.canCreate(slot) && <button type="button" className="btn-quiet" onClick={() => onNew(view.month, slot)}>{who.submitLabel(slot)}</button>}
                </li>
              )
            }
            const sent = half && !row ? [half.source === 'email' ? t.source.email : t.source.app, shortDate(half.draftUpdatedAt, lang)].filter(Boolean).join(' · ') : ''
            return (
              <li key={slot}>
                <button type="button" className="line is-button" onClick={() => onEdit(view, slot, row)}>
                  <span className="line-text">
                    <span className="visually-hidden">{who.editLabel(slot)}: </span>{name}
                    <small>{items.length ? items.map((item) => `${item.label || t.editor.defaultIncomeLabel} ${kr(item.amount || 0)}`).join(', ') : v.noIncome}</small>
                    {sent && <small>{sent}</small>}
                    {!row && half?.note && <small>{v.note}: {half.note}</small>}
                  </span>
                  <span className="line-number"><b><Money value={total} /></b></span>
                  <Icon icon={ChevronRight} size={18} className="line-chevron" />
                </button>
              </li>
            )
          })}
          {row?.note && <li className="line"><span className="line-text"><b>{v.note}</b><small>{row.note}</small></span></li>}
          {row?.id && mail && (
            <li className="line">
              <Icon icon={Mail} size={20} className="line-icon" />
              <span className="line-text"><b>{t.email.heading}</b>{mail.text && <small className={mail.changed ? 'lo-changed' : undefined}>{mail.text}</small>}</span>
              <button type="button" className={mail.changed ? 'btn-go' : 'btn-quiet'} disabled={emails.isSending(row.id)} aria-busy={emails.isSending(row.id)} onClick={() => void emails.send(row.id!)}>{t.email.resend}</button>
            </li>
          )}
        </ul>
        {row && (
          <div className="lo-foot">
            <p className="view-soft view-small">{[v.doneAt(shortDate(row.created_at, lang) || '–'), wasEdited(row) && v.edited(shortDate(row.updated_at, lang))].filter(Boolean).join(' · ')}</p>
            {inYear && <button type="button" className="link-btn is-danger" onClick={() => onRemove(row)}>{t.year.remove}</button>}
          </div>
        )}
      </section>
    </>
  )
}
