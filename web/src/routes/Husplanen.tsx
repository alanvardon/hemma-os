// Husplanen (plan 140): the attic planner. Each of the household's plan
// variants (plan 149) is one document (PlanV2) loaded and saved through
// husplanen-store, one open at a time; this route is
// the shell around it (copy in ./husplanen/messages.ts, sv + en) — the lazy 3D scene, the panels, undo/redo, debounced
// saves and the read/empty/error states. Geometry and advice come from the
// pure core in lib/husplanen; nothing here computes them.

import { Check, LocateFixed, Lock, LockOpen, Maximize, Minimize } from 'lucide-react'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useToolPageActive } from '../lib/toolTransition'
import PageHeader from '../components/PageHeader'
import { useMessages } from '../components/LanguageProvider'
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
import { useBedroomPack } from './husplanen/useBedroomPack'
import { useRealisticRoom } from './husplanen/realistic/useRealisticRoom'
import { usePlanEditor } from './husplanen/usePlanEditor'
import { useWarningFocus } from './husplanen/useWarningFocus'
import { fixTarget, useFixes } from './husplanen/useFixes'
import FixList from './husplanen/FixList'
import { loadViewPrefs, saveViewPrefs } from './husplanen/viewPrefs'
import { m } from './husplanen/messages'

// walk mode is its own small chunk, loaded the first time someone walks
const WalkMode = lazy(() => import('./husplanen/WalkMode'))
// so is the realistic room, which only exists for someone who imported one
const RealisticView = lazy(() => import('./husplanen/realistic/RealisticView'))

const NO_WARNINGS: Record<string, Warning[]> = {}
const NO_RULES: readonly RuleResult[] = []

type Tab = 'plan' | 'material' | 'room' | 'measure' | 'save'
const TAB_IDS: Tab[] = ['plan', 'material', 'room', 'measure', 'save']
const CAMERA_IDS: CameraPresetId[] = ['overview', 'plan', 'east', 'eye', 'below', 'section']

