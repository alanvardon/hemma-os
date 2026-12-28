import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import Collapse from '../../components/Collapse'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import Segmented from '../../components/Segmented'
import { SHEET_QUERY } from '../../components/sheetQuery'
import { useBolanekollPull, type Pull } from '../../components/useBolanekollPull'
import { HOME_SALE_TAX_PCT, isBeforeTax, type Inputs } from '../../lib/calc'
import { activeAgreementBalance, activeAgreementMortgage, purchasePrice } from '../../lib/mortgage'
import { loadMortgageBalanceSnapshot, loadPurchasePriceSnapshot } from '../../lib/mortgage-store'
import { m } from '../Bostadskalkyl.messages'
import AmountField from './AmountField'
import { bankName, kr, M, pct, type FigurePart, type Shown } from './shared'

const PARTS = ['sale', 'buy', 'month', 'banks'] as const
type NumberKey = { [K in keyof Inputs]: Inputs[K] extends number ? K : never }[keyof Inputs]
export interface FiguresTarget { part: FigurePart; field?: keyof Inputs; key: number }

/** Every figure a home is worked out with, in four parts. Used as it is written. */
export default function FiguresPanel({ target, shown, onClose, onRunning, toasts }: {
  target: FiguresTarget | null
  shown: Shown
  onClose: () => void
  onRunning: () => void
  toasts?: ReactNode
}) {
  return (
    <DialogShell variant="panel" modal={false} open={target !== null} onClose={onClose}>
      {/* Another home is other fields: nothing half written comes along. */}
      <Body key={shown.id ?? 'draft'} target={target} shown={shown} onClose={onClose} onRunning={onRunning} />
      {toasts}
    </DialogShell>
  )
}

function Body({ target, shown, onClose, onRunning }: { target: FiguresTarget | null; shown: Shown; onClose: () => void; onRunning: () => void }) {
  const t = useMessages(m).figures
  const [part, setPart] = useState<FigurePart>(target?.part ?? 'sale')
  const [seen, setSeen] = useState(target)
  if (target && target !== seen) { setSeen(target); setPart(target.part) }
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!target?.field) return
    const timer = setTimeout(() => {
      const field = body.current?.querySelector<HTMLElement>(`[data-field="${target.field}"]`)
      field?.scrollIntoView?.({ block: 'center' })
      // Not on a phone: the keyboard would cover the panel that just opened.
      if (!window.matchMedia?.(SHEET_QUERY).matches) field?.querySelector('input')?.select()
      field?.classList.add('is-asked')
    }, 40)
    return () => clearTimeout(timer)
  }, [target])
  return (
    <>
      <PanelHeader title={t.title} />
      <PanelBody>
        <div className="bo-panel" ref={body}>
          <Segmented small ariaLabel={t.part} value={part} onChange={setPart} options={PARTS.map((v) => ({ v, label: t.parts[v] }))} />
          <h4>{t.partNames[part]}</h4>
          <div className="form-grid" key={part}>
            {part === 'sale' && <Sale shown={shown} />}
            {part === 'buy' && <Buy shown={shown} />}
            {part === 'month' && <Month shown={shown} onRunning={onRunning} />}
            {part === 'banks' && <Banks shown={shown} />}
          </div>
        </div>
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button></PanelFooter>
    </>
  )
}

/** The field for one of the home's figures. */
const fieldOf = ({ inputs, setField }: Shown) => (key: NumberKey) => ({ field: key, value: inputs[key], onChange: (value: number) => setField(key, value) })

