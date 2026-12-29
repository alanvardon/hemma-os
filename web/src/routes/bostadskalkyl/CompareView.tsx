import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Copy, Ellipsis, PenLine, Trash2 } from 'lucide-react'
import ActionMenu, { type MenuEntry } from '../../components/ActionMenu'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import ReadFailed from '../../components/ReadFailed'
import { derive, isBeforeTax, ltvLimits, outdatedRules, type Constants, type Figures, type Inputs } from '../../lib/calc'
import { cheapest, homesOf, monthParts, type Home, type MonthPart } from '../../lib/home-purchase'
import { filterScenarios, sortScenarios, SORT_KEYS, type SortKey } from '../../lib/scenarioList'
import type { Scenario } from '../../lib/storage'
import { m } from '../Bostadskalkyl.messages'
import { bankName, Key, kr, M, MonthBar, PART_COLOR, pct } from './shared'

const EASE = [0.22, 1, 0.36, 1] as const

/** Every home beside the others, the cheapest month first. */
export default function CompareView({ scenarios, draft, common, savings, unread, explain, figure, onGuide, onAdd, onOpen, onDuplicate, onRename, onDelete, onDiscard }: {
  scenarios: readonly Scenario[]
  draft: { inputs: Inputs; constants: Constants } | null
  /** The settings of the homes without their own. */
  common: Constants
  savings: number
  /** The homes couldn't be read, and none is saved on this device. */
  unread: boolean
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  onAdd: () => void
  onOpen: (home: string) => void
  onDuplicate: (scenario: Scenario) => void
  onRename: (scenario: Scenario) => void
  onDelete: (scenario: Scenario) => void
  onDiscard: () => void
}) {
  const messages = useMessages(m)
  const t = messages.compare
  const { lang } = useLang()
  const reduce = useReducedMotion()
  const [sort, setSort] = useState<SortKey>('monthly')
  const [query, setQuery] = useState('')

  const homes = homesOf(scenarios, common)
  const drafted = draft && { ...draft, figures: derive(draft.inputs, draft.constants) }
  const best = cheapest(homes)
  const nameOf = (scenario: Scenario) => scenario.name.trim() || messages.untitled
  // With a few homes there is nothing to look for.
  const many = scenarios.length >= 3
  const byId = new Map(homes.map((home) => [home.scenario.id, home]))
  const listed = sortScenarios(filterScenarios([...scenarios], many ? query : '', messages.untitled), many ? sort : 'monthly', common, messages.untitled)
    .map((scenario) => byId.get(scenario.id)!)
  const most = Math.max(1, ...homes.map((home) => home.figures.totalMonthly), drafted?.figures.totalMonthly ?? 0)
  const date = (iso: string) => new Date(iso).toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short', year: 'numeric' })

  if (!best && !drafted) return unread
    ? <section><ReadFailed className="view-empty" text={messages.readFailed} /></section>
    : (
      <section className="bo-empty">
        <EmptyStreet />
        <h2>{t.emptyTitle}</h2>
        <p>{t.emptyText}</p>
        <button type="button" className="btn-go is-tall" aria-haspopup="dialog" onClick={onAdd}>{t.emptyAction}</button>
      </section>
    )

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      {unread && <section><ReadFailed className="view-empty" text={messages.readFailed} /></section>}
      {best && (
        <section>
          <h2 className="view-soft">{t.lowest}</h2>
          <p className="big bo-figure" ref={figure}>{M(best.home.figures.totalMonthly)}<FigureChange value={best.home.figures.totalMonthly} format={kr} /></p>
          <p className="bo-best">
            <b>{t.lowestText(nameOf(best.home.scenario))}</b>
            {best.next && best.less >= 0.5 && <> · {t.less(kr(best.less), nameOf(best.next.scenario))}</>}
          </p>
          {explain && (
            <Why text={t.whyText} rows={[
              ...monthParts(best.home.figures.bankA).map((part) => ({ label: messages.parts[part.key], value: M(part.amount) })),
              { label: messages.month.whyTotal, value: M(best.home.figures.totalMonthly), total: true },
              { label: t.whyBank, value: bankName(best.home.scenario.inputs, 'a') },
              { label: t.whySaving, value: M(savings) },
            ]} />
          )}
        </section>
      )}
      <section>
        <div className="view-head">
          <h2>{t.list}</h2>
          {many && (
            <div className="bo-tools">
              <input type="search" value={query} placeholder={t.search} aria-label={t.search} onChange={(event) => setQuery(event.target.value)} />
              <select className="select" value={sort} aria-label={t.sort} onChange={(event) => setSort(event.target.value as SortKey)}>
                {SORT_KEYS.map((key) => <option key={key} value={key}>{t.sortLabels[key]}</option>)}
              </select>
            </div>
          )}
        </div>
        <ul className="bo-homes">
          {drafted && (
            <li className="bo-home is-draft">
              <Facts name={messages.draft} chip={t.unsaved} note={t.notSaved} {...drafted} savings={savings} most={most} onOpen={() => onOpen('new')} />
              <div className="bo-draft-actions">
                <button type="button" className="btn-go" onClick={() => onOpen('new')}>{t.continue}</button>
                <button type="button" className="btn-quiet" onClick={onDiscard}>{t.discard}</button>
              </div>
            </li>
          )}
          <AnimatePresence initial={false}>
            {listed.map((home) => {
              const { scenario } = home
              const name = nameOf(scenario)
              const menu: MenuEntry[] = [
                { id: 'duplicate', label: messages.menu.duplicate, icon: Copy, onSelect: () => onDuplicate(scenario) },
                { id: 'rename', label: messages.menu.rename, icon: PenLine, onSelect: () => onRename(scenario) },
                'separator',
                { id: 'delete', label: messages.menu.remove, icon: Trash2, danger: true, onSelect: () => onDelete(scenario) },
              ]
              return (
                <motion.li key={scenario.id} className="bo-home" layout={reduce ? false : 'position'}
                  initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, x: -60 }}
                  transition={reduce ? { duration: 0 } : { duration: 0.45, ease: EASE }}>
                  <Facts name={name} note={date(scenario.savedAt)} {...factsOf(home)} savings={savings} most={most} onOpen={() => onOpen(scenario.id)}
                    menu={<ActionMenu label={messages.menu.about(name)} items={menu} className="icon-button"><Icon icon={Ellipsis} size={22} /></ActionMenu>} />
                </motion.li>
              )
            })}
          </AnimatePresence>
        </ul>
        {many && !listed.length && <p className="view-empty" role="status">{t.noMatch(query.trim())}</p>}
        <Key items={(['interest', 'amort', 'drift', 'fee'] as const).map((key) => ({ label: messages.parts[key], value: null, color: PART_COLOR[key] }))} />
      </section>
    </>
  )
}

