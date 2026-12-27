import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Popover } from 'radix-ui'
import { ChevronDown, Info } from 'lucide-react'
import { HOME_SALE_TAX_PCT, isBeforeTax, mortgageComparisonDeltas, mortgageComparisonLeg, stressAt, type Inputs, type Figures, type BankFigures, type Constants, type MortgageComparisonLeg } from '../lib/calc'
import { fmt, withDecimals } from '../lib/format'
import Collapse from './Collapse'
import type { Pull } from './useBolanekollPull'
import type { ActiveAgreementMonthlyCost } from '../lib/mortgage'
import Icon from './Icon'
import { CurrencyInput, NumberInput, Field, DerivedRow } from './fields'
import { Money } from './AnimatedNumber'
import ExpandableChartCard from './charts/ExpandableChartCard'
import ChartLegend from './charts/ChartLegend'
import StressChart from './charts/StressChart'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

// Route-owned ephemeral state for Plan 125's live, read-only comparison. It is
// deliberately not part of Inputs, a draft, or a persisted scenario.
export type CurrentMortgageComparatorState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'missing-rate'; missingRatePartIds: string[] }
  | { status: 'unavailable' }
  | { status: 'ready'; cost: ActiveAgreementMonthlyCost & { rate: number; interest: number }; updatedAt: Date }

// Read-only state for the whole household's current shared monthly costs from
// the saved Hushållsbudget. A saved zero remains ready; empty means no saved
// budget exists, and unavailable means the read failed.
export type CurrentSharedCostState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'unavailable' }
  | { status: 'ready'; costsJoint: number }

interface Props {
  /** Shown above the first section. */
  notice?: ReactNode
  inputs: Inputs
  setField: <K extends keyof Inputs>(key: K, value: Inputs[K]) => void
  figures: Figures
  constants: Constants
  onOpenDrift: () => void
  // Explicit fetches from Bolånekoll (route owns state).
  mortgagePull: Pull
  purchasePull: Pull
  /** Names the scenario or draft on screen, so each one decides for itself whether the deductions start open. */
  deductionsKey: string
  currentComparator: CurrentMortgageComparatorState
  onRefreshCurrentComparator: () => void
  currentSharedCosts: CurrentSharedCostState
}