function Sale({ shown }: { shown: Shown }) {
  const t = useMessages(m).figures
  const p = useMessages(m).pull
  const { inputs: i, figures: f, setField } = shown
  const field = fieldOf(shown)
  const mortgage = useBolanekollPull(async () => {
    const read = await loadMortgageBalanceSnapshot()
    if (!read) return null
    // There really is no debt: no agreement, or no parts in it.
    if (activeAgreementMortgage(read.mortgages) == null || read.parts.length === 0) return 0
    return activeAgreementBalance(read.mortgages, read.parts, read.payments)
  }, (amount) => setField('currentMortgage', amount))
  const purchase = useBolanekollPull(async () => {
    const valuations = await loadPurchasePriceSnapshot()
    return valuations && purchasePrice(valuations)
  }, (amount) => setField('purchasePrice', amount))

  const beforeTax = isBeforeTax(i, f.sale)
  const net = beforeTax ? t.netBeforeTax : f.sale.kind === 'gain' ? t.netAfterTax : t.netProceeds
  const help = beforeTax ? t.saleHelpUnknown : f.sale.kind === 'loss' ? t.saleHelpLoss : f.sale.kind === 'gain' && f.sale.tax > 0 ? t.saleHelpDeferral : null
  return (
    <>
      <AmountField label={t.salePrice} {...field('salePrice')} />
      <AmountField label={t.currentMortgage} {...field('currentMortgage')}>
        <Fetch {...mortgage} empty={p.noBalance} label={p.mortgage} aria={{ pull: p.mortgageAria, use: p.useMortgage, cancel: p.cancelMortgage, retry: p.retryMortgage }} />
      </AmountField>
      <AmountField label={t.purchasePrice} {...field('purchasePrice')}>
        <Fetch {...purchase} empty={p.noPurchase} label={p.purchase} aria={{ pull: p.purchaseAria, use: p.usePurchase, cancel: p.cancelPurchase, retry: p.retryPurchase }} />
      </AmountField>
      <AmountField label={t.agentCost} {...field('agentCost')} />
      <AmountField label={t.movingCost} {...field('movingCost')} />
      <Deductions shown={shown} />
      <dl className="sum" data-testid="sale-result">
        <div className="sum-row"><dt>{t.takeaway}</dt><dd>{M(f.totalTakeaway)}</dd></div>
        <div className="sum-row"><dt>{t.agentMoving}</dt><dd>{M(-(i.agentCost + i.movingCost))}</dd></div>
        {f.sale.kind === 'gain' && <div className="sum-row"><dt>{t.saleTax(HOME_SALE_TAX_PCT)}</dt><dd>{M(f.sale.tax > 0 ? -f.sale.tax : f.sale.tax)}</dd></div>}
        <div className="sum-row is-total"><dt>{net}</dt><dd>{M(f.netProceeds)}</dd></div>
      </dl>
      {help && <p className="panel-note">{help}</p>}
      <h4>{t.currentLoan}</h4>
      <AmountField label={t.currentTerm} unit={t.years} whole min={1} max={100} {...field('currentTerm')} />
      <AmountField label={t.currentAmortRate} unit="%" decimals max={100} {...field('currentAmortRate')} />
    </>
  )
}

// The deductions few people have. They start open when one of them holds a
// value, so that nothing hidden changes the tax unseen.
function Deductions({ shown }: { shown: Shown }) {
  const t = useMessages(m).figures
  const field = fieldOf(shown)
  const { purchaseCosts, improvements, previousDeferral } = shown.inputs
  const [choice, setChoice] = useState<boolean | null>(null)
  const hasValue = purchaseCosts !== 0 || improvements !== 0 || previousDeferral !== 0
  // Remembered, so that clearing the last value doesn't close it while typing.
  if (choice === null && hasValue) setChoice(true)
  const open = choice ?? hasValue
  return (
    <div>
      <button type="button" className="link-btn bo-fold-button" aria-expanded={open} onClick={() => setChoice(!open)}>{t.deductions}<Icon icon={ChevronDown} size={16} /></button>
      <Collapse open={open} className="bo-fold" animateFirst={false}>
        <div className="form-grid">
          <AmountField label={t.purchaseCosts} hint={t.purchaseCostsHint} {...field('purchaseCosts')} />
          <AmountField label={t.improvements} hint={t.improvementsHint} {...field('improvements')} />
          <AmountField label={t.previousDeferral} hint={t.previousDeferralHint} {...field('previousDeferral')} />
        </div>
      </Collapse>
    </div>
  )
}

