import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Moon, Settings2, Sun } from 'lucide-react'
import { derive, withCurrentRules, type Constants } from '../lib/calc'
import { flushScenarioSave, useStore } from '../store/useStore'
import { useTheme } from '../App'
import Icon from '../components/Icon'
import LanguageToggle from '../components/LanguageToggle'
import InputsColumn, { type CurrentMortgageComparatorState, type CurrentSharedCostState } from '../components/InputsColumn'
import SummaryColumn from '../components/SummaryColumn'
import { useMessages } from '../components/LanguageProvider'
import { m as sharedMessages } from '../components/messages'
import { bostadMessages, dashboardMessages } from './Bostadskalkyl.messages'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import { failedReads } from '../lib/read-status'
import SavePrompt from '../components/SavePrompt'
import DriftModal from '../components/DriftModal'
import SavingsModal from '../components/SavingsModal'
import ConstantsModal from '../components/ConstantsModal'
import RulesNotice from '../components/RulesNotice'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import { stockholmYear } from '../lib/date'
import UndoToast from '../components/UndoToast'
import { Money } from '../components/AnimatedNumber'
import { loadActiveMortgageCostSnapshot, loadMortgageBalanceSnapshot } from '../lib/mortgage-store'
import { activeAgreementBalance, activeAgreementMonthlyCost, activeAgreementMortgage } from '../lib/mortgage'
import { loadBudget } from '../lib/hushallsbudget-store'
import { computeBudget } from '../lib/hushallsbudget'

export type PullStatus = 'idle' | 'loading' | 'error' | 'empty'

