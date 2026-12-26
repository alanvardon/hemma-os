import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react'
import { Moon, Plus, Settings2, Sun } from 'lucide-react'
import { useStore, type DeletedInfo } from '../store/useStore'
import { useTheme } from '../App'
import Icon from '../components/Icon'
import LanguageToggle from '../components/LanguageToggle'
import { derive, ltvLimits, outdatedRules, withCurrentRules, type Constants } from '../lib/calc'
import { filterScenarios, sortScenarios, SORT_KEYS, type SortKey } from '../lib/scenarioList'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m as sharedMessages } from '../components/messages'
import { dashboardMessages } from './Bostadskalkyl.messages'
import ScenarioCard from '../components/ScenarioCard'
import UndoToast from '../components/UndoToast'
import ConstantsModal from '../components/ConstantsModal'
import RulesNotice from '../components/RulesNotice'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import { stockholmYear } from '../lib/date'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import { markVtTransition } from '../lib/viewTransition'
import { useToolPageActive } from '../lib/toolTransition'

// Per-card entrance (fade+rise), orchestrated by the grid's staggerChildren.
// Reduced motion collapses it to a no-op so cards appear instantly.
const cardVariants = (reduce: boolean): Variants =>
  reduce
    ? { hidden: { opacity: 1 }, show: { opacity: 1 } }
    : {
        hidden: { opacity: 0, y: 8 },
        show: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } },
      }

// What a card says about the settings it is calculated with.
const ruleProps = (c: Constants) => ({ limits: ltvLimits(c), olderRules: outdatedRules(c).length > 0 })

// Landing page for Bostadskalkyl — a purpose-built launcher (not the retired
// modal cards stretched onto a page). You land on a grid of saved scenarios and
// open one to edit it at /bostadskalkyl/:id. The first cell is always the add
// tile; an unsaved scratch draft, if any, pins right after it.