const factsOf = ({ scenario, constants, figures }: Home) => ({ inputs: scenario.inputs, constants, figures })

/** One home: what it costs each month, and what it takes to buy it. */
function Facts({ name, chip, note, inputs, constants, figures: f, savings, most, menu, onOpen }: {
  name: string
  chip?: string
  note: string
  inputs: Inputs
  constants: Constants
  figures: Figures
  savings: number
  most: number
  menu?: ReactNode
  onOpen: () => void
}) {
  const messages = useMessages(m)
  const t = messages.compare
  const limits = ltvLimits(constants)
  // Exactly on a limit is still under it, as in the law.
  const tone = f.ltv > limits.max ? 'bad' : f.ltv > limits.high ? 'warn' : 'good'
  const about = { good: t.ltvGood(limits.high), warn: t.ltvWarn(limits.high, limits.max), bad: t.ltvBad(limits.max) }[tone]
  const left = f.cashBalance + savings
  const [part, setPart] = useState<MonthPart | null>(null)
  return (
    <article className="bo-card">
      <div className="bo-card-head">
        <h3><button type="button" className="bo-open" onClick={onOpen}>{name}</button></h3>
        {chip && <span className="bo-chip">{chip}</span>}
        {outdatedRules(constants).length > 0 && <span className="bo-chip is-warn">{messages.olderRules}</span>}
        <p className="bo-cost"><b>{M(f.totalMonthly)}</b> <small>{t.perMonth}</small></p>
        {menu}
      </div>
      {/* The mouse shows what each part is; a click, or a tap, opens the home as the rest of the card does. */}
      <MonthBar parts={monthParts(f.bankA)} most={most} lit={part} events={{
        onPointerOver: (event) => { if (event.pointerType === 'mouse') setPart(((event.target as Element).closest('[data-pile]')?.getAttribute('data-pile') ?? null) as MonthPart | null) },
        onPointerLeave: () => setPart(null),
        onClick: onOpen,
      }} say={(key, amount, share) => [messages.parts[key], messages.partOf(kr(amount), pct(share * 100, 0))]} />
      <ul className="bo-facts">
        <li>{kr(inputs.newPrice)}</li>
        <li data-tone={tone} title={about}>{t.ltv(pct(f.ltv))}{tone === 'bad' && ', ' + t.over(limits.max)}</li>
        <li data-tone={left < 0 ? 'bad' : undefined}>{left < 0 ? t.short(kr(-left)) : t.left(kr(left))}{isBeforeTax(inputs, f.sale) && <small> {messages.beforeTax}</small>}</li>
        <li className="bo-note">{note}</li>
      </ul>
    </article>
  )
}

/** Three plots, drawn one after the other. */
function EmptyStreet() {
  return (
    <svg className="bo-street" viewBox="0 0 320 110" aria-hidden="true">
      <path d="M6 100H314" pathLength="1" />
      <path d="M34 100V58L64 34L94 58V100" pathLength="1" />
      <path d="M124 100V46L166 16L208 46V100M156 100V74H176V100" pathLength="1" />
      <path d="M238 100V62L262 42L286 62V100" pathLength="1" />
    </svg>
  )
}