export default function Husplanen() {
  const t = useMessages(m)
  const TABS = TAB_IDS.map((v) => ({ v, label: t.tabs[v] }))
  const CAMERAS = CAMERA_IDS.map((id) => ({ id, label: t.cameras[id as keyof typeof t.cameras] }))
  const active = useToolPageActive('/husplanen')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useEffect(() => { document.title = t.page.documentTitle }, [t.page.documentTitle])

  const { toast, showToast } = useToast(4200)
  const { saveVisible: saved, flashSaved } = useSaveFlash()
  const confirm = useConfirm()
  const bedroom = useBedroomPack()
  const room = useRealisticRoom()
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
  const [realistic, setRealistic] = useState(false)
  const realBtn = useRef<HTMLButtonElement>(null)
  /** The realistic room opens full screen; closing it goes back to how the view was. */
  const fullBefore = useRef(false)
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
    beforeShow: () => { setActiveStep(null); setWalking(false); setRealistic(false) },
    escBusy: walking || realistic || photoOn || measuring,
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
    showToast(t.toast.fixApplied)
  }
  function undoFix(fromPill: boolean) {
    editor.undo()
    showToast(t.toast.fixUndone)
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
  const escElsewhere = walking || realistic || photoOn || measuring || !!where.focus || sheetOpen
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
  const openStep = (code: string | null) => { if (code) { setWalking(false); setRealistic(false); hideWhere() } setActiveStep(code) }
  const openMeasure = (code: string | null) => { setTab('measure'); openStep(code) }
  const startWalk = () => { setActiveStep(null); hideWhere(); setSelectedId(null); setCam(null); setWalking(true) }
  const startRealistic = () => { setActiveStep(null); hideWhere(); setSelectedId(null); setCam(null); setWalking(false); setRealistic(true); fullBefore.current = full; if (!full) enterFull() }
  const exitRealistic = () => { setRealistic(false); if (!fullBefore.current) exitFull(); requestAnimationFrame(() => realBtn.current?.focus()) }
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
          if (ph === 'failed') showToast(t.photoMode.failed)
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
    scene.savePhoto().catch(() => showToast(t.photoMode.saveFailed))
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
    showToast(t.toast.deleted)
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
      showToast(t.toast.copyMade)
    }
  }
  async function deleteVariant() {
    const row = editor.openRow
    if (!row || !editor.canDelete) return
    if (!(await confirm({
      title: t.confirm.deleteTitle(row.name),
      message: t.confirm.deleteMessage,
      confirmLabel: t.confirm.deleteLabel,
      cancelLabel: t.confirm.cancel,
    }))) return
    if (await editor.deleteVariant(row.id)) {
      setSelectedId(null)
      setActiveStep(null)
      hideWhere()
      showToast(t.toast.variantDeleted(row.name))
    }
  }
  async function importPlan(next: PlanV2) {
    if (plan && !(await confirm({
      title: t.confirm.replaceTitle,
      message: t.confirm.replaceMessage,
      confirmLabel: t.confirm.replaceLabel,
    }))) return
    if (plan) editor.replacePlan(next)
    else editor.begin(next)
    setSelectedId(null)
    showToast(t.toast.planLoaded)
  }
  async function resetToExample() {
    if (!plan) return
    if (!(await confirm({
      title: t.confirm.exampleTitle,
      message: t.confirm.exampleMessage,
      confirmLabel: t.confirm.replaceLabel,
    }))) return
    const ex = examplePlan(plan.options.attic)
    const keep = Object.fromEntries(Object.entries(plan.options.measured).filter(([k]) => k[0] === 'A'))
    // the site describes the house, like the A-measurements: it survives a reset
    editor.replacePlan({ ...ex, options: { ...ex.options, measured: keep, site: plan.options.site } })
    setSelectedId(null)
    showToast(t.toast.exampleLoaded)
  }

  const photoSt = photo ? photoStatus(photo.phase, photo.samples, photo.max, t.photoMode) : null

  let body
  // the full-height layout (plan view + its own scrolling panel) only while a plan is shown
  let ready = false
  if (phase.kind === 'loading') {
    body = <p className="vp-state" role="status">{t.states.loading}</p>
  } else if (phase.kind === 'error') {
    body = (
      <section className="vp-card vp-state-card">
        <h2>{t.states.errorTitle}</h2>
        <p className="vp-note">{t.states.errorBody}</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => void editor.reload()}>{t.states.retry}</button>
        </div>
      </section>
    )
  } else if (phase.kind === 'invalid') {
    body = (
      <section className="vp-card vp-state-card">
        <h2>{t.states.invalidTitle}</h2>
        <p className="vp-note">{t.states.invalidBody}</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => downloadJson('husplanen-raw.json', phase.raw)}>
            {t.states.downloadRaw}
          </button>
        </div>
      </section>
    )
  } else if (phase.kind === 'empty') {
    body = (
      <section className="vp-card vp-state-card">
        <h2>{t.states.emptyTitle}</h2>
        <p className="vp-note">{t.states.emptyBody}</p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => setShowImport((v) => !v)} aria-expanded={showImport}>
            {t.states.importPlan}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => editor.begin(examplePlan())}>
            {t.states.startExample}
          </button>
        </div>
        {showImport && <ImportBox id="vp-import-empty" onImport={(p) => void importPlan(p)} />}
      </section>
    )
  } else if (!plan || !geo || !derived) {
    // ready, but the deferred copy the derived numbers follow has not caught up yet (first render)
    body = <p className="vp-state" role="status">{t.states.loading}</p>
  } else {
    ready = true
    const z = derived.zones
    const area = (n: number) => fmt(n * z.cellArea, 1)
    body = (
      <main className="vp-main">
        <section ref={stageRef} className={'vp-stage' + (view.sunMode === 'real' && !walking && !realistic && !photoOn ? ' has-sun' : '')} aria-label={t.stage.view3d}>
          {!realistic && <SceneHost
            bedroomPack={bedroom.pack}
            onBedroomPackError={bedroom.onRenderError}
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
          />}
          {realistic && (
            <Suspense fallback={null}>
              <RealisticView load={room.load} plan={plan} onExit={exitRealistic} />
            </Suspense>
          )}
          {walking && (
            <Suspense fallback={null}>
              <WalkMode sceneRef={sceneRef} geo={geo} plan={plan} onExit={() => setWalking(false)} />
            </Suspense>
          )}
          <div className="vp-hist" role="group" aria-label={t.stage.history} hidden={walking || realistic || photoOn}>
            <button type="button" className="btn btn-ghost" onClick={editor.undo} disabled={!editor.canUndo} title={t.stage.undoTitle}>
              {t.stage.undo}
            </button>
            <button type="button" className="btn btn-ghost" onClick={editor.redo} disabled={!editor.canRedo} title={t.stage.redoTitle}>
              {t.stage.redo}
            </button>
            <button type="button" className="btn btn-ghost" aria-pressed={view.dims} onClick={() => setView({ ...view, dims: !view.dims })} title={t.stage.measurementsTitle}>
              {t.stage.measurements}
            </button>
          </div>
          <div className="vp-viewtools" role="group" aria-label={t.viewTools.aria} hidden={photoOn}>
            <button
              type="button"
              className="btn btn-ghost vp-icon-btn"
              aria-pressed={full}
              aria-label={t.viewTools.fullScreen}
              title={full ? t.viewTools.leaveFullScreen : t.viewTools.fullScreen}
              onClick={full ? exitFull : enterFull}
            >
              {full ? <Minimize size={16} strokeWidth={1.9} aria-hidden /> : <Maximize size={16} strokeWidth={1.9} aria-hidden />}
            </button>
            <button
              type="button"
              className="btn btn-ghost vp-icon-btn"
              aria-pressed={view.locked}
              aria-label={t.viewTools.lock}
              title={view.locked ? t.viewTools.lockedTitle : t.viewTools.unlockedTitle}
              onClick={() => setView({ ...view, locked: !view.locked })}
              hidden={walking || realistic}
            >
              {view.locked ? <Lock size={16} strokeWidth={1.9} aria-hidden /> : <LockOpen size={16} strokeWidth={1.9} aria-hidden />}
            </button>
          </div>
          <div className="vp-cams" role="group" aria-label={t.cameras.aria} hidden={walking || realistic || photoOn}>
            {room.stored && (
              <button ref={realBtn} type="button" className="btn btn-ghost" onClick={startRealistic} title={t.realistic.openTitle}>
                {t.realistic.open}
              </button>
            )}
            <button type="button" className="btn btn-ghost vp-walk-btn" aria-pressed={walking} onClick={startWalk} title={t.stage.walkTitle}>
              {t.stage.walk}
            </button>
            {!measuring && (
              <button ref={photoBtn} type="button" className="btn btn-ghost" onClick={startPhoto} title={t.stage.photoTitle}>
                {t.stage.photo}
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
                {where.fixed ? t.where.fixed(where.fixed) : where.caption}
              </span>
              {where.fixed ? (
                <button ref={undoBtn} type="button" className="btn btn-ghost" onClick={() => undoFix(true)} aria-label={t.where.undoFixAria}>
                  {t.where.undo}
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
                    {fixCount ? t.where.fixesCount(fixCount) : t.where.fixes}
                  </button>
                )
              )}
              <button ref={hideBtn} type="button" className="btn btn-ghost" onClick={() => hideWhere(true)} title={t.where.hideTitle}>
                {t.where.hide}
              </button>
            </div>
          )}
          {where.focus && pillFixes && !walking && !photoOn && (
            <div id="vp-where-fixes" className="vp-where-fixes">
              {fixList('vp-pill')}
            </div>
          )}
          {view.sunMode === 'real' && !walking && !realistic && !photoOn && <SunControl view={view} site={plan.options.site} onView={setView} />}
          {photo && photoSt && (
            <div className="vp-photo" role="group" aria-label={t.photoMode.group}>
              <p className="vp-photo-status">
                <span role="status" aria-live="polite">{photo.phase === 'done' ? `${photoSt.label} · ${photoSt.count}` : photoSt.label}</span>
                {photo.phase === 'rendering' && <span className="vp-photo-count" aria-hidden="true">{photoSt.count}</span>}
              </p>
              <div className="vp-photo-acts">
                <button type="button" className="btn btn-primary" onClick={savePhoto} disabled={photo.phase === 'preparing'}>
                  {t.photoMode.save}
                </button>
                <button ref={photoExit} type="button" className="btn btn-ghost" onClick={exitPhoto} title={t.photoMode.exitTitle}>
                  {t.photoMode.exit}
                </button>
              </div>
            </div>
          )}
          {view.zones && !walking && !realistic && !photoOn && (
            <div className="vp-legend" aria-label={t.stage.legend}>
              <span><i className="vp-sw vp-sw-stand" aria-hidden="true" />{t.stage.legendStand}</span>
              <span><i className="vp-sw vp-sw-boa" aria-hidden="true" />{t.stage.legendBoa}</span>
            </div>
          )}
        </section>

        <aside className="vp-panel" aria-label={t.stats.aside}>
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
            <div><b>{area(z.floor)}</b><small>{t.stats.floor}</small></div>
            <div><b>{area(z.stand)}</b><small>{t.stats.stand}</small></div>
            <div><b>{area(z.boa)}</b><small>{t.stats.boa}</small></div>
          </div>
          <p className="vp-sub">
            {t.stats.sub(fmt(geo.L), fmt(geo.W), fmt(geo.H), Math.round((geo.THETA * 180) / Math.PI))}
          </p>
          {(editor.saveState === 'failed' || editor.saveState === 'conflict') && (
            <div className="vp-savebar" role="status">
              <span>{editor.saveState === 'failed' ? t.stats.saveFailed : t.stats.saveConflict}</span>
              {editor.saveState === 'failed' && (
                <button type="button" className="btn btn-ghost" onClick={editor.retrySave}>{t.stats.retry}</button>
              )}
            </div>
          )}
          <div className="vp-tabs">
            <Segmented value={tab} options={TABS} onChange={changeTab} ariaLabel={t.tabs.aria} />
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
          {tab === 'material' && <MaterialsPanel bedroom={bedroom} room={room} geo={geo} plan={plan} onChange={editor.edit} />}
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

  // the fix-applied toast carries an Undo button (plan 152); matched in either language so a switch mid-toast keeps it
  const isFixToast = toast.msg === m.sv.toast.fixApplied || toast.msg === m.en.toast.fixApplied
  return (
    <div className={'vp-root' + (ready ? ' vp-ready' : '') + (ready && full ? ' vp-full' : '') + (active ? ' vt-page' : '')}>
      <PageHeader backTo="/husplanen" title={t.page.title} tagline={t.page.tagline} saveVisible={saved} actions={<ThemeToggle />} />
      {body}
      <div className={'vp-toast' + (toast.show ? ' show' : '') + (isFixToast ? ' has-action' : '')} role="status" aria-live="polite">
        {isFixToast ? (
          <>
            <span>{t.toast.fixAppliedLead}</span>
            {toast.show && (
              <button type="button" className="vp-toast-act" onClick={() => undoFix(false)}>
                {t.toast.undo}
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