export default function InputsColumn({ notice, inputs: i, setField, figures: f, constants: c, onOpenDrift, mortgagePull, purchasePull, deductionsKey, currentComparator, onRefreshCurrentComparator, currentSharedCosts }: Props) {
  const [listingUrl, setListingUrl] = useState('')
  const { inputs: t, common } = useMessages(m)

  const bankAName = i.bankAName.trim() || 'Bank A'
  const bankBName = i.bankBName.trim() || 'Bank B'
  const currentLeg = useMemo(() => currentComparator.status === 'ready'
    ? mortgageComparisonLeg(currentComparator.cost.balance, currentComparator.cost.rate, currentComparator.cost.regularAmortization, c.ranteavdrag)
    : null, [c.ranteavdrag, currentComparator])
  const comparisonDeltas = useMemo(() => currentLeg
    ? mortgageComparisonDeltas(currentLeg, f.bankA.mortgage, f.bankB.mortgage)
    : null, [currentLeg, f.bankA.mortgage, f.bankB.mortgage])

  const openListing = () => {
    const u = listingUrl.trim()
    if (u) window.open(u.startsWith('http') ? u : 'https://' + u, '_blank', 'noopener')
  }

  const overCap = i.propertyTax > c.fastighetsavgiftCap
  const belowMinAmort = i.amortRate < f.requiredAmortRate

  return (
    <div className="inputs-col">
      {notice}
      {/* Section 1 — selling */}
      <div className="section">
        <div className="section-label">
          <span className="section-num">1</span>
          <span className="section-title">{t.sellTitle}</span>
        </div>
        <div className="field-grid">
          <Field label={t.salePrice}>
            <CurrencyInput value={i.salePrice} onChange={(v) => setField('salePrice', v)} id="salePrice" ariaLabel={t.salePriceAria} />
          </Field>
          <Field label={t.purchasePrice}>
            <CurrencyInput value={i.purchasePrice} onChange={(v) => setField('purchasePrice', v)} id="purchasePrice" ariaLabel={t.purchasePrice} />
            <BolanekollPull
              {...purchasePull}
              pullLabel={t.pullPurchase}
              emptyText={t.noPurchasePrice}
              aria={{ use: t.usePurchaseAria, cancel: t.cancelPurchaseAria, retry: t.retryPurchaseAria }}
            />
          </Field>
          <Field label={t.currentMortgage}>
            <CurrencyInput value={i.currentMortgage} onChange={(v) => setField('currentMortgage', v)} id="currentMortgage" ariaLabel={t.currentMortgage} />
            <BolanekollPull {...mortgagePull} pullLabel={t.pull} emptyText={t.noBalance} />
          </Field>
          <Field label={t.agentCost}>
            <CurrencyInput value={i.agentCost} onChange={(v) => setField('agentCost', v)} id="agentCost" ariaLabel={t.agentCostAria} />
          </Field>
          <Field label={t.movingCost}>
            <CurrencyInput value={i.movingCost} onChange={(v) => setField('movingCost', v)} id="movingCost" ariaLabel={t.movingCost} />
          </Field>
          <Field label={t.currentTerm}>
            <NumberInput value={i.currentTerm} onChange={(v) => setField('currentTerm', v)} suffix={t.years} min={1} max={100} step={1} id="currentTerm" ariaLabel={t.currentTermAria} />
          </Field>
          <Field label={t.currentAmortRate}>
            <NumberInput value={i.currentAmortRate} onChange={(v) => setField('currentAmortRate', v)} suffix="%" min={0} max={10} step={0.1} id="currentAmortRate" ariaLabel={t.currentAmortRate} />
          </Field>
        </div>
        <SaleDeductions key={deductionsKey} inputs={i} setField={setField} />
        <SaleResult inputs={i} figures={f} />
      </div>

      {/* Section 2 — buying */}
      <div className="section">
        <div className="section-label">
          <span className="section-num">2</span>
          <span className="section-title">{t.buyTitle}</span>
        </div>
        <div className="field-grid">
          <Field label={t.newPrice}>
            <CurrencyInput value={i.newPrice} onChange={(v) => setField('newPrice', v)} id="newPrice" ariaLabel={t.newPrice} />
          </Field>
          <Field label={t.deposit} hint={t.depositHint(withDecimals(f.depositPct, 1))}>
            <CurrencyInput value={i.deposit} onChange={(v) => setField('deposit', v)} id="deposit" ariaLabel={t.deposit} />
          </Field>
          <Field label={t.existingPantbrev} hint={t.existingPantbrevHint}>
            <CurrencyInput value={i.existingPantbrev} onChange={(v) => setField('existingPantbrev', v)} id="existingPantbrev" ariaLabel={t.existingPantbrevAria} />
          </Field>
          <Field label={t.listingUrl} spanAll>
            <div className="listing-row">
              <input type="text" value={listingUrl} onChange={(e) => setListingUrl(e.target.value)} placeholder="https://www.hemnet.se/bostad/…" aria-label={t.listingUrlAria} />
              <button className="btn btn-ghost" onClick={openListing}>{t.open}</button>
            </div>
          </Field>
        </div>
        <div className="derived-box">
          <DerivedRow label={t.loanAmount} value={<Money value={f.loanAmount} />} />
          <DerivedRow label={t.lagfartRow(c.lagfartPct)} value={<Money value={f.lagfart} />} />
          <DerivedRow label={t.newPantbrevNeeded} value={<Money value={f.newPantbrevNeeded} />} />
          <DerivedRow label={t.newPantbrevCost(c.pantbrevPct)} value={<Money value={f.pantbrevCost} />} />
          <DerivedRow rowClass="derived-total" label={t.totalUpfront} value={<Money value={f.totalUpfront} />} />
          <DerivedRow
            label={<>
              <span style={{ fontWeight: 550, color: 'var(--ink)' }}>{t.cashBalance}</span>
              {isBeforeTax(i, f.sale) && <span className="derived-sublabel">{common.beforeTax}</span>}
            </>}
            value={<Money value={f.cashBalance} signed />}
            cls={f.cashBalance >= 0 ? 'positive' : 'negative'}
          />
        </div>
      </div>

      {/* Section 3 — monthly costs */}
      <div className="section">
        <div className="section-label">
          <span className="section-num">3</span>
          <span className="section-title">{t.monthlyTitle}</span>
        </div>
        <div className="field-grid" style={{ marginBottom: '1.25rem' }}>
          <Field
            label={t.amortRate}
            hint={belowMinAmort ? t.belowMin(f.requiredAmortRate) : t.statutoryMin(f.requiredAmortRate)}
            hintWarn={belowMinAmort}
          >
            <NumberInput value={i.amortRate} onChange={(v) => setField('amortRate', v)} suffix="%" min={0} max={10} step={0.1} id="amortRate" ariaLabel={t.amortRate} />
            {i.amortRate !== f.requiredAmortRate && (
              <button type="button" className="field-breakdown-btn" onClick={() => setField('amortRate', f.requiredAmortRate)}>
                {t.useMin(f.requiredAmortRate)}
              </button>
            )}
          </Field>
          <Field label={t.income} hint={c.amort.incomeSurchargePct > 0 ? t.incomeHint : t.incomeHintNoSurcharge}>
            <CurrencyInput value={i.grossAnnualIncome} onChange={(v) => setField('grossAnnualIncome', v)} suffix={t.perYear} id="grossAnnualIncome" ariaLabel={t.income} />
          </Field>
          <Field
            label={t.propertyTax}
            hint={overCap ? t.overCap(fmt(c.fastighetsavgiftCap)) : t.capped(fmt(c.fastighetsavgiftCap))}
            hintWarn={overCap}
          >
            <CurrencyInput value={i.propertyTax} onChange={(v) => setField('propertyTax', v)} suffix={t.perYear} id="propertyTax" ariaLabel={t.propertyTaxAria} />
          </Field>
          <Field label={t.drift}>
            <CurrencyInput value={i.driftkostnad} onChange={(v) => setField('driftkostnad', v)} suffix={t.perMonth} id="driftkostnad" ariaLabel={t.driftAria} />
            <button type="button" className="field-breakdown-btn" onClick={onOpenDrift}>
              {t.itemise}
            </button>
          </Field>
        </div>

        <div className="bank-compare" data-testid="mortgage-comparison">
          <CurrentMortgageCol state={currentComparator} leg={currentLeg} onRefresh={onRefreshCurrentComparator} />
          <div className="bank-divider" />
          <BankCol name={i.bankAName} onName={(v) => setField('bankAName', v)} rate={i.interestRateA} onRate={(v) => setField('interestRateA', v)} bank={f.bankA} idSuffix="A" />
          <div className="bank-divider" />
          <BankCol name={i.bankBName} onName={(v) => setField('bankBName', v)} rate={i.interestRateB} onRate={(v) => setField('interestRateB', v)} bank={f.bankB} idSuffix="B" />
        </div>
        {comparisonDeltas && <ComparisonDeltas deltas={comparisonDeltas} bankAName={bankAName} bankBName={bankBName} />}
        <ProposedHomeCosts bankA={f.bankA} bankB={f.bankB} bankAName={bankAName} bankBName={bankBName} currentSharedCosts={currentSharedCosts} />
      </div>

      {/* Section 4 — stress test */}
      <StressTest inputs={i} constants={c} />
    </div>
  )
}

