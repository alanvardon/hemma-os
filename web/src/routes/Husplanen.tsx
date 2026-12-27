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
import { indexOfSame, issuesOf, nextIndexAfter, type Issue } from '../lib/husplanen/issues'
import { skyHolesOk, type SunId } from '../lib/husplanen/items'
import { measureProgress, measureSteps, type Camera } from '../lib/husplanen/measure'
import { arrowWay, distanceLines, isMovable, nudge, NUDGE, NUDGE_FAR, quarterFrom, type ArrowKey } from '../lib/husplanen/moving'
import { isFurniture } from '../lib/husplanen/placement'
import { examplePlan, type Materials, type PlanV2, type ViewPrefs } from '../lib/husplanen/plan'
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
import ProblemsCard from './husplanen/menu/ProblemsCard'
import RulesDrawer from './husplanen/menu/RulesDrawer'
import SiteDrawer from './husplanen/menu/SiteDrawer'
import SpotNote from './husplanen/menu/SpotNote'
import { Drawer } from './husplanen/menu/Surface'
import TopBar from './husplanen/menu/TopBar'
import { OPEN_ID, useOpen, type CloseOptions } from './husplanen/menu/useOpen'
import ViewTray from './husplanen/menu/ViewTray'
import { mu } from './husplanen/menuMessages'
import { m } from './husplanen/messages'
import { addItem, duplicateItem, newItemId, patchItem, removeItem } from './husplanen/planOps'
import RoomFilePanel from './husplanen/realistic/RoomFilePanel'
import { useRealisticRoom } from './husplanen/realistic/useRealisticRoom'
import PartBoundary from './husplanen/show/PartBoundary'
import ShowMode from './husplanen/show/ShowMode'
import { mt } from './husplanen/textMessages'
import { useBedroomPack } from './husplanen/useBedroomPack'
import { fixTarget, useFixes } from './husplanen/useFixes'
import { useFullScreen } from './husplanen/useFullScreen'
import { useItemKeys } from './husplanen/useItemKeys'
import { useMedia } from './husplanen/useMedia'
import { usePhoto } from './husplanen/usePhoto'
import { usePlacing } from './husplanen/usePlacing'
import { isTextEntry, usePlanEditor } from './husplanen/usePlanEditor'
import { useWarningFocus } from './husplanen/useWarningFocus'
import { loadViewPrefs, saveViewPrefs } from './husplanen/viewPrefs'
import { warningText } from './husplanen/warningText'

// walk mode is its own small chunk, loaded the first time someone walks
const WalkMode = lazy(() => import('./husplanen/WalkMode'))
// so is the realistic room, which only exists for someone who imported one
const RealisticView = lazy(() => import('./husplanen/realistic/RealisticView'))

