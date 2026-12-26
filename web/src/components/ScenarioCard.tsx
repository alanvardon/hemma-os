import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import { motion, type Variants } from 'motion/react'
import { isBeforeTax, type Inputs, type Figures } from '../lib/calc'
import { fmt } from '../lib/format'
import { Money, MoneyCompact } from './AnimatedNumber'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

// One scenario as a full-width labelled row. The whole row is the open target;
// the kebab (saved rows) or the Continue/Discard footer (the draft) carry the
// rest. Price and monthly cost are the two co-anchors (large); the remaining
// figures are labelled stat cells that line up column-wise down the list so
// scenarios can be compared at a glance. Motion is gated by the `reduce` flag.

interface Props {
  name: string
  dateLabel: string
  inputs: Inputs
  figures: Figures
  /** The scenario's own LTV limits (see ltvLimits). */
  limits: { high: number; max: number }
  /** Its settings still hold rules replaced on 1 April 2026. */
  olderRules: boolean
  reduce: boolean
  /** Roll the Monthly figure up on mount. Off when arriving via the page whoosh
   *  (the View Transition would freeze the count-up and pop it in afterward). */
  countUp?: boolean
  variants?: Variants
  /** Draft variant: dashed treatment, Continue/Discard footer, no kebab/rename. */
  draft?: boolean
  onOpen: () => void
  onContinue?: () => void
  onDiscard?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
  onRename?: (name: string) => void
}

// LTV health bands, from the scenario's own amorteringskrav and bolånetak
// settings. Exactly at a limit belongs to the lower band (7 § and 4 §, lag
// 2026:226: "överstiger 70", "at most 90").
function ltvTone(ltv: number, { high, max }: Props['limits']): 'good' | 'warn' | 'bad' {
  if (ltv > max) return 'bad'
  if (ltv > high) return 'warn'
  return 'good'
}

function Stat({
  label,
  k,
  tone,
  title,
  lead,
  children,
}: {
  label: string
  /** Layout key → .row-stat-<k> min-width class so columns line up down the list. */
  k: string
  tone?: 'good' | 'warn' | 'bad'
  /** Tooltip on the value — used for the LTV threshold legend. */
  title?: string
  lead?: boolean
  children: ReactNode
}) {
  return (
    <div className={'row-stat row-stat-' + k + (lead ? ' row-stat-lead' : '')}>
      <span className="row-stat-label">{label}</span>
      <span className={'row-stat-val' + (tone ? ' tone-' + tone : '')} title={title}>{children}</span>
    </div>
  )
}