// The deductions few people have. They start open when one of them holds a
// value, so that nothing hidden changes the tax unseen.
function SaleDeductions({ inputs: i, setField }: Pick<Props, 'inputs' | 'setField'>) {
  const t = useMessages(m).inputs
  const [choice, setChoice] = useState<boolean | null>(null)
  const hasValue = i.purchaseCosts !== 0 || i.improvements !== 0 || i.previousDeferral !== 0
  // Remembered, so that clearing the last value doesn't close the section while typing.
  if (choice === null && hasValue) setChoice(true)
  const open = choice ?? hasValue
  return (
    <>
      <button type="button" className="field-breakdown-btn sale-more-toggle" aria-expanded={open} onClick={() => setChoice(!open)}>
        {t.moreDeductions} <span className="sale-more-caret" aria-hidden="true"><Icon icon={ChevronDown} size={14} /></span>
      </button>
      <Collapse open={open}>
        <div className="sale-more-fields">
          <div className="field-grid">
            <Field label={t.purchaseCosts} hint={t.purchaseCostsHint}>
              <CurrencyInput value={i.purchaseCosts} onChange={(v) => setField('purchaseCosts', v)} id="purchaseCosts" ariaLabel={t.purchaseCosts} />
            </Field>
            <Field label={t.improvements} hint={t.improvementsHint}>
              <CurrencyInput value={i.improvements} onChange={(v) => setField('improvements', v)} id="improvements" ariaLabel={t.improvements} />
            </Field>
            <Field label={t.previousDeferral} hint={t.previousDeferralHint}>
              <CurrencyInput value={i.previousDeferral} onChange={(v) => setField('previousDeferral', v)} id="previousDeferral" ariaLabel={t.previousDeferral} />
            </Field>
          </div>
        </div>
      </Collapse>
    </>
  )
}

