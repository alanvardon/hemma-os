import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ClipboardCheck, FileText, House, Pencil, Plus, Wrench, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useToolPageActive } from '../lib/toolTransition'
import * as Store from '../lib/huskalendern-store'
import {
  timelineEntries, needsAttention, nextDue, status, isDivider,
  type HouseItem, type TimelineEntry, type ItemStatus,
} from '../lib/huskalendern'
import { todayISO } from '../lib/date'
import { bankAccessEnds, bankItems, type BankAccessEnd } from '../lib/bank-deadlines'
import { rateEnds, rateItems, type RateEnd, type RateEndData } from '../lib/deadlines'
import * as mortgageStore from '../lib/mortgage-store'
import { currentUserId, listBankAccounts, type BankAccount } from '../lib/bank-feed-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import Icon from '../components/Icon'
import PageHeader from '../components/PageHeader'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import ThemeToggle from '../components/ThemeToggle'
import { useToast } from '../components/useToast'
import { useConfirm } from '../components/useConfirm'
import { useSaveFlash } from '../components/useSaveFlash'
import { persistenceErrorMessage } from '../lib/persistence-error'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m } from './huskalendern/messages'
import type { Lang, Messages } from '../lib/i18n/lang'
import ItemDialog, { type ItemDraft } from './huskalendern/ItemDialog'

// ── Display helpers ───────────────────────────────────────────────────────────
const CATEGORY_ICON: Record<string, LucideIcon> = {
  underhåll: Wrench, avtal: FileText, besiktning: ClipboardCheck, övrigt: House,
}
function categoryIcon(cat: string): LucideIcon { return CATEGORY_ICON[cat] || House }

const dateLocale = (lang: Lang) => (lang === 'en' ? 'en-GB' : 'sv-SE')
function fmtDate(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  if (isNaN(d.getTime())) return iso
  return d.toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\.$/, '')
}
function fmtMonth(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  if (isNaN(d.getTime())) return iso
  return d.toLocaleDateString(dateLocale(lang), { month: 'short', year: 'numeric' }).replace(/\.$/, '')
}
function fmtKr(n: number): string {
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK', maximumFractionDigits: 0 }).format(n)
}

type T = Messages<typeof m.sv>

const NO_MORTGAGE: RateEndData = { mortgages: [], parts: [], periods: [], payments: [] }

async function readMortgage(): Promise<RateEndData> {
  const [mortgages, parts, periods, payments] = await Promise.all([
    mortgageStore.listMortgages(),
    mortgageStore.listLoanParts(),
    mortgageStore.listRatePeriods(),
    mortgageStore.listPayments(),
  ])
  return { mortgages, parts, periods, payments }
}

