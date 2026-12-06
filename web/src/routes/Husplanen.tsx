// Husplanen (plan 140): the attic planner. Each of the household's plan
// variants (plan 149) is one document (PlanV2) loaded and saved through
// husplanen-store, one open at a time; this route is
// the shell around it (all copy in English) — the lazy 3D scene, the panels, undo/redo, debounced
// saves and the read/empty/error states. Geometry and advice come from the
// pure core in lib/husplanen; nothing here computes them.

import { Check, LocateFixed, Lock, LockOpen, Maximize, Minimize } from 'lucide-react'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useToolPageActive } from '../lib/toolTransition'
import PageHeader from '../components/PageHeader'
import ThemeToggle from '../components/ThemeToggle'
import Segmented from '../components/Segmented'
import { useToast } from '../components/useToast'
import { useConfirm } from '../components/useConfirm'
import { useSaveFlash } from '../components/useSaveFlash'
import { deriveGeometry } from '../lib/husplanen/attic'
import { skyHolesOk } from '../lib/husplanen/items'
import { measureSteps } from '../lib/husplanen/measure'
import { examplePlan, type PlanV2, type ViewPrefs } from '../lib/husplanen/plan'
import { applyFixAll, fixPreview, type Fix } from '../lib/husplanen/fixes'
import { checkRules, type RuleResult } from '../lib/husplanen/rules'
import { warningFocus } from '../lib/husplanen/warningFocus'
import { planWarnings, type Warning } from '../lib/husplanen/warnings'
import { computeZones } from '../lib/husplanen/zones'
import type { CameraPresetId, MovePatch, SceneHandle } from './husplanen/scene/Scene'
import LayoutPanel from './husplanen/LayoutPanel'
import MaterialsPanel from './husplanen/MaterialsPanel'
import MeasurePanel, { MEASURE_END } from './husplanen/MeasurePanel'
import RoomPanel from './husplanen/RoomPanel'
import SavePanel, { ImportBox } from './husplanen/SavePanel'
import ComparePanel from './husplanen/ComparePanel'
import VariantsBar from './husplanen/VariantsBar'
import DrawingView from './husplanen/DrawingSheet'
import SceneHost from './husplanen/SceneHost'
import SunControl from './husplanen/SunControl'
import { fmt } from './husplanen/fmt'
import { downloadJson } from './husplanen/importPlan'
import { photoStatus, type PhotoPhase } from './husplanen/photoMode'
import { addItem, duplicateItem, newItemId, patchItem, removeItem } from './husplanen/planOps'
import { usePlanEditor } from './husplanen/usePlanEditor'
import { useWarningFocus } from './husplanen/useWarningFocus'
import { fixTarget, useFixes } from './husplanen/useFixes'
import FixList from './husplanen/FixList'
import { loadViewPrefs, saveViewPrefs } from './husplanen/viewPrefs'

// walk mode is its own small chunk, loaded the first time someone walks
const WalkMode = lazy(() => import('./husplanen/WalkMode'))

const NO_WARNINGS: Record<string, Warning[]> = {}
/** The toast after a suggested fix is applied (plan 152); it carries an Undo button. */
const FIX_APPLIED = 'Fix applied'
const NO_RULES: readonly RuleResult[] = []

type Tab = 'plan' | 'material' | 'room' | 'measure' | 'save'
const TABS: { v: Tab; label: string }[] = [
  { v: 'plan', label: 'Plan' },
  { v: 'material', label: 'Material' },
  { v: 'room', label: 'Room' },
  { v: 'measure', label: 'Measure' },
  { v: 'save', label: 'Save' },
]

const CAMERAS: { id: CameraPresetId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'plan', label: 'Floor plan' },
  { id: 'east', label: 'From the east' },
  { id: 'eye', label: 'Eye level' },
  { id: 'below', label: 'Floor below' },
  { id: 'section', label: 'Section' },
]