export default function ScenarioCard({
  name,
  dateLabel,
  inputs,
  figures,
  limits,
  olderRules,
  reduce,
  countUp = true,
  variants,
  draft = false,
  onOpen,
  onContinue,
  onDiscard,
  onDuplicate,
  onDelete,
  onRename,
}: Props) {
  const open = draft ? onContinue ?? onOpen : onOpen
  const { scenarioCard: t, common } = useMessages(m)
  const tone = ltvTone(figures.ltv, limits)
  const ltvTitle = { good: t.ltvGood(limits.high), warn: t.ltvWarn(limits.high, limits.max), bad: t.ltvBad(limits.max) }

  // Monthly count-up: start at 0 and roll to the real value once mounted. Skipped
  // under reduced motion or when `countUp` is off (the page whoosh is the
  // entrance) — render the final value straight away. The effect still tracks
  // later value changes (live edits) so the figure rolls when the number changes.
  const rollOnMount = countUp && !reduce
  const [monthlyVal, setMonthlyVal] = useState(rollOnMount ? 0 : figures.totalMonthly)
  useEffect(() => {
    setMonthlyVal(figures.totalMonthly)
  }, [figures.totalMonthly])

  // Inline rename, reusing the calculator header's .scenario-title-input pattern.
  const [editing, setEditing] = useState(false)
  const [draftName, setDraftName] = useState(name)
  const inputRef = useRef<HTMLInputElement>(null)
  // Set when Rename is chosen so the menu's close-autofocus hands focus to the
  // input instead of bouncing back to the kebab trigger (Radix focus dance).
  const renamePending = useRef(false)
  useEffect(() => {
    if (editing) {
      const id = requestAnimationFrame(() => inputRef.current?.select())
      return () => cancelAnimationFrame(id)
    }
  }, [editing])

  const startRename = () => {
    setDraftName(name)
    setEditing(true)
  }
  const commitRename = () => {
    setEditing(false)
    const next = draftName.trim()
    if (next && next !== name) onRename?.(next)
  }

  const exit = reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98, transition: { duration: 0.16 } }

  return (
    <motion.div
      className={'scenario-row' + (draft ? ' draft-row' : '')}
      variants={variants}
      exit={exit}
      role="button"
      tabIndex={editing ? -1 : 0}
      aria-label={draft ? t.continueDraft : t.open(name || t.untitled)}
      onClick={() => {
        if (!editing) open?.()
      }}
      onKeyDown={(e) => {
        if (editing) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          open?.()
        }
      }}
    >
      <div className="row-id">
        {editing ? (
          <input
            ref={inputRef}
            className="scenario-title-input scenario-row-rename"
            value={draftName}
            aria-label={t.scenarioName}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') commitRename()
              if (e.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <h3 className="row-name" title={name || t.untitled}>
            {name || t.untitled}
          </h3>
        )}
        <span className="row-date">{dateLabel}</span>
        {olderRules && <span className="row-chip">{t.olderRules}</span>}
      </div>

      <div className="row-stats">
        <div className="row-stats-lead">
          <Stat label={t.price} k="price" lead>
            <MoneyCompact value={inputs.newPrice || 0} rollIn={countUp && !reduce} />
          </Stat>
          <Stat label={t.monthly} k="monthly" lead>
            <Money value={monthlyVal} suffix={t.perMonthSuffix} />
            <span className="row-stat-sub">{t.effective(fmt(figures.effectiveMonthly))}</span>
          </Stat>
        </div>
        <div className="row-stats-detail">
          <Stat label={t.cash} k="cash" tone={figures.cashBalance >= 0 ? 'good' : 'bad'}>
            <MoneyCompact value={figures.cashBalance} signed rollIn={countUp && !reduce} />
            {isBeforeTax(inputs, figures.sale) && <span className="row-stat-sub">{common.beforeTax}</span>}
          </Stat>
          <Stat label={t.ltv} k="ltv" tone={tone} title={ltvTitle[tone]}>
            {Math.round(figures.ltv)}%
          </Stat>
          <Stat label={t.salary} k="salary">
            <MoneyCompact value={figures.reqSalaryMonthly} rollIn={countUp && !reduce} />
            <span className="row-stat-sub">{t.perMonth}</span>
          </Stat>
        </div>
      </div>

      {!draft && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            className="scenario-kebab"
            aria-label={t.actions}
            onClick={(e) => e.stopPropagation()}
          >
            ⋯
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="kebab-menu"
              align="end"
              sideOffset={6}
              onClick={(e) => e.stopPropagation()}
              onCloseAutoFocus={(e) => {
                // Rename: keep focus off the trigger so our input keeps it.
                if (renamePending.current) {
                  e.preventDefault()
                  renamePending.current = false
                }
              }}
            >
              <DropdownMenu.Item className="kebab-item" onSelect={() => onDuplicate?.()}>
                {t.duplicate}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="kebab-item"
                onSelect={() => {
                  renamePending.current = true
                  startRename()
                }}
              >
                {t.rename}
              </DropdownMenu.Item>
              <DropdownMenu.Item className="kebab-item kebab-danger" onSelect={() => onDelete?.()}>
                {t.delete}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}

      {draft && (
        <div className="row-footer">
          <button
            className="btn btn-primary"
            onClick={(e) => {
              e.stopPropagation()
              onContinue?.()
            }}
          >
            {t.continue}
          </button>
          <button
            className="btn btn-ghost"
            onClick={(e) => {
              e.stopPropagation()
              onDiscard?.()
            }}
          >
            {t.discard}
          </button>
        </div>
      )}
    </motion.div>
  )
}
