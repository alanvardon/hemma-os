// Husplanen (plan 140): the attic planner. Each of the household's plan
// variants (plan 149) is one document (PlanV2) loaded and saved through
// husplanen-store, one open at a time. The room is the screen (plan 212): the
// lazy 3D scene fills the window and the menus in ./husplanen/menu float over
// it, one open at a time. This route owns the state and hands it out: the
// plan and its undo (usePlanEditor), what is selected, what is open, what is
// shown in 3D. Geometry and advice come from the pure core in lib/husplanen;
// nothing here computes them. Copy in ./husplanen/messages.ts and
// ./husplanen/menuMessages.ts, sv + en.

import { Maximize, Minimize } from 'lucide-react'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { useToolPageActive } from '../lib/toolTransition'
import PageHeader from '../components/PageHeader'
import { useMessages } from '../components/LanguageProvider'
import ThemeToggle from '../components/ThemeToggle'
import { useToast } from '../components/useToast'
import { useConfirm } from '../components/useConfirm'
import { useSaveFlash } from '../components/useSaveFlash'
import { deriveGeometry } from '../lib/husplanen/attic'
import { removeDoor } from '../lib/husplanen/doorEdits'
import { issuesOf } from '../lib/husplanen/issues'
import { skyHolesOk } from '../lib/husplanen/items'
import { measureProgress, measureSteps } from '../lib/husplanen/measure'
import { examplePlan, type PlanV2, type ViewPrefs } from '../lib/husplanen/plan'
import { applyFixAll, fixPreview, type Fix } from '../lib/husplanen/fixes'
import { checkRules, type RuleResult } from '../lib/husplanen/rules'
import { warningFocus } from '../lib/husplanen/warningFocus'
import { planWarnings, type Warning } from '../lib/husplanen/warnings'
import { computeZones } from '../lib/husplanen/zones'
import type { CameraPresetId, MovePatch, SceneHandle } from './husplanen/scene/Scene'
import BedroomModels from './husplanen/BedroomModels'
import ComparePanel from './husplanen/ComparePanel'
import DrawingView from './husplanen/DrawingSheet'
import FixList from './husplanen/FixList'
import PageStates from './husplanen/PageStates'
import PhotoBar from './husplanen/PhotoBar'
import SceneHost from './husplanen/SceneHost'
import SunControl from './husplanen/SunControl'
import WherePill from './husplanen/WherePill'
import { fmt } from './husplanen/fmt'
import { typeLabel } from './husplanen/itemText'
import { stepText } from './husplanen/measureText'
import AddTray from './husplanen/menu/AddTray'
import AdjustDrawer from './husplanen/menu/adjust/AdjustDrawer'
import CopiesDrawer from './husplanen/menu/CopiesDrawer'
import CostDrawer from './husplanen/menu/CostDrawer'
import Dock from './husplanen/menu/Dock'
import FinishesTray from './husplanen/menu/FinishesTray'
import ItemBar from './husplanen/menu/ItemBar'
import ListDrawer from './husplanen/menu/ListDrawer'
import MeasureDrawer from './husplanen/menu/measure/MeasureDrawer'
import { MEASURE_END } from './husplanen/menu/measure/measureView'
import MoreMenu from './husplanen/menu/MoreMenu'
import { afterSelect, closesOnView, isOpen, keepsItem, showsItemBar, type DrawerId, type OpenThing } from './husplanen/menu/open'
import PlanMenu from './husplanen/menu/PlanMenu'
import RulesDrawer from './husplanen/menu/RulesDrawer'
import SiteDrawer from './husplanen/menu/SiteDrawer'
import { Drawer } from './husplanen/menu/Surface'
import TopBar from './husplanen/menu/TopBar'
import { useOpen, type CloseOptions } from './husplanen/menu/useOpen'
import ViewTray from './husplanen/menu/ViewTray'
import { mu } from './husplanen/menuMessages'
import { m } from './husplanen/messages'
import { addItem, duplicateItem, newItemId, patchItem, removeItem } from './husplanen/planOps'
import RoomFilePanel from './husplanen/realistic/RoomFilePanel'
import { useRealisticRoom } from './husplanen/realistic/useRealisticRoom'
import { mt } from './husplanen/textMessages'
import { useBedroomPack } from './husplanen/useBedroomPack'
import { fixTarget, useFixes } from './husplanen/useFixes'
import { useFullScreen } from './husplanen/useFullScreen'
import { useMedia } from './husplanen/useMedia'
import { usePhoto } from './husplanen/usePhoto'
import { usePlanEditor } from './husplanen/usePlanEditor'
import { useWarningFocus } from './husplanen/useWarningFocus'
import { loadViewPrefs, saveViewPrefs } from './husplanen/viewPrefs'