export default function Husplanen() {
  const active = useToolPageActive('/husplanen')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useEffect(() => { document.title = 'Husplanen — Hemma·OS' }, [])

  const { toast, showToast } = useToast(4200)
  const { saveVisible: saved, flashSaved } = useSaveFlash()
  const confirm = useConfirm()
  const editor = usePlanEditor({ onSaved: flashSaved, onError: showToast })
  const { phase, plan, update } = editor

  const [view, setViewState] = useState<ViewPrefs>(loadViewPrefs)
  const setView = useCallback((v: ViewPrefs) => { setViewState(v); saveViewPrefs(v) }, [])
  const [tab, setTab] = useState<Tab>('plan')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [cam, setCam] = useState<CameraPresetId | null>(null)
  const [activeStep, setActiveStep] = useState<string | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [walking, setWalking] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  /** Photo mode (plan 143): the path tracer's phase and progress, null when off. */
  const [photo, setPhoto] = useState<{ phase: Exclude<PhotoPhase, 'off' | 'failed'>; samples: number; max: number } | null>(null)
  const sceneRef = useRef<SceneHandle>(null)
  const photoBtn = useRef<HTMLButtonElement>(null)
  const photoExit = useRef<HTMLButtonElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  /** Full screen: the 3D view fills the window (and the screen, where the browser allows it). */
  const [full, setFull] = useState(false)
  /** The browser's own fullscreen is on because we asked for it (iPhone Safari has none: the view then only fills the window). */
  const nativeFull = useRef(false)

  // Everything derived comes from the pure core. The heavy parts follow a
  // deferred copy so dragging stays smooth.
  const geo = useMemo(() => (plan ? deriveGeometry(plan.options.attic) : null), [plan])
  const lag = useDeferredValue(plan)
  const lagGeo = useMemo(() => (lag ? deriveGeometry(lag.options.attic) : null), [lag])
  const derived = useMemo(() => {
    if (!lag || !lagGeo) return null
    return { warnings: planWarnings(lagGeo, lag), holesOk: skyHolesOk(lagGeo, lag.items), zones: computeZones(lagGeo, lag), rules: checkRules(lagGeo, lag) }
  }, [lag, lagGeo])
  const steps = useMemo(() => (plan && geo ? measureSteps(geo, plan) : []), [plan, geo])
  const step = tab === 'measure' && activeStep && activeStep !== MEASURE_END ? steps.find((s) => s.code === activeStep) ?? null : null
  const photoOn = !!photo
  const measuring = tab === 'measure' && !!activeStep

  // "Show where": a warning's spot, highlighted in 3D (never together with a Measure step)
  const where = useWarningFocus({
    geo: lagGeo,
    plan: lag,
    warnings: derived?.warnings ?? NO_WARNINGS,
    rules: derived?.rules ?? NO_RULES,
    sceneRef,
    stageRef,
    select: setSelectedId,
    showBelow: () => update((p) => (p.options.below.show ? p : { ...p, options: { ...p.options, below: { ...p.options.below, show: true } } })),
    beforeShow: () => { setActiveStep(null); setWalking(false) },
    escBusy: walking || photoOn || measuring,
  })
  const hideWhere = where.hide

  // Suggested fixes (plan 152) for what "Show where" shows: searched on demand, previewed as a ghost, applied as one undo step
  const located = where.located
  const fixState = useFixes(lagGeo, lag, fixTarget(located, derived?.rules ?? NO_RULES))
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [pillFixes, setPillFixes] = useState(false)
  const shownKey = located ? `${located.itemId}|${located.code ?? ''}|${located.ruleKey ?? ''}` : ''
  const [lastShown, setLastShown] = useState(shownKey)
  if (lastShown !== shownKey) {
    // another issue (or none): no ghost from the last one, and the pill's list starts closed
    setLastShown(shownKey)
    setPreviewKey(null)
    setPillFixes(false)
  }
  const previewFix = previewKey && fixState.status === 'done' ? fixState.fixes.find((f) => f.key === previewKey) ?? null : null
  const ghost = useMemo(() => (previewFix && lagGeo ? fixPreview(lagGeo, previewFix) : null), [previewFix, lagGeo])
  // while previewing: the warning's measuring lines as they would be after the fix (or as now, when it has none)
  const afterFocus = useMemo(
    () => (previewFix && lagGeo && previewFix.target.code ? warningFocus(lagGeo, previewFix.plan, previewFix.target.itemId, { code: previewFix.target.code }) : null),
    [previewFix, lagGeo],
  )
  const undoBtn = useRef<HTMLButtonElement>(null)
  const hideBtn = useRef<HTMLButtonElement>(null)
  const focusUndo = useRef(false)
  const fixedNow = where.fixed
  useEffect(() => {
    // after Apply the fix's buttons are gone: keyboard focus goes to the pill's Undo
    if (fixedNow && focusUndo.current) {
      focusUndo.current = false
      undoBtn.current?.focus()
    }
  }, [fixedNow])
  function applyFix(fix: Fix) {
    editor.editStep((p) => applyFixAll(p, fix))
    setPreviewKey(null)
    setPillFixes(false)
    focusUndo.current = true
    where.noteApplied()
    showToast(FIX_APPLIED)
  }
  function undoFix(fromPill: boolean) {
    editor.undo()
    showToast('Fix undone.')
    if (fromPill) requestAnimationFrame(() => hideBtn.current?.focus())
  }
  const fixList = (idPrefix: string) =>
    lag && (
      <FixList
        state={fixState}
        plan={lag}
        previewKey={previewKey}
        onPreview={(f) => {
          setPreviewKey(f ? f.key : null)
          // on a phone the pill's list covers the 3D view: close it so the ghost shows
          if (f && idPrefix === 'vp-pill') setPillFixes(false)
        }}
        onApply={applyFix}
        idPrefix={idPrefix}
      />
    )
  const fixCount = fixState.status === 'done' && fixState.present ? fixState.fixes.length : null
  /** Selecting another item (in the list or the 3D view) hides the spot shown for the old one. */
  const selectItem = (id: string | null) => {
    setSelectedId(id)
    if (where.focus && where.itemId !== id) hideWhere()
  }

  // Opening a step: fly the camera to where the tape goes, and make sure the
  // floor below is visible for a floor-below step.
  useEffect(() => {
    if (!step) return
    sceneRef.current?.flyTo(step.cam)
    if (!step.attic) update((p) => (p.options.below.show ? p : { ...p, options: { ...p.options, below: { ...p.options.below, show: true } } }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fly once per step, not on every plan edit
  }, [step?.code])

  // Esc closes the measuring walkthrough (v41 `endWalk`); walk mode handles its own Esc
  useEffect(() => {
    if (tab !== 'measure' || !activeStep || walking || photo) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setActiveStep(null) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [tab, activeStep, walking, photo])

  // Photo mode: Esc leaves it; focus moves to Exit on the way in and back to the button on the way out
  const wasPhoto = useRef(false)
  useEffect(() => {
    const was = wasPhoto.current
    wasPhoto.current = photoOn
    if (!photoOn) {
      if (was) photoBtn.current?.focus()
      return
    }
    photoExit.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') exitPhoto() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [photoOn])

  function enterFull() {
    setFull(true)
    const el = document.documentElement
    if (typeof el.requestFullscreen !== 'function' || document.fullscreenElement) return
    el.requestFullscreen().then(
      () => { nativeFull.current = true },
      () => { /* refused (no user gesture, iframe, …): filling the window is enough */ },
    )
  }
  function exitFull() {
    setFull(false)
    if (!nativeFull.current) return
    nativeFull.current = false
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  }
  // Leaving the browser's fullscreen (Esc, a system gesture) leaves ours too; leaving the page leaves both
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement || !nativeFull.current) return
      nativeFull.current = false
      setFull(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      if (nativeFull.current && document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [])
  // Without the browser's fullscreen, Esc leaves ours — unless Esc already means something else right now
  const escElsewhere = walking || photoOn || measuring || !!where.focus || sheetOpen
  useEffect(() => {
    if (!full || escElsewhere) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.fullscreenElement) return
      setFull(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [full, escElsewhere])

  const changeTab = (t: Tab) => { if (t !== tab) hideWhere(); setTab(t); if (t !== 'measure') setActiveStep(null) }
  // opening a measuring step leaves walk mode, and starting a walk closes the step (v41 openStep / fpStart)
  const openStep = (code: string | null) => { if (code) { setWalking(false); hideWhere() } setActiveStep(code) }
  const openMeasure = (code: string | null) => { setTab('measure'); openStep(code) }
  const startWalk = () => { setActiveStep(null); hideWhere(); setSelectedId(null); setCam(null); setWalking(true) }
  const goCamera = (id: CameraPresetId) => { setWalking(false); setCam(id) }
  function startPhoto() {
    const scene = sceneRef.current
    if (!scene) return
    hideWhere()
    setPhoto({ phase: 'preparing', samples: 0, max: 0 })
    scene.startPhoto({
      onPhase: (ph) => {
        if (ph === 'off' || ph === 'failed') {
          setPhoto(null)
          if (ph === 'failed') showToast('Photo mode couldn’t start in this browser.')
        } else setPhoto((p) => (p && p.phase !== ph ? { ...p, phase: ph } : p))
      },
      onSamples: (n, max) => setPhoto((p) => (p && (p.samples !== n || p.max !== max) ? { ...p, samples: n, max } : p)),
    })
  }
  function exitPhoto() {
    sceneRef.current?.stopPhoto()
    setPhoto(null)
  }
  function savePhoto() {
    const scene = sceneRef.current
    if (!scene) return
    // the image is read synchronously inside this click, before the next frame
    scene.savePhoto().catch(() => showToast('Couldn’t save the image.'))
  }

  function addNew(type: Parameters<typeof addItem>[1]) {
    const id = newItemId()
    update((p) => addItem(p, type, id).plan)
    setSelectedId(id)
  }
  function duplicate(srcId: string) {
    const id = newItemId()
    update((p) => duplicateItem(p, srcId, id)?.plan ?? p)
    setSelectedId(id)
  }
  function remove(id: string) {
    update((p) => removeItem(p, id))
    setSelectedId(null)
    showToast('Deleted. Use Undo to bring it back.')
  }
  async function switchVariant(id: string) {
    if (await editor.switchTo(id)) {
      setSelectedId(null)
      setActiveStep(null)
      hideWhere()
    }
  }
  async function duplicateVariant() {
    if (await editor.duplicate()) {
      setSelectedId(null)
      setActiveStep(null)
      hideWhere()
      showToast('Copy made. You are now editing the copy.')
    }
  }
  async function deleteVariant() {
    const row = editor.openRow
    if (!row || !editor.canDelete) return
    if (!(await confirm({
      title: `Delete “${row.name}”?`,
      message: 'This can’t be undone.',
      confirmLabel: 'Delete plan',
      cancelLabel: 'Cancel',
    }))) return
    if (await editor.deleteVariant(row.id)) {
      setSelectedId(null)
      setActiveStep(null)
      hideWhere()
      showToast(`“${row.name}” deleted.`)
    }
  }
  async function importPlan(next: PlanV2) {
    if (plan && !(await confirm({
      title: 'Replace the plan?',
      message: 'The current plan is replaced by the loaded one. You can undo straight afterwards.',
      confirmLabel: 'Replace the plan',
    }))) return
    if (plan) editor.replacePlan(next)
    else editor.begin(next)
    setSelectedId(null)
    showToast('Plan loaded.')
  }
  async function resetToExample() {
    if (!plan) return
    if (!(await confirm({
      title: 'Start over with the example?',
      message: 'The plan is replaced by the example plan. Measured attic dimensions (A) and the house orientation and place are kept. You can undo straight afterwards.',
      confirmLabel: 'Replace the plan',
    }))) return
    const ex = examplePlan(plan.options.attic)
    const keep = Object.fromEntries(Object.entries(plan.options.measured).filter(([k]) => k[0] === 'A'))
    // the site describes the house, like the A-measurements: it survives a reset
    editor.replacePlan({ ...ex, options: { ...ex.options, measured: keep, site: plan.options.site } })
    setSelectedId(null)
    showToast('Example plan loaded.')
  }

  const photoSt = photo ? photoStatus(photo.phase, photo.samples, photo.max) : null

  let body
  // the full-height layout (plan view + its own scrolling panel) only while a plan is shown
  let ready = false
  if (phase.kind === 'loading') {
    body = <p className="vp-state" role="status">Loading the plan…</p>
  } else if (phase.kind === 'error') {
    body = (
      <section className="vp-card vp-state-card">
        <h2>The plan could not be fetched</h2>
        <p className="vp-note">The household’s plan could not be loaded right now. Nothing has changed. Check your connection and try again.</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => void editor.reload()}>Try again</button>
        </div>
      </section>
    )
  } else if (phase.kind === 'invalid') {
    body = (
      <section className="vp-card vp-state-card">
        <h2>The plan could not be read</h2>
        <p className="vp-note">The saved plan is in a format that cannot be read. Nothing is overwritten and nothing is saved from here. Download it as it is so it can be fixed.</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => downloadJson('husplanen-raw.json', phase.raw)}>
            Download raw data (JSON)
          </button>
        </div>
      </section>
    )
  } else if (phase.kind === 'empty') {
    body = (
      <section className="vp-card vp-state-card">
        <h2>No plan yet</h2>
        <p className="vp-note">Plan the house in 3D: place stairs, windows, storage and furniture and see straight away whether it fits. Start by loading a plan you already have, or with an example.</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => setShowImport((v) => !v)} aria-expanded={showImport}>
            Import plan
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => editor.begin(examplePlan())}>
            Start with the example
          </button>
        </div>
        {showImport && <ImportBox id="vp-import-empty" onImport={(p) => void importPlan(p)} />}
      </section>
    )
  } else if (!plan || !geo || !derived) {
    // ready, but the deferred copy the derived numbers follow has not caught up yet (first render)
    body = <p className="vp-state" role="status">Loading the plan…</p>
  } else {
    ready = true
    const z = derived.zones
    const area = (n: number) => fmt(n * z.cellArea, 1)
    body = (
      <main className="vp-main">
        <section ref={stageRef} className={'vp-stage' + (view.sunMode === 'real' && !walking && !photoOn ? ' has-sun' : '')} aria-label="3D view">
          <SceneHost
            sceneRef={sceneRef}
            plan={plan}
            view={view}
            selectedId={selectedId}
            onSelect={(id) => { if (walking) return; selectItem(id); if (id) changeTab('plan') }}
            onMoveItem={(id, patch: MovePatch) => { if (!view.locked) update((p) => patchItem(p, id, patch)) }}
            onDragEnd={editor.commit}
            camera={cam}
            onCameraDone={() => setCam(null)}
            highlights={step ?? (previewFix ? afterFocus ?? where.focus : where.focus)}
            shellToday={!!step?.attic}
            walking={walking}
            ghost={step ? null : ghost}
          />
          {walking && (
            <Suspense fallback={null}>
              <WalkMode sceneRef={sceneRef} geo={geo} plan={plan} onExit={() => setWalking(false)} />
            </Suspense>
          )}
          <div className="vp-hist" role="group" aria-label="History" hidden={walking || photoOn}>
            <button type="button" className="btn btn-ghost" onClick={editor.undo} disabled={!editor.canUndo} title="Undo (Cmd/Ctrl+Z)">
              ↶ Undo
            </button>
            <button type="button" className="btn btn-ghost" onClick={editor.redo} disabled={!editor.canRedo} title="Redo (Shift+Cmd/Ctrl+Z)">
              ↷ Redo
            </button>
            <button type="button" className="btn btn-ghost" aria-pressed={view.dims} onClick={() => setView({ ...view, dims: !view.dims })} title="Show measurements on the model">
              Measurements
            </button>
          </div>
          <div className="vp-viewtools" role="group" aria-label="View" hidden={photoOn}>
            <button
              type="button"
              className="btn btn-ghost vp-icon-btn"
              aria-pressed={full}
              aria-label="Full screen"
              title={full ? 'Leave full screen (Esc)' : 'Full screen'}
              onClick={full ? exitFull : enterFull}
            >
              {full ? <Minimize size={16} strokeWidth={1.9} aria-hidden /> : <Maximize size={16} strokeWidth={1.9} aria-hidden />}
            </button>
            <button
              type="button"
              className="btn btn-ghost vp-icon-btn"
              aria-pressed={view.locked}
              aria-label="Lock items in place"
              title={view.locked ? 'Items are locked: they can’t be dragged. Click to unlock.' : 'Lock items so they can’t be dragged by accident'}
              onClick={() => setView({ ...view, locked: !view.locked })}
              hidden={walking}
            >
              {view.locked ? <Lock size={16} strokeWidth={1.9} aria-hidden /> : <LockOpen size={16} strokeWidth={1.9} aria-hidden />}
            </button>
          </div>
          <div className="vp-cams" role="group" aria-label="Camera" hidden={walking || photoOn}>
            <button type="button" className="btn btn-ghost vp-walk-btn" aria-pressed={walking} onClick={startWalk} title="Walk through the plan at eye level">
              Walk around
            </button>
            {!measuring && (
              <button ref={photoBtn} type="button" className="btn btn-ghost" onClick={startPhoto} title="Render this view like a photograph">
                Photo mode
              </button>
            )}
            {CAMERAS.map((c) => (
              <button key={c.id} type="button" className="btn btn-ghost" onClick={() => goCamera(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
          {(where.focus || where.fixed) && !walking && !photoOn && (
            <div className={'vp-where' + (where.fixed ? ' is-fixed' : '')}>
              <span className="vp-where-text" role="status">
                {where.fixed ? <Check size={15} strokeWidth={2} aria-hidden /> : <LocateFixed size={15} strokeWidth={1.75} aria-hidden />}
                {where.fixed ? `Fixed: ${where.fixed}` : where.caption}
              </span>
              {where.fixed ? (
                <button ref={undoBtn} type="button" className="btn btn-ghost" onClick={() => undoFix(true)} aria-label="Undo the fix">
                  Undo
                </button>
              ) : (
                fixCount !== null && (
                  <button
                    type="button"
                    className="btn btn-ghost vp-where-fixes-btn"
                    aria-expanded={pillFixes}
                    aria-controls="vp-where-fixes"
                    onClick={() => setPillFixes((v) => !v)}
                  >
                    {fixCount ? `Fixes (${fixCount})` : 'Fixes'}
                  </button>
                )
              )}
              <button ref={hideBtn} type="button" className="btn btn-ghost" onClick={() => hideWhere(true)} title="Hide the highlight (Esc)">
                Hide
              </button>
            </div>
          )}
          {where.focus && pillFixes && !walking && !photoOn && (
            <div id="vp-where-fixes" className="vp-where-fixes">
              {fixList('vp-pill')}
            </div>
          )}
          {view.sunMode === 'real' && !walking && !photoOn && <SunControl view={view} site={plan.options.site} onView={setView} />}
          {photo && photoSt && (
            <div className="vp-photo" role="group" aria-label="Photo mode">
              <p className="vp-photo-status">
                <span role="status" aria-live="polite">{photo.phase === 'done' ? `${photoSt.label} · ${photoSt.count}` : photoSt.label}</span>
                {photo.phase === 'rendering' && <span className="vp-photo-count" aria-hidden="true">{photoSt.count}</span>}
              </p>
              <div className="vp-photo-acts">
                <button type="button" className="btn btn-primary" onClick={savePhoto} disabled={photo.phase === 'preparing'}>
                  Save image
                </button>
                <button ref={photoExit} type="button" className="btn btn-ghost" onClick={exitPhoto} title="Back to the 3D view (Esc)">
                  Exit
                </button>
              </div>
            </div>
          )}
          {view.zones && !walking && !photoOn && (
            <div className="vp-legend" aria-label="Legend">
              <span><i className="vp-sw vp-sw-stand" aria-hidden="true" />Standing height, ≥ 1,90 m</span>
              <span><i className="vp-sw vp-sw-boa" aria-hidden="true" />Also counts as living area (+60 cm)</span>
            </div>
          )}
        </section>

        <aside className="vp-panel" aria-label="Plan and settings">
          <VariantsBar
            variants={editor.variants.rows}
            openId={editor.openId}
            busy={editor.busy}
            canDelete={editor.canDelete}
            invalid={editor.variants.invalid}
            onSwitch={(id) => void switchVariant(id)}
            onDuplicate={() => void duplicateVariant()}
            onRename={editor.rename}
            onDelete={() => void deleteVariant()}
          />
          <div className="vp-stats">
            <div><b>{area(z.floor)}</b><small>m² floor inside the knee walls</small></div>
            <div><b>{area(z.stand)}</b><small>m² with standing height</small></div>
            <div><b>{area(z.boa)}</b><small>m² living area, approx.</small></div>
          </div>
          <p className="vp-sub">
            {fmt(geo.L)} × {fmt(geo.W)} m · ridge {fmt(geo.H)} m · roof pitch ≈ {Math.round((geo.THETA * 180) / Math.PI)}°
          </p>
          {(editor.saveState === 'failed' || editor.saveState === 'conflict') && (
            <div className="vp-savebar" role="status">
              <span>{editor.saveState === 'failed' ? 'The latest change is not saved.' : 'The plan was changed on another device.'}</span>
              {editor.saveState === 'failed' && (
                <button type="button" className="btn btn-ghost" onClick={editor.retrySave}>Try again</button>
              )}
            </div>
          )}
          <div className="vp-tabs">
            <Segmented value={tab} options={TABS} onChange={changeTab} ariaLabel="Section" />
          </div>

          {tab === 'plan' && (
            <LayoutPanel
              geo={geo}
              plan={plan}
              zones={z}
              warnings={derived.warnings}
              rules={derived.rules}
              holesOk={derived.holesOk}
              selectedId={selectedId}
              onSelect={selectItem}
              onAdd={addNew}
              onPatch={(id, patch) => update((p) => patchItem(p, id, patch))}
              onDuplicate={duplicate}
              onDelete={remove}
              onLocate={where.locateWarning}
              onLocateRule={where.locateRule}
              located={where.located}
              fixList={fixList('vp-ed')}
            />
          )}
          {tab === 'material' && <MaterialsPanel geo={geo} plan={plan} onChange={editor.edit} />}
          {tab === 'room' && <RoomPanel geo={geo} plan={plan} view={view} onView={setView} onChange={editor.edit} onMeasure={openMeasure} />}
          {tab === 'measure' && (
            <MeasurePanel geo={geo} plan={plan} steps={steps} activeCode={activeStep} onOpen={openStep} onChange={editor.edit} onToast={showToast} />
          )}
          {tab === 'save' && (
            <SavePanel plan={plan} saveState={editor.saveState} onImport={(p) => void importPlan(p)} onReset={() => void resetToExample()} onRetry={editor.retrySave} onPrint={() => setSheetOpen(true)}
              compare={<ComparePanel variants={editor.variants.rows} openId={editor.openId} />}
            />
          )}
          {sheetOpen && <DrawingView geo={geo} plan={plan} title={editor.openRow?.name} onClose={() => setSheetOpen(false)} />}
        </aside>
      </main>
    )
  }

  return (
    <div className={'vp-root' + (ready ? ' vp-ready' : '') + (ready && full ? ' vp-full' : '') + (active ? ' vt-page' : '')}>
      <PageHeader backTo="/husplanen" title="Husplanen" tagline="Plan the house in 3D" saveVisible={saved} actions={<ThemeToggle />} />
      {body}
      <div className={'vp-toast' + (toast.show ? ' show' : '') + (toast.msg === FIX_APPLIED ? ' has-action' : '')} role="status" aria-live="polite">
        {toast.msg === FIX_APPLIED ? (
          <>
            <span>Fix applied — </span>
            {toast.show && (
              <button type="button" className="vp-toast-act" onClick={() => undoFix(false)}>
                Undo
              </button>
            )}
          </>
        ) : (
          toast.msg
        )}
      </div>
    </div>
  )
}