function SaleResult({ inputs: i, figures: f }: Pick<Props, 'inputs' | 'figures'>) {
  const t = useMessages(m).inputs
  const beforeTax = isBeforeTax(i, f.sale)
  const netLabel = beforeTax ? t.netBeforeTax : f.sale.kind === 'gain' ? t.netAfterTax : t.netProceeds
  const help = beforeTax
    ? t.saleHelpUnknown
    : f.sale.kind === 'loss'
      ? t.saleHelpLoss
      : f.sale.kind === 'gain' && f.sale.tax > 0
        ? t.saleHelpDeferral
        : null
  return (
    <div className="derived-box" data-testid="sale-result">
      <DerivedRow label={t.totalTakeaway} value={<Money value={f.totalTakeaway} />} cls={f.totalTakeaway >= 0 ? 'positive' : 'negative'} />
      {f.sale.kind === 'gain' && (
        <DerivedRow label={t.saleTax(HOME_SALE_TAX_PCT)} value={<Money value={f.sale.tax} prefix={f.sale.tax > 0 ? '−' : undefined} />} />
      )}
      <DerivedRow
        label={<>
          {netLabel}
          <span className="derived-sublabel">{t.afterAgentMoving}</span>
        </>}
        value={<Money value={f.netProceeds} />}
        cls={f.netProceeds >= 0 ? 'positive' : 'negative'}
      />
      {help && <p className="derived-note">{help}</p>}
    </div>
  )
}

// Plan 118 — inline control under a field that fetches its value from
// Bolånekoll. Two-step (fetch → preview → "Använd") so the overwrite of a manual
// value is never a surprise, and never auto-runs. Kept narrow so it wraps cleanly
// at 320/390 px without page-level horizontal overflow. `aria` names the second
// control's buttons apart from the first one's.
function BolanekollPull({
  status,
  preview,
  pull,
  apply,
  dismiss,
  pullLabel,
  emptyText,
  aria,
}: Pull & {
  pullLabel: string
  emptyText: string
  aria?: { use: string; cancel: string; retry: string }
}) {
  const tm = useMessages(m)
  const t = tm.inputs
  if (status === 'loading') {
    return <span className="mortgage-pull-note" aria-live="polite">{t.fetching}</span>
  }
  if (preview != null) {
    return (
      <div className="mortgage-pull-preview" aria-live="polite">
        <span className="mortgage-pull-note">{t.pulled(fmt(preview))}</span>
        <button type="button" className="field-breakdown-btn" onClick={apply} aria-label={aria?.use}>{t.use}</button>
        <button type="button" className="field-breakdown-btn mortgage-pull-dismiss" onClick={dismiss} aria-label={aria?.cancel ?? tm.common.cancel}>{tm.common.cancel}</button>
      </div>
    )
  }
  if (status === 'empty') {
    return (
      <div className="mortgage-pull-preview" aria-live="polite">
        <span className="mortgage-pull-note">{emptyText}</span>
        <button type="button" className="field-breakdown-btn" onClick={pull} aria-label={aria?.retry}>{t.retryArrow}</button>
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className="mortgage-pull-preview" role="alert">
        <span className="mortgage-pull-note mortgage-pull-error">{t.fetchFailed}</span>
        <button type="button" className="field-breakdown-btn" onClick={pull} aria-label={aria?.retry}>{t.retryArrow}</button>
      </div>
    )
  }
  return (
    <button type="button" className="field-breakdown-btn" onClick={pull}>
      {pullLabel}
    </button>
  )
}