// walk mode is its own small chunk, loaded the first time someone walks
const WalkMode = lazy(() => import('./husplanen/WalkMode'))
// so is the realistic room, which only exists for someone who imported one
const RealisticView = lazy(() => import('./husplanen/realistic/RealisticView'))

const NO_WARNINGS: Record<string, Warning[]> = {}
const NO_RULES: readonly RuleResult[] = []
/** From here up the 3D view makes room for an open drawer; below it the drawer lies over the view. */
const ROOM_FOR_BOTH = '(min-width: 1001px)'
/** Where drawers are sheets over the item bar (husplanen.css). */
const PHONE = '(max-width: 860px)'

const showBelowIn = (p: PlanV2): PlanV2 => (p.options.below.show ? p : { ...p, options: { ...p.options, below: { ...p.options.below, show: true } } })

export default function Husplanen() {
  const t = useMessages(m)
  const tu = useMessages(mu)
  const tt = useMessages(mt)
  const active = useToolPageActive('/husplanen')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useEffect(() => { document.title = t.page.documentTitle }, [t.page.documentTitle])

  const { toast, showToast } = useToast(4200)
  /** The plan just after a door was taken away: while it is still that one, the toast's Undo brings the door back. */
  const [doorGone, setDoorGone] = useState<PlanV2 | null>(null)
  const { saveVisible: saved, flashSaved } = useSaveFlash()
  const confirm = useConfirm()
  const bedroom = useBedroomPack()
  const room = useRealisticRoom()
  const editor = usePlanEditor({ onSaved: flashSaved, onError: showToast })
  const { phase, plan, update } = editor

  const [view, setViewState] = useState<ViewPrefs>(loadViewPrefs)
  const setView = useCallback((v: ViewPrefs) => { setViewState(v); saveViewPrefs(v) }, [])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** A camera the scene is asked to fly to, and the one it stands at until the view is dragged. */
  const [cam, setCam] = useState<CameraPresetId | null>(null)
  const [atCam, setAtCam] = useState<CameraPresetId | null>('overview')
  const [activeStep, setActiveStep] = useState<string | null>(null)
  const [walking, setWalking] = useState(false)
  const [realistic, setRealistic] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const full = useFullScreen()
  /** The realistic room opens full screen; closing it goes back to how the view was. */
  const fullBefore = useRef(false)

  const sceneRef = useRef<SceneHandle>(null)
  const [sceneUp, setSceneUp] = useState(false)
  const attachScene = useCallback((handle: SceneHandle | null) => { sceneRef.current = handle; setSceneUp(!!handle) }, [])
  const stageRef = useRef<HTMLElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const undoRef = useRef<HTMLButtonElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const showRef = useRef<HTMLButtonElement>(null)
  const { photo, start: beginPhoto, exit: exitPhoto, save: savePhoto } = usePhoto(sceneRef, showToast)
  const { open: openState, show, close, noteFlown, wasFlown } = useOpen(sceneRef)
  const photoOn = !!photo
  /** Walk mode, the realistic room and a photo have the whole window to themselves. */
  const away = walking || realistic || photoOn

  // Everything derived comes from the pure core. The heavy parts follow a
  // deferred copy so dragging stays smooth.
  const geo = useMemo(() => (plan ? deriveGeometry(plan.options.attic) : null), [plan])
  const lag = useDeferredValue(plan)
  const lagGeo = useMemo(() => (lag ? deriveGeometry(lag.options.attic) : null), [lag])
  const derived = useMemo(() => {
    if (!lag || !lagGeo) return null
    const warnings = planWarnings(lagGeo, lag)
    const issues = issuesOf(lag.items, warnings)
    const problems = new Map<string, number>()
    for (const { itemId } of issues) problems.set(itemId, (problems.get(itemId) ?? 0) + 1)
    return { warnings, issues, problems, holesOk: skyHolesOk(lagGeo, lag.items), zones: computeZones(lagGeo, lag), rules: checkRules(lagGeo, lag) }
  }, [lag, lagGeo])
  const steps = useMemo(() => (plan && geo ? measureSteps(geo, plan) : []), [plan, geo])

  const selected = plan?.items.find((i) => i.id === selectedId)
  // undo can take away the item that Adjust is about
  const open = isOpen(openState, { kind: 'drawer', id: 'adjust' }) && !selected ? null : openState
  const measuring = isOpen(open, { kind: 'drawer', id: 'measure' }) && !!activeStep
  const step = measuring && activeStep !== MEASURE_END ? steps.find((s) => s.code === activeStep) ?? null : null

  // "Show where": a warning's spot, highlighted in 3D (never together with a Measure step)
  const where = useWarningFocus({
    geo: lagGeo,
    plan: lag,
    warnings: derived?.warnings ?? NO_WARNINGS,
    rules: derived?.rules ?? NO_RULES,
    sceneRef,
    stageRef,
    select: setSelectedId,
    showBelow: () => update(showBelowIn),
    beforeShow: () => { setActiveStep(null); setAtCam(null); noteFlown() },
    escBusy: away || measuring,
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
  const undoFixRef = useRef<HTMLButtonElement>(null)
  const hideRef = useRef<HTMLButtonElement>(null)
  const focusUndo = useRef(false)
  const fixedNow = where.fixed
  useEffect(() => {
    // after Apply the fix's buttons are gone: keyboard focus goes to the pill's Undo
    if (fixedNow && focusUndo.current) {
      focusUndo.current = false
      undoFixRef.current?.focus()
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
    if (fromPill) requestAnimationFrame(() => hideRef.current?.focus())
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

  // ----- opening and closing: one thing at a time, through these two
  const phone = useMedia(PHONE)
  /** Whatever was shown in 3D belonged to what was open. */
  function leave() {
    hideWhere()
    setActiveStep(null)
  }
  function openThing(thing: OpenThing, by?: HTMLElement | null) {
    leave()
    if (!keepsItem(thing)) setSelectedId(null)
    show(thing, by)
  }
  function closeThing(options?: CloseOptions) {
    // the rules picked the item, on the way to a spot: let go of it again
    if (options?.fly !== false && wasFlown() && isOpen(open, { kind: 'drawer', id: 'rules' })) setSelectedId(null)
    leave()
    close(options)
  }
  const toggle = (thing: OpenThing, by: HTMLElement) => (isOpen(open, thing) ? closeThing() : openThing(thing, by))
  const openDrawer = (id: DrawerId, by?: HTMLElement | null) => openThing({ kind: 'drawer', id }, by)

  /** Picking an item, in the 3D view or the list, hides the spot shown for another one. */
  function selectItem(id: string | null) {
    const next = afterSelect(open, id)
    if (open && !next) closeThing({ focus: false, fly: false })
    else if (where.focus && where.itemId !== id) hideWhere()
    setSelectedId(id)
  }
  function pickFromList(id: string) {
    // on a phone the list lies over the item bar: make way for it
    if (phone) closeThing({ fly: false })
    selectItem(id)
  }
  function onViewPointerDown(e: PointerEvent) {
    if (e.button === 0 || e.pointerType !== 'mouse') setAtCam(null)
    if (closesOnView(open)) closeThing({ focus: false })
  }
  function openStep(code: string | null) {
    if (code) { hideWhere(); setAtCam(null) }
    setActiveStep(code)
  }

  // Opening a step: fly the camera to where the tape goes, and make sure the
  // floor below is visible for a floor-below step.
  useEffect(() => {
    if (!step) return
    noteFlown()
    sceneRef.current?.flyTo(step.cam)
    if (!step.attic) update(showBelowIn)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fly once per step, not on every plan edit
  }, [step?.code])

  // Esc closes the top thing: a measuring step, then what is open. A shown spot (useWarningFocus), walk mode,
  // a photo, the realistic room, the drawing sheet and dialogs have their own Esc.
  const escElsewhere = away || sheetOpen || !!where.focus || !!where.fixed
  useEffect(() => {
    if (escElsewhere || !open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      if (activeStep) setActiveStep(null)
      else closeThing()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  // The 3D view makes room for a drawer
  const beside = useMedia(ROOM_FOR_BOTH) && open?.kind === 'drawer' && !away
  useEffect(() => {
    if (sceneUp) sceneRef.current?.setAside(beside)
  }, [beside, sceneUp])

  // ----- the modes that take the whole window; leaving one gives focus back to the button it began with
  const cameFrom = useRef<'show' | 'more' | null>(null)
  useEffect(() => {
    if (away || !cameFrom.current) return
    ;(cameFrom.current === 'show' ? showRef : moreRef).current?.focus()
    cameFrom.current = null
  }, [away])
  function goAway(from: 'show' | 'more') {
    closeThing({ fly: false })
    cameFrom.current = from
  }
  function startWalk() {
    goAway('show')
    setSelectedId(null)
    setCam(null)
    setAtCam(null)
    setWalking(true)
  }
  function startPhoto() {
    goAway('more')
    beginPhoto()
  }
  function startRealistic() {
    goAway('more')
    setSelectedId(null)
    setCam(null)
    setAtCam('overview') // the 3D view is built again afterwards, where it starts
    setRealistic(true)
    fullBefore.current = full.on
    full.enter()
  }
  function exitRealistic() {
    setRealistic(false)
    if (!fullBefore.current) full.exit()
  }

  function addNew(type: Parameters<typeof addItem>[1]) {
    const id = newItemId()
    update((p) => addItem(p, type, id).plan)
    closeThing()
    setSelectedId(id)
  }
  function duplicate(srcId: string) {
    const id = newItemId()
    update((p) => duplicateItem(p, srcId, id)?.plan ?? p)
    selectItem(id)
  }
  function remove(id: string) {
    update((p) => removeItem(p, id))
    selectItem(null)
    showToast(t.toast.deleted)
    // the button that was pressed is gone with the item; the way back is Undo
    requestAnimationFrame(() => undoRef.current?.focus())
  }
  function takeDoorAway(index: number) {
    editor.editStep((p) => {
      const without = removeDoor(p, index)
      setDoorGone(without)
      return without
    })
    openStep(null)
    showToast(t.toast.doorRemoved)
  }
  /** Another plan is open now: nothing of the last one stays selected or shown. */
  function startAfresh() {
    setSelectedId(null)
    closeThing({ fly: false })
  }
  async function switchVariant(id: string) {
    if (id === editor.openId) closeThing()
    else if (await editor.switchTo(id)) startAfresh()
  }
  async function duplicateVariant() {
    if (await editor.duplicate()) {
      startAfresh()
      showToast(t.toast.copyMade)
    }
  }
  async function deleteVariant() {
    const row = editor.openRow
    if (!row || !editor.canDelete) return
    closeThing()
    if (!(await confirm({
      title: t.confirm.deleteTitle(row.name),
      message: t.confirm.deleteMessage,
      confirmLabel: t.confirm.deleteLabel,
      cancelLabel: t.confirm.cancel,
    }))) return
    if (await editor.deleteVariant(row.id)) {
      startAfresh()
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

  // two toasts carry an Undo button (a fix, plan 152, and a door taken away); matched in either language so a switch mid-toast keeps it
  const isToast = (key: 'fixApplied' | 'doorRemoved') => toast.msg === m.sv.toast[key] || toast.msg === m.en.toast[key]
  const undoable = isToast('fixApplied') ? { lead: t.toast.fixAppliedLead, undo: () => undoFix(false) }
    : isToast('doorRemoved') && doorGone === plan ? { lead: t.toast.doorRemovedLead, undo: () => { editor.undo(); showToast(t.toast.doorBack) } } : null
  const toastBox = (
    <div className={'vp-toast' + (toast.show ? ' show' : '') + (undoable ? ' has-action' : '')} role="status" aria-live="polite">
      {undoable ? (
        <>
          <span>{undoable.lead}</span>
          {toast.show && <button type="button" className="vp-toast-act" onClick={undoable.undo}>{t.toast.undo}</button>}
        </>
      ) : (
        toast.msg
      )}
    </div>
  )

  if (phase.kind !== 'ready' || !plan || !geo || !derived) {
    return (
      <div className={'vp-root' + (active ? ' vt-page' : '')}>
        <PageHeader backTo="/husplanen" title={t.page.title} tagline={t.page.tagline} saveVisible={saved} actions={<ThemeToggle />} />
        <PageStates phase={phase} onReload={() => void editor.reload()} onImport={(p) => void importPlan(p)} onBegin={editor.begin} />
        {toastBox}
      </div>
    )
  }

  const z = derived.zones
  const area = (n: number) => fmt(n * z.cellArea, 1)
  const showing = !!where.focus || !!where.fixed
  const sun = view.sunMode === 'real' && !away ? <SunControl view={view} site={plan.options.site} onView={setView} /> : null
  const measured = measureProgress(steps, plan.options.measured)

  const drawer = (id: DrawerId): { title: string; body: ReactNode; own?: boolean } => {
    switch (id) {
      case 'adjust':
        return {
          title: selected ? typeLabel(selected.type, tt) : tu.drawers.adjust,
          own: true,
          body: selected && (
            <AdjustDrawer
              key={selected.id}
              geo={geo}
              plan={plan}
              item={selected}
              warnings={derived.warnings[selected.id] ?? []}
              holesOk={derived.holesOk}
              onPatch={(patch) => editor.editStep((p) => patchItem(p, selected.id, patch))}
              onSlide={(patch) => update((p) => patchItem(p, selected.id, patch))}
              onDuplicate={() => duplicate(selected.id)}
              onDelete={() => remove(selected.id)}
              onLocate={(w) => where.locateWarning(selected.id, w)}
              locatedCode={located?.itemId === selected.id ? located.code ?? null : null}
              fixList={located?.code ? fixList('vp-ed') : undefined}
            />
          ),
        }
      case 'list':
        return {
          title: tu.drawers.list,
          body: <ListDrawer geo={geo} plan={plan} zones={z} problems={derived.problems} selectedId={selectedId} onSelect={pickFromList} onAdd={() => openThing({ kind: 'tray', id: 'add' })} />,
        }
      case 'rules':
        return {
          title: tu.drawers.rules,
          body: (
            <RulesDrawer
              rules={derived.rules}
              items={plan.items}
              selectedId={selectedId}
              onSelect={selectItem}
              onLocate={where.locateRule}
              locatedKey={located?.ruleKey ?? null}
              fixList={located?.ruleKey ? fixList('vp-ed') : undefined}
            />
          ),
        }
      case 'cost':
        return { title: tu.drawers.cost, body: <CostDrawer geo={geo} plan={plan} onChange={editor.edit} /> }
      case 'copies':
        return { title: tu.drawers.copies, body: <CopiesDrawer plan={plan} onImport={(p) => void importPlan(p)} onReset={() => void resetToExample()} /> }
      case 'files':
        return { title: tu.drawers.files, body: <div className="vp-files"><RoomFilePanel room={room} /><BedroomModels bedroom={bedroom} /></div> }
      case 'site':
        return { title: tu.drawers.site, body: <SiteDrawer plan={plan} onChange={editor.edit} /> }
      case 'compare':
        return { title: tu.drawers.compare, body: <ComparePanel variants={editor.variants.rows} openId={editor.openId} /> }
      case 'measure':
        return {
          title: step ? stepText(step, plan.options.below.side, tt).title : activeStep === MEASURE_END ? t.measure.endOfList : tu.drawers.measure,
          own: true,
          body: <MeasureDrawer geo={geo} plan={plan} steps={steps} activeCode={activeStep} onOpen={openStep} onEdit={editor.editStep} onRemoveDoor={takeDoorAway} onToast={showToast} />,
        }
    }
  }
  const openDrawerNow = open?.kind === 'drawer' ? drawer(open.id) : null

  return (
    <div className={'vp-root vp-ready' + (active ? ' vt-page' : '')}>
      <h1 className="vp-sr">{t.page.title}</h1>
      <main className="vp-main">
        <section ref={stageRef} className="vp-stage" aria-label={t.stage.view3d}>
          {!realistic && (
            <div ref={viewRef} className="vp-view" onPointerDownCapture={onViewPointerDown}>
              <SceneHost
                bedroomPack={bedroom.pack}
                onBedroomPackError={bedroom.onRenderError}
                sceneRef={attachScene}
                plan={plan}
                view={view}
                selectedId={selectedId}
                onSelect={(id) => { if (!walking) selectItem(id) }}
                onMoveItem={(id, patch: MovePatch) => { if (!view.locked) update((p) => patchItem(p, id, patch)) }}
                onDragEnd={editor.commit}
                camera={cam}
                onCameraDone={() => setCam(null)}
                highlights={step ?? (previewFix ? afterFocus ?? where.focus : where.focus)}
                shellToday={!!step?.attic}
                walking={walking}
                ghost={step ? null : ghost}
              />
            </div>
          )}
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
          {photo && <PhotoBar photo={photo} onSave={savePhoto} onExit={exitPhoto} />}
          {(walking || realistic) && full.supported && (
            <button type="button" className="vp-ic vp-fullbtn vp-glass" aria-pressed={full.on} aria-label={t.viewTools.fullScreen} title={full.on ? t.viewTools.leaveFullScreen : t.viewTools.fullScreen} onClick={full.on ? full.exit : full.enter}>
              {full.on ? <Minimize size={18} strokeWidth={1.6} aria-hidden /> : <Maximize size={18} strokeWidth={1.6} aria-hidden />}
            </button>
          )}
        </section>

        <div className={'vp-chrome' + (open ? ` has-${open.kind}` : '') + (step || showing ? ' is-looking' : '')} hidden={away}>
          <TopBar
            planName={editor.openRow?.name ?? t.page.title}
            invalid={editor.variants.invalid}
            saveState={editor.saveState}
            saved={saved}
            onRetry={editor.retrySave}
            problems={derived.issues.length}
            onProblems={(by) => toggle({ kind: 'drawer', id: 'list' }, by)}
            canUndo={editor.canUndo}
            canRedo={editor.canRedo}
            onUndo={editor.undo}
            onRedo={editor.redo}
            menu={open?.kind === 'menu' ? open.id : null}
            onMenu={(id, by) => toggle({ kind: 'menu', id }, by)}
            undoRef={undoRef}
            moreRef={moreRef}
            middle={showing && (
              <WherePill
                caption={where.caption}
                fixed={where.fixed}
                fixCount={fixState.status === 'done' && fixState.present ? fixState.fixes.length : null}
                fixes={where.focus && pillFixes ? fixList('vp-pill') : null}
                onFixes={() => setPillFixes((v) => !v)}
                undoRef={undoFixRef}
                hideRef={hideRef}
                onUndo={() => undoFix(true)}
                onHide={() => hideWhere(true)}
              />
            )}
          >
            {isOpen(open, { kind: 'menu', id: 'plan' }) && (
              <PlanMenu
                variants={editor.variants.rows}
                openId={editor.openId}
                busy={editor.busy}
                canDelete={editor.canDelete}
                invalid={editor.variants.invalid}
                areas={{ floor: area(z.floor), stand: area(z.stand), boa: area(z.boa) }}
                size={t.stats.sub(fmt(geo.L), fmt(geo.W), fmt(geo.H), Math.round((geo.THETA * 180) / Math.PI))}
                onSwitch={(id) => void switchVariant(id)}
                onDuplicate={() => void duplicateVariant()}
                onRename={editor.rename}
                onDelete={() => void deleteVariant()}
                onCompare={() => openDrawer('compare')}
              />
            )}
            {isOpen(open, { kind: 'menu', id: 'more' }) && (
              <MoreMenu
                onDrawer={(id) => openDrawer(id)}
                onPrint={() => { closeThing(); setSheetOpen(true) }}
                onPhoto={startPhoto}
                onRealistic={room.stored ? startRealistic : undefined}
                fullScreen={full.supported ? { on: full.on, toggle: () => { closeThing(); if (full.on) full.exit(); else full.enter() } } : undefined}
              />
            )}
          </TopBar>

          <div className="vp-low">
            {view.zones && (
              <div className="vp-legend vp-glass" aria-label={t.stage.legend}>
                <span><i className="vp-sw is-stand" aria-hidden="true" />{t.stage.legendStand}</span>
                <span><i className="vp-sw is-boa" aria-hidden="true" />{t.stage.legendBoa}</span>
              </div>
            )}
            {open?.kind !== 'tray' && sun}
            {selected && showsItemBar(open) && (
              <ItemBar
                key={selected.id}
                item={selected}
                problems={derived.problems.get(selected.id) ?? 0}
                locked={view.locked}
                besideDrawer={open?.kind === 'drawer'}
                hidden={showing}
                sceneRef={sceneRef}
                viewRef={viewRef}
                onPatch={(patch) => update((p) => patchItem(p, selected.id, patch))}
                onProblems={(by) => openDrawer('adjust', by)}
                onUnlock={() => setView({ ...view, locked: false })}
                onAdjust={(by) => toggle({ kind: 'drawer', id: 'adjust' }, by)}
                onDuplicate={() => duplicate(selected.id)}
                onDelete={() => remove(selected.id)}
              />
            )}
          </div>

          {isOpen(open, { kind: 'tray', id: 'add' }) && <AddTray count={plan.items.length} onAdd={addNew} onList={() => openDrawer('list')} />}
          {isOpen(open, { kind: 'tray', id: 'finishes' }) && <FinishesTray geo={geo} plan={plan} onChange={editor.edit} onCost={() => openDrawer('cost')} />}
          {isOpen(open, { kind: 'tray', id: 'view' }) && (
            <ViewTray
              geo={geo}
              plan={plan}
              view={view}
              camera={atCam}
              sceneRef={sceneRef}
              onCamera={(id) => { setCam(id); setAtCam(id) }}
              onView={setView}
              onChange={editor.edit}
              onSite={() => openDrawer('site')}
              sun={sun}
            />
          )}
          {open?.kind === 'drawer' && openDrawerNow && (
            <Drawer key={open.id} title={openDrawerNow.title} own={openDrawerNow.own} again={activeStep ?? 'list'} onClose={() => closeThing()}>
              {openDrawerNow.body}
            </Drawer>
          )}

          <Dock open={open} measured={measured} onShow={startWalk} onToggle={toggle} showRef={showRef} />
        </div>
        {sheetOpen && <DrawingView geo={geo} plan={plan} title={editor.openRow?.name} onClose={() => setSheetOpen(false)} />}
      </main>
      {toastBox}
    </div>
  )
}