// Relative phrasing for the attention strip / status pill.
function dueLabel(item: HouseItem, today: string, t: T): string {
  const due = nextDue(item)
  if (!due) return ''
  const days = Math.round((new Date(due + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000)
  const soft = item.type === 'log' ? '≈ ' : ''
  if (days < 0) return t.due.overdue(-days)
  if (days === 0) return t.due.today
  if (days <= 31) return `${soft}${t.due.inDays(days)}`
  const months = Math.round(days / 30)
  return `${soft}${t.due.inMonths(months)}`
}

// One-tap seed examples for the empty state (plan 62).
type Example = Omit<ItemDraft, 'notes'> & { notes: string | null }
function examples(t: T): Example[] {
  return [
    { type: 'log', title: t.examples.drain, category: 'underhåll', date: '', cost: null, vendor: null, interval_years: 3, remind_days: 60, notes: null },
    { type: 'contract', title: t.examples.electricity, category: 'avtal', date: '', cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null },
    { type: 'log', title: t.examples.inspection, category: 'besiktning', date: '', cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null },
  ]
}

export default function Huskalendern() {
  const { lang } = useLang()
  const t = useMessages(m)
  const EXAMPLES = useMemo(() => examples(t), [t])
  const active = useToolPageActive('/huskalendern')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])

  const [items, setItems] = useState<HouseItem[]>([])
  // Only for the rows worked out from other tools (plan 210). Never saved.
  const [mortgage, setMortgage] = useState<RateEndData>(NO_MORTGAGE)
  const [mortgageBroken, setMortgageBroken] = useState(false)
  const [bank, setBank] = useState<{ accounts: BankAccount[]; userId: string | null } | null>(null)
  const [bankFailed, setBankFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // With nothing saved here either, we don't know that the calendar is empty.
  const unknown = useReadFailed('house_items') && !items.length
  const [dlg, setDlg] = useState<{ open: boolean; item: HouseItem | null }>({ open: false, item: null })
  const { toast, showToast } = useToast()
  const confirm = useConfirm()
  const { saveVisible: saved, flashSaved } = useSaveFlash()

  // Any of the three decides which rate dates there are.
  const mortgagesFailed = useReadFailed('mortgages')
  const partsFailed = useReadFailed('mortgage_loan_parts')
  const periodsFailed = useReadFailed('mortgage_rate_periods')

  const { myPerson, people } = usePersonIdentity()
  const partnerName = (myPerson && people.find((p) => p.id !== myPerson.id)?.display_name) || t.auto.partner

  // One clock for the whole page, so its parts agree.
  const now = Date.now()
  const today = todayISO()
  const rates = rateEnds(mortgage, today)
  const access = bank ? bankAccessEnds(bank.accounts, now) : []
  // Titles are made here and not when read, so they follow the language.
  const rateTitle = (rate: RateEnd) =>
    t.auto.rateTitle(rate.partLabels.map((label) => label.trim() || t.auto.loanPart).join(', '))
  const bankTitle = (end: BankAccessEnd) => (end.expired ? t.auto.bankExpired : t.auto.bankExpires)(
    end.bank.trim() || t.auto.unknownBank, end.userId === bank?.userId ? t.auto.you : partnerName)
  // Saved and automatic rows together: timeline, attention strip and counts.
  const rows = loaded ? [...items, ...rateItems(rates, rateTitle), ...bankItems(access, bankTitle)] : []
  const buckets = timelineEntries(rows, today)
  const attention = needsAttention(rows, today)

  // Only the saved rows: a save or delete changes nothing in the other tools.
  const refresh = useCallback(async () => { setItems(await Store.listItems()) }, [])
  useEffect(() => {
    // A failed read gives the saved copy. Should it break altogether, the
    // calendar is still shown, and says what is missing.
    const rateDates = readMortgage().then(setMortgage, () => setMortgageBroken(true))
    void Promise.all([refresh(), rateDates]).then(() => setLoaded(true))
    // Not waited for: it has no saved copy and must not hold up the calendar.
    Promise.all([listBankAccounts(), currentUserId()]).then(
      ([accounts, userId]) => setBank({ accounts, userId }),
      () => setBankFailed(true),
    )
  }, [refresh])
  useEffect(() => { document.title = t.docTitle }, [t])

  // Auto-scroll so "Idag" sits in view once the timeline has data. Runs after
  // the buckets render; instant (no animation) so the page doesn't visibly jump.
  const dividerRef = useRef<HTMLLIElement>(null)
  const scrolledRef = useRef(false)
  useEffect(() => {
    // Without saved rows the page stays at the top, at "add your first".
    if (scrolledRef.current || !loaded || !items.length) return
    const el = dividerRef.current
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'auto' }); scrolledRef.current = true }
  }, [items, loaded])

  function saveErr(err: unknown) { showToast(persistenceErrorMessage(err, lang)) }

  async function handleSave(draft: ItemDraft) {
    // A seeded example (id === '') is an ADD, not an edit — only a real row id
    // routes to updateItem.
    const editId = dlg.item && dlg.item.id ? dlg.item.id : null
    try {
      if (editId) await Store.updateItem(editId, draft)
      else await Store.addItem({ ...draft } as Omit<HouseItem, 'id' | 'created_at'>)
      await refresh(); flashSaved(); setDlg({ open: false, item: null })
      showToast(editId ? t.saved : t.added)
    } catch (err) { saveErr(err) }
  }
  async function handleDelete(item: HouseItem) {
    if (!(await confirm({ title: t.confirmDeleteTitle(item.title), message: t.confirmDeleteMessage }))) return
    try { await Store.removeItem(item.id); await refresh(); flashSaved(); showToast(t.removed) }
    catch (err) { saveErr(err) }
  }
  // Seed a one-tap example: open the dialog pre-filled with today's date so the
  // owner just confirms (never writes a bare/empty rail).
  function seedExample(ex: Example) {
    setDlg({ open: true, item: { id: '', created_at: '', ...ex, date: today } as HouseItem })
  }

  return (
    <div className={'hk-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/huskalendern"
        ready={loaded}
        title={t.title}
        tagline={t.tagline}
        saveVisible={saved}
        actions={<>
          <button className="btn btn-primary icon-sm" aria-label={t.add} onClick={() => setDlg({ open: true, item: null })}>
            <span className="show-sm"><Icon icon={Plus} size={18} /></span>
            <span className="hide-sm">+ {t.add}</span>
          </button>
          <ThemeToggle />
        </>}
      />

      <main className="wrap hk-wrap">
        {/* ── Attention strip (plan 61/63) ── */}
        {attention.length > 0 && (
          <section className="hk-attention" aria-label={t.attention}>
            <div className="hk-attention-head">
              <Icon icon={AlertTriangle} size={16} />
              <span>{t.attentionHead(attention.length)}</span>
            </div>
            <ul className="hk-attention-list">
              {attention.map((it) => (
                <li key={it.id} className={'hk-att-item is-' + status(it, today)}>
                  {it.auto ? (
                    <Link className="hk-att-btn" to={it.auto.path}>
                      <span className="hk-att-title">{it.title}</span>
                      <span className="hk-att-due">{dueLabel(it, today, t)}</span>
                    </Link>
                  ) : (
                    <button type="button" className="hk-att-btn" onClick={() => setDlg({ open: true, item: it })}>
                      <span className="hk-att-title">{it.title}</span>
                      <span className="hk-att-due">{dueLabel(it, today, t)}</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {!loaded ? (
          // Not the start screen: one tap on an example there saves it, and a
          // read that fails takes several seconds to do so.
          <p className="hk-empty-lead" role="status">{t.loading}</p>
        ) : (<>
          {unknown ? (
            <ReadFailed className="card hk-empty" text={t.readFailed} />
          ) : items.length === 0 && (
            // ── Empty state (plan 62) ──
            <section className="card hk-empty">
              <h2>{t.empty.title}</h2>
              <p className="hk-empty-lead">
                {t.empty.leadBefore}<strong>{t.empty.logs}</strong>{t.empty.leadMid}<strong>{t.empty.contracts}</strong>{t.empty.leadAfter}
              </p>
              <p className="hk-empty-cta">{t.empty.cta}</p>
              <div className="hk-example-row">
                {EXAMPLES.map((ex) => (
                  <button key={ex.title} type="button" className="hk-example" onClick={() => seedExample(ex)}>
                    <Icon icon={categoryIcon(ex.category)} size={15} />
                    {ex.title}
                  </button>
                ))}
                <button type="button" className="btn btn-ghost hk-example-manual" onClick={() => setDlg({ open: true, item: null })}>
                  {t.empty.manual}
                </button>
              </div>
            </section>
          )}

          {/* A source that could not be read (plan 210). Saved rate rows are
              shown as they are; the offline banner says they may be old. */}
          {(mortgageBroken || mortgagesFailed || partsFailed || periodsFailed) && !rates.length && (
            <p className="hk-source-failed" role="status">{t.auto.ratesReadFailed}</p>
          )}
          {bankFailed && <p className="hk-source-failed" role="status">{t.auto.bankReadFailed}</p>}

          {/* ── Timeline ── */}
          {rows.length > 0 && (
            <section className="hk-timeline" aria-label={t.timelineAria}>
              {buckets.map((bucket) => (
                <div key={bucket.year} className="hk-year">
                  <div className="hk-year-marker"><span>{bucket.year}</span></div>
                  <ul className="hk-nodes">
                    {bucket.nodes.map((node) => {
                      if (isDivider(node)) {
                        return (
                          <li key="today" ref={dividerRef} className="hk-node hk-today">
                            <span className="hk-today-dot" aria-hidden />
                            <span className="hk-today-label">{t.todayLabel(fmtDate(node.date, lang))}</span>
                          </li>
                        )
                      }
                      return <TimelineRow key={node.id} entry={node} today={today} t={t} lang={lang}
                        onEdit={() => setDlg({ open: true, item: node.item })}
                        onDelete={() => handleDelete(node.item)} />
                    })}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </>)}
      </main>

      <ItemDialog open={dlg.open} item={dlg.item} onSave={handleSave} onClose={() => setDlg({ open: false, item: null })} />

      <div className={'hk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    </div>
  )
}

// ── One node on the rail ──────────────────────────────────────────────────────
function TimelineRow({ entry, today, t, lang, onEdit, onDelete }: {
  entry: TimelineEntry; today: string; t: T; lang: Lang; onEdit: () => void; onDelete: () => void
}) {
  const st: ItemStatus = entry.status
  const isFutureFlag = !entry.past && (st === 'soon' || st === 'overdue')
  const cls = 'hk-node hk-entry'
    + (entry.past ? ' is-past' : ' is-future')
    + (entry.soft ? ' is-soft' : '')
    + (isFutureFlag ? ' is-' + st : '')
  const dateLabel = entry.soft ? '≈ ' + fmtMonth(entry.date, lang) : fmtDate(entry.date, lang)
  // A row from another tool says where it comes from instead of "Går ut", and
  // links there: it can't be edited or deleted here.
  const auto = entry.item.auto
  const kindLabel = auto ? t.auto.from[auto.source]
    : entry.kind === 'expiry' ? t.expires : entry.kind === 'interval' ? t.recurs : null
  return (
    <li className={cls}>
      <span className="hk-dot" aria-hidden><Icon icon={categoryIcon(entry.category)} size={13} /></span>
      <div className="hk-card">
        <div className="hk-card-top">
          <span className="hk-date">{dateLabel}</span>
          {kindLabel && <span className="hk-kind">{kindLabel}</span>}
          {isFutureFlag && <span className={'hk-flag is-' + st}>{st === 'overdue' ? t.overdue : t.soon}</span>}
        </div>
        <span className="hk-title">{entry.title}</span>
        <div className="hk-meta">
          {entry.vendor && <span className="hk-vendor">{entry.vendor}</span>}
          {entry.cost != null && <span className="hk-cost">{fmtKr(entry.cost)}</span>}
          {!entry.past && <span className="hk-rel">{dueLabel(entry.item, today, t)}</span>}
        </div>
        {entry.notes && <p className="hk-notes">{entry.notes}</p>}
      </div>
      {auto ? (
        <div className="hk-actions is-source">
          <Link className="hk-source-link" to={auto.path}>{t.auto.open[auto.source]}</Link>
        </div>
      ) : (
        <div className="hk-actions">
          <button type="button" className="icon-btn" title={t.edit} aria-label={t.edit} onClick={onEdit}><Icon icon={Pencil} /></button>
          <button type="button" className="icon-btn" data-del title={t.remove} aria-label={t.remove} onClick={onDelete}><Icon icon={X} /></button>
        </div>
      )}
    </li>
  )
}