export default function ScenariosDashboard() {
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const { lang } = useLang()
  const t = useMessages(dashboardMessages)
  const shared = useMessages(sharedMessages)
  const untitled = shared.scenarioCard.untitled
  const reduce = useReducedMotion() ?? false

  const scenarios = useStore((s) => s.scenarios)
  const draftInputs = useStore((s) => s.draftInputs)
  const draftConstants = useStore((s) => s.draftConstants)
  const globalConstants = useStore((s) => s.globalConstants)
  const setGlobalConstants = useStore((s) => s.setGlobalConstants)
  const hydrate = useStore((s) => s.hydrate)
  const hydrated = useStore((s) => s.hydrated)
  const [thisYear] = useState(() => stockholmYear())
  const readFailed = useReadFailed('scenarios')
  const duplicateScenario = useStore((s) => s.duplicateScenario)
  const renameScenario = useStore((s) => s.renameScenario)
  const deleteScenario = useStore((s) => s.deleteScenario)
  const restoreScenario = useStore((s) => s.restoreScenario)
  const discardDraft = useStore((s) => s.discardDraft)

  // The dashboard is a scrollable page (not the locked two-column calc layout).
  useLayoutEffect(() => {
    document.documentElement.classList.remove('calc-layout')
  }, [])

  useEffect(() => {
    hydrate()
  }, [hydrate])

  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--paper').trim())
    }
    document.title = t.documentTitle
  }, [theme, t])

  const [undo, setUndo] = useState<{ open: boolean; info: DeletedInfo | null }>({
    open: false,
    info: null,
  })
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('recent')
  const [query, setQuery] = useState('')

  const handleDelete = (id: string) => {
    const info = deleteScenario(id)
    if (!info) return
    if (undoTimer.current) clearTimeout(undoTimer.current)
    setUndo({ open: true, info })
    undoTimer.current = setTimeout(() => setUndo((u) => ({ ...u, open: false })), 6000)
  }
  const handleUndo = () => {
    if (undo.info) restoreScenario(undo.info)
    if (undoTimer.current) clearTimeout(undoTimer.current)
    setUndo((u) => ({ ...u, open: false }))
  }

  // Add-tile + draft are pinned and excluded from sort/filter; only saved cards
  // are sorted and name-filtered.
  const visible = sortScenarios(filterScenarios(scenarios, query, untitled), sortKey, globalConstants, untitled)
  const draftRules = draftConstants ?? globalConstants
  const draftFigures = draftInputs ? derive(draftInputs, draftRules) : null
  const noMatches = scenarios.length > 0 && visible.length === 0
  const isEmpty = scenarios.length === 0 && !draftFigures
  // Until this page's read is done, and after a failed one with nothing saved on
  // this device, we don't know that there are no scenarios.
  const loading = !hydrated && scenarios.length === 0
  const unknown = hydrated && readFailed && scenarios.length === 0
  // Searching/sorting a handful of scenarios is furniture — only surface the
  // toolbar once the list is long enough to warrant it (plan 62).
  const showToolbar = scenarios.length >= 3

  const bkActive = useToolPageActive('/bostadskalkyl')

  // When we arrive via the card→page whoosh, suppress the dashboard's own
  // entrance (row stagger + Monthly count-up): the View Transition snapshots the
  // page at mount, so any in-progress entrance gets frozen and then "pops in"
  // after the zoom hands off. The whoosh itself is the entrance. Captured once at
  // mount — `data-vt-dir` is set just before navigation (see lib/viewTransition).
  const [viaWhoosh] = useState(
    () => typeof document !== 'undefined' && document.documentElement.dataset.vtDir === 'forward',
  )
  const entranceInstant = reduce || viaWhoosh

  const variants = cardVariants(entranceInstant)
  const container = {
    hidden: {},
    show: { transition: { staggerChildren: entranceInstant ? 0 : 0.03 } },
  }

  return (
    <>
      <div className={'bk-page-root' + (bkActive ? ' vt-page' : '')}>
        <header className="page-header">
          <div className="header-brand">
            <Link className="hub-link" to="/" viewTransition aria-label={shared.pageHeader.backLabel} onClick={() => markVtTransition('/bostadskalkyl', 'back')}>
              ‹<span className="hide-sm"> {shared.pageHeader.back}</span>
            </Link>
            <div>
              <h1>{t.title}</h1>
              <p className="tagline">{t.tagline}</p>
            </div>
          </div>
          <div className="header-actions">
            <button
              className="btn btn-ghost icon-sm"
              title={t.defaultSettings}
              aria-label={t.defaultSettings}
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
            {(!isEmpty || unknown) && (
              <button className="btn btn-primary icon-sm" aria-label={t.newPrefix + t.newSuffix} onClick={() => navigate('/bostadskalkyl/new')}>
                <span className="show-sm"><Icon icon={Plus} size={18} /></span>
                <span className="hide-sm">+ {t.newPrefix}{t.newSuffix}</span>
              </button>
            )}
          </div>
        </header>

        <div className="dashboard">
          {showToolbar && (
          <div className="dashboard-toolbar">
            <input
              className="dashboard-search"
              type="search"
              value={query}
              placeholder={t.searchPlaceholder}
              aria-label={t.searchAria}
              onChange={(e) => setQuery(e.target.value)}
            />
            <label className="dashboard-sort">
              <span>{t.sort}</span>
              <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} aria-label={t.sortAria}>
                {SORT_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {t.sortLabels[key]}
                  </option>
                ))}
              </select>
            </label>
            <span className="dashboard-count">
              {noMatches
                ? t.noMatches
                : t.count(visible.length)}
            </span>
          </div>
          )}

          {unknown && <ReadFailed className="empty-hero dashboard-empty" text={t.readFailed} />}

          {loading ? (
            <p className="dashboard-hint" role="status">{t.loading}</p>
          ) : isEmpty ? (
            !unknown && <div className="empty-hero dashboard-empty">
              <h2 className="empty-hero-title">{t.emptyTitle}</h2>
              <p className="empty-hero-text">{t.emptyText}</p>
              <div className="empty-hero-actions">
                <button type="button" className="btn btn-primary" onClick={() => navigate('/bostadskalkyl/new')}>{t.addNew}</button>
              </div>
            </div>
          ) : (
          <motion.div className="dashboard-list" variants={container} initial="hidden" animate="show">
            <motion.button
              type="button"
              className="dashboard-add-row"
              variants={variants}
              onClick={() => navigate('/bostadskalkyl/new')}
            >
              <span className="add-plus" aria-hidden="true">+</span>
              <span>{t.newScenario}</span>
            </motion.button>

            {draftFigures && draftInputs && (
              <ScenarioCard
                draft
                name={t.unsavedDraft}
                dateLabel={t.notSaved}
                inputs={draftInputs}
                figures={draftFigures}
                {...ruleProps(draftRules)}
                reduce={reduce}
                countUp={!entranceInstant}
                variants={variants}
                onOpen={() => navigate('/bostadskalkyl/new')}
                onContinue={() => navigate('/bostadskalkyl/new')}
                onDiscard={discardDraft}
              />
            )}

            <AnimatePresence>
              {visible.map((s) => {
                const dateStr = new Date(s.savedAt).toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })
                const constants = s.constants ?? globalConstants
                return (
                  <ScenarioCard
                    key={s.id}
                    name={s.name}
                    dateLabel={t.saved(dateStr)}
                    inputs={s.inputs}
                    figures={derive(s.inputs, constants)}
                    {...ruleProps(constants)}
                    reduce={reduce}
                    countUp={!entranceInstant}
                    variants={variants}
                    onOpen={() => navigate(`/bostadskalkyl/${s.id}`)}
                    onDuplicate={() => duplicateScenario(s.id, (s.name.trim() || untitled) + shared.scenarioCard.copySuffix)}
                    onRename={(name) => renameScenario(s.id, name)}
                    onDelete={() => handleDelete(s.id)}
                  />
                )
              })}
            </AnimatePresence>
          </motion.div>
          )}

          {noMatches && <p className="dashboard-hint">{t.noScenariosMatch(query.trim())}</p>}
        </div>
      </div>

      <UndoToast open={undo.open} message={undo.info ? t.deleted(undo.info.deleted.name) : ''} onUndo={handleUndo} />

      <ConstantsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        value={globalConstants}
        onChange={setGlobalConstants}
        title={t.defaultSettings}
        subtitle={t.defaultSettingsSubtitle}
        notice={<>
          <RulesNotice constants={globalConstants} onUpdate={() => setGlobalConstants(withCurrentRules(globalConstants))} />
          {/* Not before the load: the settings shown until then are not the saved ones. */}
          {hydrated && (
            <YearlyFiguresNotice
              tool="housing"
              year={thisYear}
              fastighetsavgiftCap={globalConstants.fastighetsavgiftCap}
              onUpdate={(fastighetsavgiftCap) => setGlobalConstants({ ...globalConstants, fastighetsavgiftCap })}
            />
          )}
        </>}
      />
    </>
  )
}