const PROBLEMS: OpenThing = { kind: 'drawer', id: 'problems' }
/** The `code` of the distances round a moved thing (scene/dims.ts, which is in the 3D view's own chunk). */
const DISTANCES = 'distances'
/** How long the distances stay after an arrow key. */
const NUDGE_MS = 1400
const NO_ISSUES: readonly Issue[] = []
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
  /** The plan just after a fix, or after a door or a thing was taken away: while it is still that one, Undo beside the news takes back just that. */
  const [justDone, setJustDone] = useState<PlanV2 | null>(null)
  /** "Show" is on, with the light it has the room in. */
  const [showOn, setShowOn] = useState(false)
  const [showLight, setShowLight] = useState<SunId>('morning')
  const { saveVisible: saved, flashSaved } = useSaveFlash()
  const confirm = useConfirm()
  const bedroom = useBedroomPack()
  const room = useRealisticRoom()
  const editor = usePlanEditor({ onSaved: flashSaved, onError: showToast, keysOff: showOn })
  const { phase, plan, update } = editor

  const [view, setViewState] = useState<ViewPrefs>(loadViewPrefs)
  const setView = useCallback((v: ViewPrefs) => { setViewState(v); saveViewPrefs(v) }, [])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** A camera the scene is asked to fly to, and the one it stands at until the view is dragged. */
  const [cam, setCam] = useState<CameraPresetId | null>(null)
  const [atCam, setAtCam] = useState<CameraPresetId | null>('overview')
  const [stepAsked, setActiveStep] = useState<string | null>(null)
  const [walking, setWalking] = useState(false)
  const [realistic, setRealistic] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const full = useFullScreen()
  /** The realistic room opens full screen; closing it goes back to how the view was. So does closing the show. */
  const fullBefore = useRef(false)
  const fullAtShow = useRef(false)

  const sceneRef = useRef<SceneHandle>(null)
  const [sceneUp, setSceneUp] = useState(false)
  const attachScene = useCallback((handle: SceneHandle | null) => { sceneRef.current = handle; setSceneUp(!!handle) }, [])
  const stageRef = useRef<HTMLElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const undoRef = useRef<HTMLButtonElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const showRef = useRef<HTMLButtonElement>(null)
  const { photo, start: beginPhoto, exit: exitPhoto, save: savePhoto } = usePhoto(sceneRef, showToast)
  const { open: openState, show, close, settle, noteFlown, wasFlown, home } = useOpen(sceneRef)
  const photoOn = !!photo
  /** The show has the whole window, and so has what is opened from it: walk mode, the realistic room, a photo. */
  const away = walking || realistic || photoOn || showOn

  // Everything derived comes from the pure core. The heavy parts follow a
  // deferred copy so dragging stays smooth.
  const geo = useMemo(() => (plan ? deriveGeometry(plan.options.attic) : null), [plan])
  /** A new thing on its way in from the Add tray: seen and checked like the rest, but not in the plan until it is let go. */
  const { placing, item: arriving, grab } = usePlacing({
    plan,
    sceneRef,
    onStart: (id) => { closeThing({ focus: false, fly: false }); setSelectedId(id) },
    onDrop: (it) => { editor.editStep((p) => ({ ...p, items: [...p.items, it] })); setSelectedId(it.id) },
    onCancel: () => setSelectedId(null),
  })
  const shown = useMemo(() => (plan && arriving ? { ...plan, items: [...plan.items, arriving] } : plan), [plan, arriving])
  const lag = useDeferredValue(shown)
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

  const selected = shown?.items.find((i) => i.id === selectedId)
  // undo can take away the item that Adjust is about
  const open = isOpen(openState, { kind: 'drawer', id: 'adjust' }) && !selected ? null : openState
  // and the door whose step is open
  const activeStep = stepAsked === MEASURE_END || steps.some((s) => s.code === stepAsked) ? stepAsked : null
  const measuring = isOpen(open, { kind: 'drawer', id: 'measure' }) && !!activeStep
  const step = measuring ? steps.find((s) => s.code === activeStep) ?? null : null

  // How far the thing being moved is from the walls round it: while it is dragged, and for a moment after an arrow key
  const [movingId, setMovingId] = useState<string | null>(null)
  const dragging = useRef(false)
  const movingTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(movingTimer.current), [])
  function showMoving(id: string | null, ms?: number) {
    clearTimeout(movingTimer.current)
    setMovingId(id)
    if (ms) movingTimer.current = setTimeout(() => setMovingId(null), ms)
  }
  const moving = arriving ?? (selected && selected.id === movingId ? selected : null)
  const distances = useMemo(
    () => (geo && shown && moving && isFurniture(moving) ? { code: DISTANCES, dims: distanceLines(geo, shown, moving), boxes: [], hl: [] } : null),
    [geo, shown, moving],
  )

  // A finish the mouse is over in its tray, seen in the room before it is chosen. Never in the plan
  const [finish, setFinish] = useState<Materials | null>(null)
  const scenePlan = useMemo(
    () => (shown && finish && isOpen(open, { kind: 'tray', id: 'finishes' }) ? { ...shown, materials: finish } : shown),
    [shown, finish, open],
  )

  // The problems, one at a time (plan 212): which one the card is at, in the list as it was when it came there
  const [issueAt, setIssueAt] = useState<{ list: readonly Issue[]; at: number; home: string | null } | null>(null)
  const issues = derived?.issues ?? NO_ISSUES
  const problemsOpen = isOpen(open, PROBLEMS)
  /** The one the card is at. */
  const issue = issueAt?.list[issueAt.at] ?? null
  /** Where it is now; −1 once it is solved. */
  const issueNow = issueAt ? indexOfSame(issueAt.list, issues, issueAt.at) : -1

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
    escBusy: away || measuring || problemsOpen,
    keep: problemsOpen,
  })
  const hideWhere = where.hide

  // Suggested fixes (plan 152) for what "Show where" shows: searched on demand, previewed as a ghost, applied as one undo step
  const located = where.located
  const fixState = useFixes(lagGeo, lag, fixTarget(located, derived?.rules ?? NO_RULES))
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const shownKey = located ? `${located.itemId}|${located.code ?? ''}|${located.ruleKey ?? ''}` : ''
  const [lastShown, setLastShown] = useState(shownKey)
  if (lastShown !== shownKey) {
    // another issue (or none): no ghost from the last one
    setLastShown(shownKey)
    setPreviewKey(null)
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
    // after Apply the fix's buttons are gone: keyboard focus goes to Undo
    if (fixedNow && focusUndo.current) {
      focusUndo.current = false
      undoFixRef.current?.focus()
    }
  }, [fixedNow])
  function applyFix(fix: Fix) {
    setJustDone(editor.editStep((p) => applyFixAll(p, fix)))
    setPreviewKey(null)
    focusUndo.current = true
    where.noteApplied()
    showToast(t.toast.fixApplied)
  }
  /** `inDrawer`: pressed on the line in the drawer, which then has Hide again, or is the card of the problem that is back. */
  function undoFix(inDrawer: boolean) {
    editor.undo()
    showToast(t.toast.fixUndone)
    if (inDrawer) requestAnimationFrame(() => (hideRef.current ?? document.getElementById(OPEN_ID))?.focus())
  }
  const fixList = lag && located ? <FixList state={fixState} plan={lag} previewKey={previewKey} onPreview={(f) => setPreviewKey(f ? f.key : null)} onApply={applyFix} /> : null

  // ----- opening and closing: one thing at a time, through these two
  const phone = useMedia(PHONE)
  /** Whatever was shown in 3D belonged to what was open. */
  function leave() {
    hideWhere()
    setActiveStep(null)
    setIssueAt(null)
  }
  function openThing(thing: OpenThing, by?: HTMLElement | null) {
    leave()
    if (!keepsItem(thing)) setSelectedId(null)
    show(thing, by)
  }
  function closeThing(options?: CloseOptions) {
    // the rules picked the item, on the way to a spot: let go of it again. So did the problems, unless they were opened from it
    if (options?.fly !== false && wasFlown() && isOpen(open, { kind: 'drawer', id: 'rules' })) setSelectedId(null)
    if (options?.fly !== false && problemsOpen) setSelectedId(issueAt?.home ?? null)
    leave()
    close(options)
    landing.current = options?.focus !== false
  }
  // what opened it can be gone by now (the last problem was solved, the item bar is a new one): focus lands on the next best thing
  const landing = useRef(false)
  const itemProblemsRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (open || !landing.current) return
    landing.current = false
    if (document.activeElement !== document.body) return
    ;(itemProblemsRef.current ?? (undoRef.current?.disabled ? moreRef : undoRef).current)?.focus()
  }, [open])
  const toggle = (thing: OpenThing, by: HTMLElement) => (isOpen(open, thing) ? closeThing() : openThing(thing, by))
  const openDrawer = (id: DrawerId, by?: HTMLElement | null) => openThing({ kind: 'drawer', id }, by)

  // ----- the problems card
  function goToIssue(at: number, homeItem: string | null) {
    const next = issues[at]
    if (!next) return
    setIssueAt({ list: issues, at, home: homeItem })
    where.goToWarning(next.itemId, next.warning)
  }
  /** `itemId`: opened from that item's bar, at its first problem. */
  function openProblems(by: HTMLElement | null, itemId: string | null) {
    openThing(PROBLEMS, by)
    goToIssue(Math.max(0, itemId ? issues.findIndex((x) => x.itemId === itemId) : 0), itemId)
  }
  function stepIssue(by: 1 | -1) {
    if (!issueAt || !issues.length) return
    const n = issues.length
    // solved: the next one that is left has taken its place
    const next = issueNow >= 0 ? issueNow + by : nextIndexAfter(issueAt.list, issues, issueAt.at) + Math.min(0, by)
    goToIssue((next + n) % n, issueAt.home)
  }
  /** Adjust the thing the card is about, with its spot still shown. */
  function adjustIssue() {
    show({ kind: 'drawer', id: 'adjust' })
    setIssueAt(null)
  }

  /** Picking an item, in the 3D view or the list, hides the spot shown for another one. */
  function selectItem(id: string | null) {
    // the card stays with its thing, which can be dragged to where it fits
    if (problemsOpen && issue && (id === null || id === issue.itemId)) return
    const next = afterSelect(open, id)
    // `openState`: Adjust is still open for a thing that Undo took away, and must not come back with this one
    if (openState && !next) closeThing({ focus: false, fly: false })
    else if (where.focus && where.itemId !== id) hideWhere()
    setSelectedId(id)
  }
  function pickFromList(id: string) {
    // on a phone the list lies over the item bar: make way for it
    if (phone) closeThing({ fly: false })
    selectItem(id)
  }
  function onViewPointerDown(e: PointerEvent) {
    // before the 3D view picks another thing: that takes the box being typed in off the page
    settle()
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

  // Esc closes the top thing: a measuring step, then what is open, then it lets go of the selected thing. A shown spot (useWarningFocus), walk mode,
  // a photo, the realistic room, the drawing sheet and dialogs have their own Esc.
  const escElsewhere = away || sheetOpen || (!problemsOpen && (!!where.focus || !!where.fixed))
  useEffect(() => {
    if (escElsewhere || (!open && !selected)) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      if (!open) {
        if (!dragging.current && !isTextEntry(e.target)) letGo()
      } else if (activeStep) setActiveStep(null)
      else closeThing()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  // The 3D view makes room for a drawer; for one that shows a spot in any window, as nothing may cover the spot
  const showing = !!where.focus || !!where.fixed || problemsOpen
  const roomy = useMedia(ROOM_FOR_BOTH)
  const beside = (roomy || showing) && open?.kind === 'drawer' && !away
  useEffect(() => {
    if (sceneUp) sceneRef.current?.setAside(beside)
  }, [beside, sceneUp])

  // ----- the show, and what is opened from it. The plan is only looked at: its undo keys are off, nothing in the 3D
  // view can be picked or moved, and the view is drawn with settings of the show's own that are never saved.
  const [showHome, setShowHome] = useState<Camera | null>(null)
  const sceneView = useMemo<ViewPrefs>(
    () => (showOn ? { ...view, zones: false, dims: false, doorSwings: false, cutaway: true, locked: true, sunMode: 'preset', sun: showLight } : view),
    [showOn, view, showLight],
  )
  const wasShowing = useRef(false)
  useEffect(() => {
    // the button is back on the page: focus where the show began
    if (wasShowing.current && !showOn) showRef.current?.focus()
    wasShowing.current = showOn
  }, [showOn])
  function startShow() {
    setShowHome(home())
    closeThing({ focus: false, fly: false })
    setSelectedId(null)
    setCam(null)
    setShowLight(view.sun)
    fullAtShow.current = full.on
    setShowOn(true)
  }
  function endShow() {
    setShowOn(false)
    if (!fullAtShow.current) full.exit()
  }
  function startRealistic() {
    setRealistic(true)
    fullBefore.current = full.on
    full.enter()
  }
  function exitRealistic() {
    setRealistic(false)
    if (!fullBefore.current) full.exit()
  }
  /** A part that is loaded when first used did not come: back to the show, and say so. */
  function partFailed() {
    setWalking(false)
    if (realistic) exitRealistic()
    showToast(tu.show.partFailed)
  }

  // The plan went off the page (reading it again failed, or found none): when one is back, it starts from the plain view
  const gone = phase.kind !== 'ready'
  useEffect(() => {
    if (!gone) return
    setShowOn(false)
    setWalking(false)
    setRealistic(false)
    setActiveStep(null)
    close({ focus: false, fly: false })
  }, [gone, close])

  function addNew(type: Parameters<typeof addItem>[1]) {
    const id = newItemId()
    let fits = true
    editor.editStep((p) => {
      const added = addItem(p, type, id)
      fits = added.fits
      return added.plan
    })
    closeThing()
    setSelectedId(id)
    if (!fits) showToast(t.toast.noRoom)
  }
  function duplicate(srcId: string) {
    const id = newItemId()
    let fits = true
    editor.editStep((p) => {
      const copy = duplicateItem(p, srcId, id)
      fits = copy?.fits ?? true
      return copy?.plan ?? p
    })
    selectItem(id)
    if (!fits) showToast(t.toast.noRoom)
  }
  const removedId = useRef<string | null>(null)
  function remove(id: string) {
    setJustDone(editor.editStep((p) => removeItem(p, id)))
    removedId.current = id
    selectItem(null)
    showToast(t.toast.deleted)
    // the button that was pressed is gone with the item; the way back is Undo
    requestAnimationFrame(() => undoRef.current?.focus())
  }
  function undoRemove() {
    editor.undo()
    selectItem(removedId.current)
    showToast(t.toast.itemBack)
  }
  /** Let go of the selected thing. Focus that was in its bar goes to the tools. */
  function letGo() {
    const inBar = !!document.activeElement?.closest('.vp-itembar')
    selectItem(null)
    if (inBar) requestAnimationFrame(() => (undoRef.current?.disabled ? moreRef : undoRef).current?.focus())
  }

  // ----- the keyboard, for the selected thing. Locked: only Esc
  useItemKeys(!!selected && !placing && !view.locked && !away && !sheetOpen && !problemsOpen, {
    move(key: ArrowKey, far: boolean) {
      if (!geo || !selected || dragging.current || !isMovable(selected)) return
      const { id } = selected
      const way = arrowWay(key, sceneRef.current?.getPose() ?? null)
      update((p) => {
        // from the latest plan: a held key comes faster than the page is drawn
        const it = p.items.find((i) => i.id === id)
        const patch = it && isMovable(it) ? nudge(geo, it, way, far ? NUDGE_FAR : NUDGE) : null
        return patch ? patchItem(p, id, patch) : p
      })
      showMoving(id, NUDGE_MS)
    },
    turn(back: boolean) {
      if (selected && !dragging.current && isFurniture(selected)) update((p) => patchItem(p, selected.id, { rot: quarterFrom(selected.rot, back) }))
    },
    remove() {
      if (selected && !dragging.current) remove(selected.id)
    },
    duplicate() {
      if (selected && !dragging.current) duplicate(selected.id)
    },
  })
  function takeDoorAway(index: number) {
    setJustDone(editor.editStep((p) => removeDoor(p, index)))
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

  // three toasts carry an Undo button (a fix, plan 152, and a door or a thing taken away); matched in either language so a switch mid-toast keeps it
  const isToast = (key: 'fixApplied' | 'doorRemoved' | 'deleted') => toast.msg === m.sv.toast[key] || toast.msg === m.en.toast[key]
  const canTakeBack = !!justDone && justDone === plan
  const undoable = !canTakeBack ? null
    : isToast('deleted') ? { lead: t.toast.deletedLead, undo: undoRemove }
    : isToast('fixApplied') ? { lead: t.toast.fixAppliedLead, undo: () => undoFix(false) }
    : isToast('doorRemoved') ? { lead: t.toast.doorRemovedLead, undo: () => { editor.undo(); showToast(t.toast.doorBack) } } : null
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

  if (phase.kind !== 'ready' || !plan || !shown || !scenePlan || !geo || !derived) {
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
  const issueItem = issue && plan.items.find((i) => i.id === issue.itemId)
  const spotNote = (where.fixed || (where.focus && !problemsOpen)) && (
    <SpotNote
      caption={where.caption}
      fixed={where.fixed}
      onUndo={canTakeBack ? () => undoFix(true) : undefined}
      undoRef={undoFixRef}
      onHide={problemsOpen ? undefined : () => hideWhere(true)}
      hideRef={hideRef}
    />
  )
  const trouble = editor.saveState === 'failed' ? t.stats.saveFailed : editor.saveState === 'conflict' ? t.stats.saveConflict : null
  const sun = view.sunMode === 'real' && !away ? <SunControl view={view} site={plan.options.site} onView={setView} /> : null
  const measured = measureProgress(steps, plan.options.measured)

  const drawer = (id: DrawerId): { title: string; count?: string; body: ReactNode; own?: boolean } => {
    switch (id) {
      case 'problems': {
        const name = issueItem ? typeLabel(issueItem.type, tt) : ''
        return {
          title: name || tu.bar.problems(issues.length),
          count: issueNow >= 0 ? tu.problems.of(issueNow + 1, issues.length) : undefined,
          own: true,
          body: (
            <ProblemsCard
              name={name}
              text={issueNow >= 0 ? warningText(issues[issueNow].warning, tt) : null}
              left={issues.length}
              fixList={fixList}
              onStep={stepIssue}
              onAdjust={issueItem ? adjustIssue : undefined}
              onList={() => openDrawer('list')}
              onRules={() => openDrawer('rules')}
            />
          ),
        }
      }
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
              fixList={located?.code ? fixList : undefined}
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
              fixList={located?.ruleKey ? fixList : undefined}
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
                plan={scenePlan}
                view={sceneView}
                pickable={!away}
                selectedId={selectedId}
                onSelect={(id) => { if (!away) selectItem(id) }}
                onMoveItem={(id, patch: MovePatch) => {
                  if (sceneView.locked) return
                  dragging.current = true
                  showMoving(id)
                  update((p) => patchItem(p, id, patch))
                }}
                onDragEnd={() => {
                  dragging.current = false
                  showMoving(null)
                  editor.commit()
                }}
                camera={cam}
                onCameraDone={() => setCam(null)}
                highlights={step ?? (previewFix ? afterFocus ?? where.focus : where.focus ?? distances)}
                shellToday={!!step?.attic}
                walking={walking}
                ghost={step ? null : ghost}
              />
            </div>
          )}
          {showOn && (
            <ShowMode
              geo={geo}
              plan={plan}
              planName={editor.openRow?.name ?? t.page.title}
              zones={z}
              sceneRef={sceneRef}
              viewRef={viewRef}
              sceneUp={sceneUp}
              away={walking ? 'walk' : realistic ? 'room' : photoOn ? 'photo' : null}
              home={showHome}
              ownLight={view.sun}
              light={showLight}
              onLight={setShowLight}
              trouble={trouble}
              fullScreen={full.supported ? { on: full.on, toggle: full.on ? full.exit : full.enter } : undefined}
              onWalk={() => setWalking(true)}
              onRealistic={room.stored ? startRealistic : undefined}
              onPhoto={beginPhoto}
              onLeave={endShow}
            />
          )}
          {realistic && (
            <PartBoundary onFail={partFailed}>
              <Suspense fallback={null}>
                <RealisticView load={room.load} plan={plan} back={tu.show.back} onExit={exitRealistic} />
              </Suspense>
            </PartBoundary>
          )}
          {walking && (
            <PartBoundary onFail={partFailed}>
              <Suspense fallback={null}>
                <WalkMode sceneRef={sceneRef} geo={geo} plan={plan} back={tu.show.back} onExit={() => setWalking(false)} />
              </Suspense>
            </PartBoundary>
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
            problemsOpen={problemsOpen}
            onProblems={(by) => (problemsOpen ? closeThing() : openProblems(by, null))}
            canUndo={editor.canUndo}
            canRedo={editor.canRedo}
            onUndo={editor.undo}
            onRedo={editor.redo}
            menu={open?.kind === 'menu' ? open.id : null}
            onMenu={(id, by) => toggle({ kind: 'menu', id }, by)}
            undoRef={undoRef}
            moreRef={moreRef}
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
            {selected && !placing && showsItemBar(open) && (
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
                problemsRef={itemProblemsRef}
                onProblems={() => openProblems(null, selected.id)}
                onUnlock={() => setView({ ...view, locked: false })}
                onAdjust={(by) => toggle({ kind: 'drawer', id: 'adjust' }, by)}
                onDuplicate={() => duplicate(selected.id)}
                onDelete={() => remove(selected.id)}
              />
            )}
          </div>

          {isOpen(open, { kind: 'tray', id: 'add' }) && <AddTray count={plan.items.length} onAdd={addNew} onGrab={grab} onList={() => openDrawer('list')} />}
          {isOpen(open, { kind: 'tray', id: 'finishes' }) && <FinishesTray geo={geo} plan={plan} onChange={editor.edit} onPreview={setFinish} onCost={() => openDrawer('cost')} />}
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
            <Drawer key={open.id} title={openDrawerNow.title} count={openDrawerNow.count} own={openDrawerNow.own} note={spotNote} again={activeStep ?? 'list'} onClose={() => closeThing()}>
              {openDrawerNow.body}
            </Drawer>
          )}

          <Dock open={open} measured={measured} onShow={startShow} onToggle={toggle} showRef={showRef} />
        </div>
        {sheetOpen && <DrawingView geo={geo} plan={plan} title={editor.openRow?.name} onClose={() => setSheetOpen(false)} />}
      </main>
      {toastBox}
    </div>
  )
}