export default function Bostadskalkyl() {
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const t = useMessages(bostadMessages)
  const listTitle = useMessages(dashboardMessages).title
  const shared = useMessages(sharedMessages)
  const { id } = useParams() // present on /bostadskalkyl/:id; absent on /new
  const isNew = !id

  const [thisYear] = useState(() => stockholmYear())

  // Lock viewport scroll for the two-column calculator layout
  useLayoutEffect(() => {
    document.documentElement.classList.add('calc-layout')
    return () => document.documentElement.classList.remove('calc-layout')
  }, [])

  // Store
  const inputs = useStore((s) => s.inputs)
  const setField = useStore((s) => s.setField)
  const constants = useStore((s) => s.constants)
  const setConstants = useStore((s) => s.setConstants)
  const mode = useStore((s) => s.mode)
  const scenarios = useStore((s) => s.scenarios)
  const activeScenarioId = useStore((s) => s.activeScenarioId)
  const hydrate = useStore((s) => s.hydrate)
  const openScenario = useStore((s) => s.openScenario)
  const openDraft = useStore((s) => s.openDraft)
  const saveDraftAsScenario = useStore((s) => s.saveDraftAsScenario)
  const renameScenario = useStore((s) => s.renameScenario)
  const duplicateScenario = useStore((s) => s.duplicateScenario)
  const savingsItems = useStore((s) => s.savingsItems)
  const savePending = useStore((s) => s.savePending)
  const hydrated = useStore((s) => s.hydrated)
  const readFailed = useReadFailed('scenarios')
  // Not found after a failed read is not the same as deleted: the scenario may
  // only be missing from the copy on this device.
  const unfetched = !isNew && hydrated && readFailed && !scenarios.some((s) => s.id === id)

  // Bind the calculator to the route: the scratch draft (/new) or a saved
  // scenario (/:id). Hydrate is idempotent, so this is safe on every mount.
  useEffect(() => {
    void hydrate().then(() => {
      if (isNew) openDraft()
      else if (id && !openScenario(id) && !failedReads().has('scenarios')) navigate('/bostadskalkyl', { replace: true })
    })
  }, [id, isNew, hydrate, openScenario, openDraft, navigate])

  // Save a waiting edit on hide / page close / leaving the route.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushScenarioSave()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flushScenarioSave)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flushScenarioSave)
      flushScenarioSave()
    }
  }, [])

  // Sync theme-color meta + page title on this route
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const paper = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()
      meta.setAttribute('content', paper)
    }
    document.title = t.documentTitle
  }, [theme, t])

  const figures = useMemo(() => derive(inputs, constants), [inputs, constants])
  // Savings augment the cash surplus / shortfall (P&L + mobile bar), Phase 7.
  const savingsTotal = useMemo(() => savingsItems.reduce((s, i) => s + (i.amount || 0), 0), [savingsItems])
  const totalBalance = figures.cashBalance + savingsTotal

  const [driftOpen, setDriftOpen] = useState(false)
  const [savingsOpen, setSavingsOpen] = useState(false)
  const [savePromptOpen, setSavePromptOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const active = scenarios.find((s) => s.id === activeScenarioId)
  const isBound = mode === 'bound' && !!active

  // Undo for "update to today's rules". It may only write back to the scenario
  // or draft it came from, and never over a later edit, so it is forgotten as
  // soon as the target or the settings object differs from what the update left.
  const [rulesUndo, setRulesUndo] = useState<{ previous: Constants; applied: Constants; scenarioId: string | null } | null>(null)
  if (rulesUndo && (rulesUndo.applied !== constants || rulesUndo.scenarioId !== activeScenarioId)) {
    setRulesUndo(null)
  }
  useEffect(() => {
    if (!rulesUndo) return
    const timer = setTimeout(() => setRulesUndo(null), 6000)
    return () => clearTimeout(timer)
  }, [rulesUndo])

  const handleUpdateRules = () => {
    const applied = withCurrentRules(constants)
    setConstants(applied)
    setRulesUndo({ previous: constants, applied, scenarioId: activeScenarioId })
  }
  const handleUndoRules = () => {
    if (!rulesUndo) return
    setConstants(rulesUndo.previous)
    setRulesUndo(null)
  }

  // Plan 118 — explicit pull of Bolånekoll's current mortgage balance into this
  // scenario/draft. The store read guards household scope internally; the
  // request id below discards a stale result from a rapid re-click or a
  // household switch so it can never apply an outdated amount.
  const [pullStatus, setPullStatus] = useState<PullStatus>('idle')
  const [pullPreview, setPullPreview] = useState<number | null>(null)
  const pullReqRef = useRef(0)

  // Plan 125 — this is deliberately a second, live read-only view. It never
  // touches inputs.currentMortgage: that field remains Plan 118's explicit
  // scenario snapshot and can therefore differ from today's Bolånkoll costs.
  const [currentComparator, setCurrentComparator] = useState<CurrentMortgageComparatorState>({ status: 'loading' })
  const comparatorReqRef = useRef(0)

  // The current household total shown in Bolånkoll comes from the saved
  // Hushållsbudget's joint costs. Keep this independent from the mortgage
  // snapshot: a missing budget is authoritative empty data, while a rejected
  // read is unavailable and must never fall back to the example budget.
  const [currentSharedCosts, setCurrentSharedCosts] = useState<CurrentSharedCostState>({ status: 'loading' })
  const sharedCostsReqRef = useRef(0)

  const refreshCurrentComparator = useCallback(async () => {
    const reqId = ++comparatorReqRef.current
    setCurrentComparator({ status: 'loading' })
    let snapshot: Awaited<ReturnType<typeof loadActiveMortgageCostSnapshot>>
    try {
      snapshot = await loadActiveMortgageCostSnapshot()
    } catch {
      snapshot = null
    }
    // A manual refresh, route unmount, or a household-scope transition can
    // supersede this read. Never paint its data after that point.
    if (reqId !== comparatorReqRef.current) return
    if (!snapshot) {
      setCurrentComparator({ status: 'unavailable' })
      return
    }
    const cost = activeAgreementMonthlyCost(snapshot.mortgages, snapshot.parts, snapshot.periods, snapshot.payments)
    if (!cost.mortgageId || cost.balance <= 0) {
      setCurrentComparator({ status: 'empty' })
      return
    }
    if (cost.rate == null || cost.interest == null) {
      setCurrentComparator({ status: 'missing-rate', missingRatePartIds: cost.missingRatePartIds })
      return
    }
    setCurrentComparator({ status: 'ready', cost: { ...cost, rate: cost.rate, interest: cost.interest }, updatedAt: new Date() })
  }, [])

  const loadCurrentSharedCosts = useCallback(async () => {
    const reqId = ++sharedCostsReqRef.current
    setCurrentSharedCosts({ status: 'loading' })
    try {
      const budget = await loadBudget()
      if (reqId !== sharedCostsReqRef.current) return
      if (!budget) {
        setCurrentSharedCosts({ status: 'empty' })
        return
      }
      setCurrentSharedCosts({ status: 'ready', costsJoint: computeBudget(budget).costsJoint })
    } catch {
      if (reqId !== sharedCostsReqRef.current) return
      setCurrentSharedCosts({ status: 'unavailable' })
    }
  }, [])

  // Auto-load on every Bostadskalkyl visit. The snapshot loader captures one
  // household scope and returns either all four resources or no live result.
  useEffect(() => {
    const comparatorRequests = comparatorReqRef
    const pullRequests = pullReqRef
    const sharedCostRequests = sharedCostsReqRef
    void refreshCurrentComparator()
    void loadCurrentSharedCosts()
    return () => {
      comparatorRequests.current++
      pullRequests.current++
      sharedCostRequests.current++
    }
  }, [loadCurrentSharedCosts, refreshCurrentComparator])

  const handlePullMortgage = async () => {
    const reqId = ++pullReqRef.current
    setPullStatus('loading')
    setPullPreview(null)
    let snap: Awaited<ReturnType<typeof loadMortgageBalanceSnapshot>>
    try {
      snap = await loadMortgageBalanceSnapshot()
    } catch {
      snap = null
    }
    if (reqId !== pullReqRef.current) return // superseded — discard stale result
    if (!snap) { setPullStatus('error'); return }
    // Distinguish a genuine "no debt to pull" (no active agreement or no scoped
    // parts) from a positive balance. Never write 0 into the field.
    const hasAgreement = activeAgreementMortgage(snap.mortgages) != null
    const amount = activeAgreementBalance(snap.mortgages, snap.parts, snap.payments)
    if (!hasAgreement || snap.parts.length === 0 || amount <= 0) {
      setPullStatus('empty')
      setPullPreview(null)
      return
    }
    setPullStatus('idle')
    setPullPreview(amount)
  }

  const handleApplyPull = () => {
    if (pullPreview == null) return
    setField('currentMortgage', pullPreview)
    setPullPreview(null)
    setPullStatus('idle')
  }

  const handleDismissPull = () => {
    pullReqRef.current++ // cancel any in-flight read
    setPullPreview(null)
    setPullStatus('idle')
  }

  if (unfetched) {
    return (
      <div className="bostad-root">
        <header className="page-header">
          <div className="header-brand">
            <Link className="hub-link" to="/bostadskalkyl">‹<span className="hide-sm">{t.back}</span></Link>
            <h1>{listTitle}</h1>
          </div>
          <div className="header-actions">
            <button
              className="btn btn-ghost theme-toggle-btn"
              title={shared.themeToggle.label}
              aria-label={shared.themeToggle.label}
              onClick={toggleTheme}
            >
              <Icon icon={theme === 'dark' ? Moon : Sun} size={18} />
            </button>
            <LanguageToggle />
          </div>
        </header>
        <div className="dashboard">
          <ReadFailed className="empty-hero dashboard-empty" text={t.readFailed} />
        </div>
      </div>
    )
  }

  return (
    <div className="bostad-root">
      <header className="page-header">
        <div className="header-brand">
          <Link className="hub-link" to="/bostadskalkyl">‹<span className="hide-sm">{t.back}</span></Link>
          <div>
            {isBound ? (
              <input
                className="scenario-title-input"
                value={active.name}
                aria-label={t.scenarioName}
                placeholder={t.untitledPlaceholder}
                onChange={(e) => renameScenario(active.id, e.target.value)}
              />
            ) : (
              <h1>{t.newScenario}</h1>
            )}
            <p className="tagline">
              {isBound ? (
                <span className="save-indicator">{savePending ? shared.common.saving : t.allSaved}</span>
              ) : (
                t.unsavedDraft
              )}
            </p>
          </div>
        </div>
        <div className="header-actions">
          <button
            className="btn btn-ghost"
            title={t.settings}
            aria-label={t.settings}
            onClick={() => setSettingsOpen(true)}
          >
            <Icon icon={Settings2} size={18} />
          </button>
          <button
            className="btn btn-ghost theme-toggle-btn"
            title={shared.themeToggle.label}
            aria-label={shared.themeToggle.label}
            onClick={toggleTheme}
          >
            <Icon icon={theme === 'dark' ? Moon : Sun} size={18} />
          </button>
          <LanguageToggle />
          {isBound ? (
            <button
              className="btn btn-ghost"
              onClick={() => {
                const copyName = (active.name.trim() || shared.scenarioCard.untitled) + shared.scenarioCard.copySuffix
                const copyId = duplicateScenario(active.id, copyName)
                if (copyId) navigate(`/bostadskalkyl/${copyId}`)
              }}
            >
              {t.duplicate}
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => setSavePromptOpen(true)}>
              {t.save}<span className="hide-sm">{t.saveSuffix}</span>
            </button>
          )}
        </div>
      </header>

      <main className="layout">
        <InputsColumn
          notice={<>
            <RulesNotice constants={constants} onUpdate={handleUpdateRules} />
            {/* Not before the load: the settings shown until then are not the saved ones. */}
            {hydrated && (
              <YearlyFiguresNotice
                tool="housing"
                year={thisYear}
                fastighetsavgiftCap={constants.fastighetsavgiftCap}
                onUpdate={(fastighetsavgiftCap) => setConstants({ ...constants, fastighetsavgiftCap })}
              />
            )}
          </>}
          inputs={inputs}
          setField={setField}
          figures={figures}
          constants={constants}
          onOpenDrift={() => setDriftOpen(true)}
          onPullMortgage={handlePullMortgage}
          pullStatus={pullStatus}
          pullPreview={pullPreview}
          onApplyPull={handleApplyPull}
          onDismissPull={handleDismissPull}
          currentComparator={currentComparator}
          onRefreshCurrentComparator={refreshCurrentComparator}
          currentSharedCosts={currentSharedCosts}
        />
        <SummaryColumn
          inputs={inputs}
          setField={setField}
          figures={figures}
          constants={constants}
          savingsTotal={savingsTotal}
          onOpenSavings={() => setSavingsOpen(true)}
        />
      </main>

      {/* Mobile key-figures bar */}
      <div className="mobile-bar">
        <div className="mobile-bar-inner">
          <div className="mobile-stat">
            <span className="mobile-stat-label">{t.mobileMonthly}</span>
            <span className="mobile-stat-val">
              <Money value={figures.totalMonthly} />
            </span>
          </div>
          <div className="mobile-stat">
            <span className="mobile-stat-label">{t.mobileBalance}</span>
            <span className={`mobile-stat-val ${totalBalance >= 0 ? 'positive' : 'negative'}`}>
              <Money value={totalBalance} signed />
            </span>
          </div>
        </div>
      </div>

      <UndoToast open={rulesUndo !== null} message={t.rulesUpdated} onUndo={handleUndoRules} />

      <SavePrompt
        open={savePromptOpen}
        mode="new"
        activeName=""
        onOpenChange={setSavePromptOpen}
        onSaveNew={(name) => {
          const newScenarioId = saveDraftAsScenario(name.trim() || shared.scenarioCard.untitled)
          navigate(`/bostadskalkyl/${newScenarioId}`)
        }}
        onUpdate={() => {}}
      />

      <DriftModal open={driftOpen} onOpenChange={setDriftOpen} />
      <SavingsModal open={savingsOpen} onOpenChange={setSavingsOpen} />

      <ConstantsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        value={constants}
        onChange={setConstants}
        title={t.settings}
        subtitle={isBound ? t.settingsBound : t.settingsDraft}
      />
    </div>
  )
}