function BankCol({
  name,
  onName,
  rate,
  onRate,
  bank,
  idSuffix,
}: {
  name: string
  onName: (v: string) => void
  rate: number
  onRate: (v: number) => void
  bank: BankFigures
  idSuffix: string
}) {
  const t = useMessages(m).inputs
  return (
    <div className="bank-col" data-testid={`proposed-bank-${idSuffix.toLowerCase()}`}>
      <div className="bank-header">
        <input className="bank-name-input" value={name} onChange={(e) => onName(e.target.value)} placeholder={t.bankName} aria-label={t.bankNameAria(idSuffix)} />
      </div>
      <Field label={t.rate}>
        <NumberInput value={rate} onChange={onRate} suffix="%" min={0} max={20} step={0.1} ariaLabel={t.rateAria(idSuffix)} />
      </Field>
      <MortgageComparisonRows leg={bank.mortgage} />
    </div>
  )
}

function CurrentMortgageCol({
  state,
  leg,
  onRefresh,
}: {
  state: CurrentMortgageComparatorState
  leg: MortgageComparisonLeg | null
  onRefresh: () => void
}) {
  const t = useMessages(m).inputs
  return (
    <div className="bank-col current-mortgage-col" data-testid="current-mortgage-column">
      <div className="bank-header current-mortgage-header">
        <span className="current-mortgage-title">{t.currentTitle}</span>
      </div>
      {state.status === 'ready' ? leg && (
        <>
          <Field label={t.rate}>
            <output className="current-mortgage-rate" data-testid="current-mortgage-rate">
              {leg.rate.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %
            </output>
          </Field>
          <MortgageComparisonRows leg={leg} />
          <footer className="current-mortgage-footer">
            <CurrentMortgageInfo source={state.cost.amortizationSource} />
            <button type="button" className="field-breakdown-btn current-mortgage-refresh" onClick={onRefresh}>{t.refresh}</button>
          </footer>
        </>
      ) : <CurrentMortgageStatus state={state} onRefresh={onRefresh} />}
    </div>
  )
}

function CurrentMortgageStatus({ state, onRefresh }: { state: Exclude<CurrentMortgageComparatorState, { status: 'ready' }>; onRefresh: () => void }) {
  const t = useMessages(m).inputs
  if (state.status === 'loading') return (
    <div className="current-mortgage-state" aria-live="polite">
      <p className="current-mortgage-note">{t.loadingCurrent}</p>
      <button type="button" className="field-breakdown-btn" onClick={onRefresh}>{t.refreshAgain}</button>
    </div>
  )
  if (state.status === 'empty') return (
    <div className="current-mortgage-state" aria-live="polite">
      <p className="current-mortgage-note">{t.noActive}</p>
      <button type="button" className="field-breakdown-btn" onClick={onRefresh}>{t.refresh}</button>
    </div>
  )
  if (state.status === 'missing-rate') return (
    <div className="current-mortgage-state" role="status">
      <p className="current-mortgage-note">{t.missingRate}</p>
      <button type="button" className="field-breakdown-btn" onClick={onRefresh}>{t.retryArrow}</button>
    </div>
  )
  return (
    <div className="current-mortgage-state" role="alert">
      <p className="current-mortgage-note mortgage-pull-error">{t.unavailable}</p>
      <button type="button" className="field-breakdown-btn" onClick={onRefresh}>{t.retryArrow}</button>
    </div>
  )
}

function MortgageComparisonRows({ leg }: { leg: MortgageComparisonLeg }) {
  const t = useMessages(m).inputs
  return (
    <div className="bank-breakdown mortgage-comparison-rows">
      <DerivedRow label={t.balance} value={<Money value={leg.balance} />} />
      <DerivedRow label={t.interestPerMonth} value={<Money value={leg.interest} />} />
      <DerivedRow label={t.amortPerMonth} value={<Money value={leg.amortization} />} />
      <DerivedRow rowClass="bank-total-row" label={t.payment} value={<Money value={leg.gross} />} />
      <DerivedRow rowClass="derived-relief" label={t.estRelief} value={<Money value={leg.relief} prefix="−" />} cls="positive" />
      <DerivedRow rowClass="derived-effective" label={t.afterDeduction} value={<Money value={leg.effective} />} cls="positive" />
    </div>
  )
}

function amortizationSourceText(source: 'declared' | 'observed' | 'none', t: { amortDeclared: string; amortObserved: string; amortNone: string }): string {
  return source === 'declared'
    ? t.amortDeclared
    : source === 'observed'
      ? t.amortObserved
      : t.amortNone
}

// Provenance for the live current-mortgage leg, tucked behind an info button so
// it never clutters or lengthens the comparison column. Popover (not hover
// Tooltip) so it opens on tap for mobile.
function CurrentMortgageInfo({ source }: { source: 'declared' | 'observed' | 'none' }) {
  const t = useMessages(m).inputs
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="current-mortgage-info-btn"
          data-testid="current-mortgage-info"
          aria-label={t.infoAria}
        >
          <Icon icon={Info} size={15} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="current-mortgage-info-popover"
          data-testid="current-mortgage-info-popover"
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <p className="current-mortgage-info-source">{t.infoSource}</p>
          <p>{t.updatedNow}</p>
          <p>{amortizationSourceText(source, t)}</p>
          <Popover.Arrow className="current-mortgage-info-arrow" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function ComparisonDeltas({
  deltas,
  bankAName,
  bankBName,
}: {
  deltas: ReturnType<typeof mortgageComparisonDeltas>
  bankAName: string
  bankBName: string
}) {
  const t = useMessages(m).inputs
  const difference = (label: string, delta: number, cheaper: string) => {
    const text = delta === 0 ? t.samePayment : t.cheaper(cheaper, fmt(Math.abs(delta)))
    return <div className="bank-diff-row" key={label}><span className="derived-label">{label}</span><span className={delta === 0 ? 'derived-value' : 'derived-value positive'}>{text}</span></div>
  }
  return (
    <div className="bank-diff-list" aria-label={t.diffsAria}>
      {difference(t.vsCurrent(bankAName), deltas.currentVsA.amount, deltas.currentVsA.cheaper === 'a' ? bankAName : t.currentTitle)}
      {difference(t.vsCurrent(bankBName), deltas.currentVsB.amount, deltas.currentVsB.cheaper === 'b' ? bankBName : t.currentTitle)}
      {difference(t.vs(bankAName, bankBName), deltas.aVsB.amount, deltas.aVsB.cheaper === 'a' ? bankAName : bankBName)}
    </div>
  )
}

function ProposedHomeCosts({ bankA, bankB, bankAName, bankBName, currentSharedCosts }: { bankA: BankFigures; bankB: BankFigures; bankAName: string; bankBName: string; currentSharedCosts: CurrentSharedCostState }) {
  const t = useMessages(m).inputs
  const column = (name: string, bank: BankFigures) => (
    <div className="proposed-home-cost-column" key={name}>
      <span className="proposed-home-cost-name">{name}</span>
      <DerivedRow label={t.propertyFee} value={<Money value={bank.tax} />} />
      <DerivedRow label={t.driftLabel} value={<Money value={bank.drift} />} />
      <DerivedRow rowClass="bank-total-row" label={t.totalHousing} value={<Money value={bank.total} />} />
      <DerivedRow rowClass="derived-effective" label={t.afterEstRelief} value={<Money value={bank.effective} />} cls="positive" />
    </div>
  )
  return (
    <section
      className="proposed-home-costs"
      aria-label={t.proposedAria}
      data-current-shared-cost-status={currentSharedCosts.status}
      data-current-shared-cost={currentSharedCosts.status === 'ready' ? currentSharedCosts.costsJoint : undefined}
    >
      <p className="proposed-home-costs-title">{t.proposedTitle}</p>
      <p className="proposed-home-costs-note">{t.proposedNote}</p>
      <div className="proposed-home-cost-grid">
        <CurrentSharedCostsColumn state={currentSharedCosts} />
        {column(bankAName, bankA)}
        {column(bankBName, bankB)}
      </div>
    </section>
  )
}

function CurrentSharedCostsColumn({ state }: { state: CurrentSharedCostState }) {
  const t = useMessages(m).inputs
  return (
    <div className="proposed-home-cost-column current-shared-cost-column" data-testid="current-shared-cost-column">
      <span className="proposed-home-cost-name">{t.householdNow}</span>
      {state.status === 'ready' ? (
        <>
          <DerivedRow label={t.propertyFee} value={t.includedInHouseholdNow} />
          <DerivedRow label={t.driftLabel} value={t.includedInHouseholdNow} />
          <DerivedRow rowClass="bank-total-row" label={t.allShared} value={<Money value={state.costsJoint} />} />
          <DerivedRow rowClass="derived-effective" label={t.afterEstRelief} value={t.notCalculated} />
        </>
      ) : <CurrentSharedCostsStatus status={state.status} />}
    </div>
  )
}

function CurrentSharedCostsStatus({ status }: { status: Exclude<CurrentSharedCostState['status'], 'ready'> }) {
  const t = useMessages(m).inputs
  const message = status === 'loading'
    ? t.sharedLoading
    : status === 'empty'
      ? t.sharedEmpty
      : t.sharedUnavailable
  return <p className="current-shared-cost-status" role={status === 'unavailable' ? 'alert' : 'status'}>{message}</p>
}

function StressTest({ inputs, constants }: { inputs: Inputs; constants: Constants }) {
  const [rate, setRate] = useState(inputs.interestRateA)
  const t = useMessages(m).inputs
  // Re-sync the slider to Bank A's rate whenever it changes (mirrors the
  // vanilla dataset.syncedRate behaviour in app.js).
  useEffect(() => {
    setRate(inputs.interestRateA)
  }, [inputs.interestRateA])

  const s = stressAt(inputs, rate, constants)
  const fill = (((rate - 0.5) / 11.5) * 100).toFixed(1) + '%'

  return (
    <div className="section">
      <div className="section-label">
        <span className="section-num">4</span>
        <span className="section-title">{t.stressTitle}</span>
      </div>
      <div className="stress-slider-wrap">
        <div className="stress-slider-header">
          <span className="stress-slider-label">{t.interestRate}</span>
          <span className="stress-slider-rate">{withDecimals(rate, 2)}&nbsp;%</span>
        </div>
        <input
          type="range"
          className="stress-slider-input"
          min={0.5}
          max={12}
          step={0.01}
          value={rate}
          style={{ '--fill': fill } as CSSProperties}
          onChange={(e) => setRate(parseFloat(e.target.value))}
          aria-label={t.stressAria}
        />
        <div className="stress-slider-bounds">
          <span>0,5&nbsp;%</span>
          <span>12&nbsp;%</span>
        </div>
        <div className="stress-results">
          <div className="stress-result-row">
            <span className="stress-result-label">{t.monthlyInterest}</span>
            <span className="stress-result-value">
              <Money value={s.monthlyInterest} />
            </span>
          </div>
          <div className="stress-result-row">
            <span className="stress-result-label">{t.totalMonthly}</span>
            <span className="stress-result-value" style={{ color: rate > 6 ? 'var(--warn)' : undefined }}>
              <Money value={s.total} />
            </span>
          </div>
          <div className="stress-result-row">
            <span className="stress-result-label">{t.afterRelief}</span>
            <span className="stress-result-value stress-result-relief">
              <Money value={s.afterRelief} />
            </span>
          </div>
        </div>
      </div>

      {/* Stress curve — total monthly cost across the rate range */}
      <ExpandableChartCard
        title={t.stressCurve}
        subtitle={t.stressCurveSub}
        preview={<StressChart inputs={inputs} rate={rate} constants={constants} compact />}
      >
        <div className="chart-overlay-chart">
          <StressChart inputs={inputs} rate={rate} constants={constants} />
        </div>
        <ChartLegend
          items={[
            { label: t.totalMonthly, token: 'accent' },
            { label: t.afterRelief, token: 'accentLight', dashed: true },
          ]}
        />
      </ExpandableChartCard>
    </div>
  )
}