function Buy({ shown }: { shown: Shown }) {
  const messages = useMessages(m)
  const t = messages.figures
  const field = fieldOf(shown)
  const { inputs: i, figures: f, constants: c } = shown
  const [link, setLink] = useState('')
  const linkId = useId()
  const open = () => {
    const address = link.trim()
    if (address) window.open(/^https?:\/\//i.test(address) ? address : 'https://' + address, '_blank', 'noopener')
  }
  const low = i.newPrice > 0 && f.depositPct < c.minDownPaymentPct
  return (
    <>
      <AmountField label={t.newPrice} {...field('newPrice')} />
      <AmountField label={t.deposit} {...field('deposit')} warn={low}
        hint={`${messages.month.depositOf(pct(f.depositPct))}. ${low ? messages.month.depositLow(c.minDownPaymentPct, kr(i.newPrice * c.minDownPaymentPct / 100)) : messages.month.depositMin(c.minDownPaymentPct)}`} />
      <AmountField label={t.existingPantbrev} hint={t.existingPantbrevHint} {...field('existingPantbrev')} />
      <div className="form-field bo-field">
        <label htmlFor={linkId}>{t.listing}</label>
        <div className="bo-link">
          <input id={linkId} type="text" inputMode="url" autoComplete="off" aria-describedby={linkId + '-hint'} value={link} placeholder="hemnet.se/bostad/…" onChange={(event) => setLink(event.target.value)} />
          <button type="button" className="btn btn-ghost" disabled={!link.trim()} onClick={open}>{t.openListing}</button>
        </div>
        <small id={linkId + '-hint'}>{t.listingHint}</small>
      </div>
      <dl className="sum">
        <div className="sum-row"><dt>{t.loan}</dt><dd>{M(f.loanAmount)}</dd></div>
        <div className="sum-row"><dt>{t.newPantbrev}</dt><dd>{M(f.newPantbrevNeeded)}</dd></div>
        <div className="sum-row"><dt>{messages.upfront.whyLagfart(pct(c.lagfartPct, 2))}</dt><dd>{M(f.lagfart)}</dd></div>
        <div className="sum-row"><dt>{messages.upfront.whyPantbrev(pct(c.pantbrevPct, 2))}</dt><dd>{M(f.pantbrevCost)}</dd></div>
        <div className="sum-row is-total"><dt>{t.needed}</dt><dd>{M(f.totalUpfront)}</dd></div>
      </dl>
    </>
  )
}

function Month({ shown, onRunning }: { shown: Shown; onRunning: () => void }) {
  const t = useMessages(m).figures
  const field = fieldOf(shown)
  const { inputs: i, figures: f, constants: c, setField } = shown
  const least = f.requiredAmortRate
  const low = i.amortRate < least
  const over = i.propertyTax > c.fastighetsavgiftCap
  return (
    <>
      <AmountField label={t.amortRate} unit="%" decimals max={100} {...field('amortRate')} warn={low} hint={(low ? t.belowMin : t.statutoryMin)(pct(least))}>
        {i.amortRate !== least && <button type="button" className="link-btn" onClick={() => setField('amortRate', least)}>{t.useMin(pct(least))}</button>}
      </AmountField>
      <AmountField label={t.income} unit={t.perYear} {...field('grossAnnualIncome')} hint={c.amort.incomeSurchargePct > 0 ? t.incomeHint : t.incomeHintNoSurcharge} />
      <AmountField label={t.propertyTax} unit={t.perYear} {...field('propertyTax')} warn={over} hint={(over ? t.overCap : t.capped)(kr(c.fastighetsavgiftCap))} />
      <AmountField label={t.drift} unit={t.perMonth} {...field('driftkostnad')}>
        <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onRunning}>{t.itemise}</button>
      </AmountField>
    </>
  )
}

function Banks({ shown }: { shown: Shown }) {
  const t = useMessages(m).figures
  const field = fieldOf(shown)
  const { inputs: i, setField } = shown
  return (
    <>
      <p className="panel-note">{t.banksHint}</p>
      <FormField label={t.bankName('A')}><input type="text" autoComplete="off" value={i.bankAName} onChange={(event) => setField('bankAName', event.target.value)} /></FormField>
      <AmountField label={t.rate(bankName(i, 'a'))} unit="%" decimals max={100} {...field('interestRateA')} />
      <FormField label={t.bankName('B')}><input type="text" autoComplete="off" value={i.bankBName} onChange={(event) => setField('bankBName', event.target.value)} /></FormField>
      <AmountField label={t.rate(bankName(i, 'b'))} unit="%" decimals max={100} {...field('interestRateB')} />
    </>
  )
}

/** Brings an amount from Bolånekoll. It is shown first, and only used when asked,
 *  so that nothing written by hand is lost by surprise. */
function Fetch({ status, preview, pull, apply, dismiss, label, empty, aria }: Pull & {
  label: string
  empty: string
  aria: { pull: string; use: string; cancel: string; retry: string }
}) {
  const t = useMessages(m).pull
  if (status === 'loading') return <p className="bo-fetch" role="status">{t.loading}</p>
  if (preview != null) return (
    <p className="bo-fetch" role="status">
      <span>{t.found(kr(preview))}</span>
      <button type="button" className="link-btn" onClick={apply} aria-label={aria.use}>{t.use}</button>
      <button type="button" className="link-btn is-quiet" onClick={dismiss} aria-label={aria.cancel}>{t.cancel}</button>
    </p>
  )
  if (status !== 'idle') return (
    <p className="bo-fetch" role={status === 'error' ? 'alert' : 'status'}>
      <span className={status === 'error' ? 'is-warn' : undefined}>{status === 'error' ? t.failed : empty}</span>
      <button type="button" className="link-btn" onClick={pull} aria-label={aria.retry}>{t.retry}</button>
    </p>
  )
  return <button type="button" className="link-btn" onClick={pull} aria-label={aria.pull}>{label}</button>
}
