// The Husplanen 3D view: a lazy chunk (`lazy(() => import('./scene/Scene'))`)
// and the only part of the tool that imports three.js. R3F owns the renderer,
// resize and the frame loop; each v41 `build*()` is an imperative builder in
// this folder, mounted with <primitive> from a useMemo keyed on the plan
// slices it reads and disposed when it is replaced or unmounted.
//
// Ported from v41 (planning/140-vindsplanen-ref/vindsplanen-v41.html):
// renderer/lights/sky 544–591, cut-away 1429–1440, picking & drag 1441–1475,
// cameras 1476–1494, composer 1496–1503, frame loop 1553–1575. Photo mode
// (plan 143) hands the frame loop to a path tracer: see `startPhoto` below and
// ./photo.ts (its own lazy chunk).

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { photoFileName, photoSettings, type PhotoPhase } from '../photoMode'
import type { PhotoSession } from './photo'
import { atticOf, deriveGeometry, type Geometry } from '../../../lib/husplanen/attic'
import { skyHolesOk, withFittedClosets } from '../../../lib/husplanen/items'
import { roomContacts, shellKey } from './roomLight'
import { useBedroom, wallPrint } from './bedroom'
import { bedsideFixtures, shadedDraw } from './bedside'
import { BEDROOM_LAMP, lampSpots } from '../../../lib/husplanen/lamps'
import { cameraPresets, type Camera } from '../../../lib/husplanen/measure'
import type { Item, PlanV2, ViewPrefs } from '../../../lib/husplanen/plan'
import { applyDoorSwings, applyHallwayLamp, buildBelow, disposeBelow, syncHallwayEnv } from './belowScene'
import { buildSwings } from './swingsScene'
import type { SceneLabels } from './labels'
import { aimAside, createItemBoxes, easeFlight, isShown, OWN_FOV, screenBox, stepAside, type ScreenBox, type WorldBox } from './lens'
import { createSnapshots } from './snapshots'
import { buildDims, buildHighlights, isFocus, type MeasureHighlight } from './dims'
import { buildItem } from './itemsScene'
import { daylightPass, drawInteractive } from './daylight'
import { edgeSmoothing } from './edgeSmoothing'
import { createGlazing } from './glazing'
import { sunPatches } from './sunPatches'
import { createWindowSky, liveSkyMode } from './windowSky'
import { castsFloorContact, floorContacts } from './floorContacts'
import { buildGhost } from './ghostScene'
import type { FixPreview } from '../../../lib/husplanen/fixes'
import { dragTo, isMovable, type MovePatch } from '../../../lib/husplanen/moving'
import { createModels, type SceneModels } from './models'
import { buildLamps, reflectedFloorLight, roomEnvMap, tuneWindowLight } from './lighting'
import { createMats, daylightFill, ENV_INTENSITY, EXPOSURE, realSunLook, skyTexture, SUN_STYLE, type SceneMats } from './materials'
import { sunVector } from '../../../lib/husplanen/sun'
import { stockholmYear, sunAt } from '../sunText'
import type { TexRes } from './textures'
import { buildBoard, buildEast, buildEastLabel, buildFloors, buildKnee, buildRafters, buildSlopes, buildWestGable, buildZones } from './shell'
import { disposeBuilt, disposeObject, type Built, type LabelData } from './util'

export type { MeasureHighlight } from './dims'
export type { ScreenBox, WorldBox } from './lens'
export type CameraPresetId = keyof ReturnType<typeof cameraPresets>

export type { MovePatch }

export interface SceneProps {
  bedroomPack?: ArrayBuffer
  onBedroomPackError?(): void
  /** The pinned 3D labels in the current language (memoised by the caller: a new object rebuilds them). */
  labels: SceneLabels
  plan: PlanV2
  view: ViewPrefs
  selectedId: string | null
  onSelect(id: string | null): void
  /** Things light up under the mouse, as they can be picked. Off while the plan is only looked at. */
  pickable?: boolean
  /** Called on every drag step that changes the item (snapped to 5 cm, or to a wall). */
  onMoveItem(id: string, patch: MovePatch): void
  /** The drag is over (pointer up or cancelled after moving): commit an undo step. */
  onDragEnd(): void
  /** A fly-to request; set it back to null on `onCameraDone` so the same preset can be asked for again. */
  camera: CameraPresetId | null
  onCameraDone?(): void
  /** The open step under Measure: its lines, boxes and rafters; hides the measurements toggle's lines. */
  highlights?: MeasureHighlight | null
  /** The attic as it is today: no furniture or plasterboard, every knee wall and rafter. */
  shellToday?: boolean
  /** Walk mode is on: doors are drawn closed and no swings are shown, whatever `view.doorSwings` says. */
  walking?: boolean
  /** A suggested fix's preview (plan 152): the changed item as a ghost, the real one faded. Never changes the plan. */
  ghost?: FixPreview | null
  className?: string
  ref?: Ref<SceneHandle>
}

/** For walk mode (Stage 5): take over the camera without fighting OrbitControls. */
export interface SceneHandle {
  getCamera(): THREE.PerspectiveCamera | null
  getCanvas(): HTMLCanvasElement | null
  /** The pose now, to fly back to later; null while a frame hook has the camera (walk mode). */
  getPose(): Camera | null
  /** Fly (or jump, with reduced motion or `instant`) to a camera pose, in `ms` (650). */
  flyTo(cam: Camera, opts?: FlyOptions): void
  /** Where a drawn item is, in world metres; null when it is not drawn, as while a fix's preview stands in for it. */
  itemBox(id: string): WorldBox | null
  /** The same box on screen, as in the last frame. It may reach outside the canvas; null when not drawn or behind the camera. */
  itemScreenBox(id: string): ScreenBox | null
  /** Ease the picture clear of an open drawer: to the left and slightly smaller, or up in a narrow window. Walk and photo mode ignore it. */
  setAside(on: boolean): void
  /** The field of view in degrees, null for the scene's own. A frame hook's owner (walk mode) sets the camera's itself. */
  setFov(fov: number | null): void
  /** Draw the plan from another pose into a small 2D canvas, at that canvas's size. False when it cannot now (walking, photo mode, no WebGL). */
  snapshot(pose: Camera, target: HTMLCanvasElement): boolean
  /** The point on the attic floor under a point in the window; null when there is none, or it is outside the 3D view. */
  floorAt(clientX: number, clientY: number): { x: number; z: number } | null
  /** Suspend or resume orbiting and item picking/dragging. */
  setOrbitEnabled(on: boolean): void
  /** Called every frame before rendering, instead of the camera tween and OrbitControls. */
  setFrameHook(fn: ((dt: number, camera: THREE.PerspectiveCamera) => void) | null): void
  /**
   * Photo mode (plan 143): path-trace the current view. The camera is held
   * still and labels are hidden; `onPhase('off')` reports the end, whoever
   * ended it (a press or wheel on the view, a plan or view change, the tab
   * hidden, `stopPhoto`), and `'failed'` a tracer that could not start.
   */
  startPhoto(opts: PhotoStartOptions): void
  stopPhoto(): void
  /** Save the image on screen as a PNG download. Rejects when there is no image or it cannot be read. */
  savePhoto(): Promise<void>
}

export interface FlyOptions {
  instant?: boolean
  ms?: number
  /** Nearly even speed all the way, for a long slow move. */
  drift?: boolean
  onDone?: () => void
}

export interface PhotoStartOptions {
  onPhase(phase: PhotoPhase): void
  /** Whole samples so far and the cap the tracer stops at. */
  onSamples(samples: number, maxSamples: number): void
}

let rectLightsReady = false

/**
 * UnrealBloomPass settings ('nice' only). The threshold is in linear HDR
 * luminance before tone mapping: the sky background tops out near 0.85, a
 * white wall in full sun reaches ~2.5, the lamp bulbs ~4. Reserve bloom
 * for the dark sky to avoid halos on pale textiles in daylight.
 */
const BLOOM = { strength: 0.22, radius: 0.35, threshold: 1.6 }

export default function Scene(props: SceneProps) {
  const { className, ref, view } = props
  const layerRef = useRef<HTMLDivElement>(null)
  const api = useRef<SceneHandle | null>(null)
  useImperativeHandle(
    ref,
    () => ({
      getCamera: () => api.current?.getCamera() ?? null,
      getCanvas: () => api.current?.getCanvas() ?? null,
      getPose: () => api.current?.getPose() ?? null,
      flyTo: (c, o) => api.current?.flyTo(c, o),
      itemBox: (id) => api.current?.itemBox(id) ?? null,
      itemScreenBox: (id) => api.current?.itemScreenBox(id) ?? null,
      setAside: (on) => api.current?.setAside(on),
      setFov: (fov) => api.current?.setFov(fov),
      snapshot: (pose, target) => api.current?.snapshot(pose, target) ?? false,
      floorAt: (x, y) => api.current?.floorAt(x, y) ?? null,
      setOrbitEnabled: (on) => api.current?.setOrbitEnabled(on),
      setFrameHook: (fn) => api.current?.setFrameHook(fn),
      startPhoto: (o) => api.current?.startPhoto(o),
      stopPhoto: () => api.current?.stopPhoto(),
      savePhoto: () => api.current?.savePhoto() ?? Promise.reject(new Error('no 3D view')),
    }),
    [],
  )
  if (!rectLightsReady) {
    RectAreaLightUniformsLib.init()
    rectLightsReady = true
  }
  const nice = view.quality === 'nice'
  return (
    <div className={className} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <Canvas
        dpr={nice ? [1, 2] : [1, 1.25]}
        shadows="percentage"
        camera={{ fov: OWN_FOV, near: 0.05, far: 200 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping
          gl.toneMappingExposure = EXPOSURE
        }}
        style={{ display: 'block', touchAction: 'none' }}
      >
        <SceneContent {...props} layerRef={layerRef} apiRef={api} />
      </Canvas>
      <div
        ref={layerRef}
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 1 }}
      />
    </div>
  )
}

// ---------- Helpers

type Slice = Pick<PlanV2, 'items' | 'options'>

const isUp = (i: Item) => i.type === 'curved' || i.type === 'spiral'
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const coarsePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/** A JSON-equal copy that keeps its identity until the value really changes. */
function useJson<T>(v: T): T {
  const key = JSON.stringify(v)
  return useMemo(() => JSON.parse(key) as T, [key])
}

/** Dispose a built part when it is replaced or unmounted, and flag the scene for a cut-away/label refresh. */
function useOwned<T>(value: T, dispose: (v: T) => void, dirty: RefObject<boolean>) {
  const fn = useRef(dispose)
  useEffect(() => {
    fn.current = dispose
  })
  useEffect(() => {
    dirty.current = true
    return () => {
      dirty.current = true
      fn.current(value)
    }
  }, [value, dirty])
}

interface Graph {
  shell: THREE.Group
  slope: Record<'S' | 'N', THREE.Group>
  east: THREE.Group
  west: THREE.Group
  rafterGroup: THREE.Group
  below: THREE.Group
  items: THREE.Group
  winLights: THREE.Group
  dims: THREE.Group
  walk: THREE.Group
}

function makeGraph(): Graph {
  const g = (): THREE.Group => new THREE.Group()
  return { shell: g(), slope: { S: g(), N: g() }, east: g(), west: g(), rafterGroup: g(), below: g(), items: g(), winLights: g(), dims: g(), walk: g() }
}

type PhotoModule = typeof import('./photo')

interface PhotoState {
  opts: PhotoStartOptions
  /** null while the tracer loads and builds its scene ("Preparing…") */
  session: PhotoSession | null
  /** orbiting as it was before, to give back */
  orbit: boolean
}

/** Two animation frames: lets the page paint "Preparing…" before the blocking scene build. */
const twoFrames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))

interface CutLayer {
  g: THREE.Object3D
  p: THREE.Vector3
  n: THREE.Vector3
  hidden: boolean
}

/** The camera is on the outside of the surface. */
const isOutside = ({ p, n }: CutLayer, eye: THREE.Vector3) => (eye.x - p.x) * n.x + (eye.y - p.y) * n.y + (eye.z - p.z) * n.z >= 0
const putOnLayer = ({ g }: CutLayer, hidden: boolean) => g.traverse((ob) => ob.layers.set(hidden ? 1 : 0))

const LABEL_STYLE: Record<LabelData['kind'], Partial<CSSStyleDeclaration>> = {
  dim: { font: '600 11px ui-monospace, Menlo, Consolas, monospace', color: '#7c2d12', background: 'rgba(255,250,245,.94)', border: '1px solid #e8762b', borderRadius: '6px', padding: '1px 6px' },
  big: { font: '600 13px ui-monospace, Menlo, Consolas, monospace', color: '#7c2d12', background: 'rgba(255,250,245,.94)', border: '1px solid #e8762b', borderRadius: '6px', padding: '2px 8px' },
  // a warning's measuring line ("Show where"): the dim chip, larger, in the warning colour, beside the line
  focus: { font: '700 13.5px ui-monospace, Menlo, Consolas, monospace', color: '#7a1f0a', background: 'rgba(255,250,245,.97)', border: '1.5px solid #d2401c', borderRadius: '7px', padding: '3px 9px', boxShadow: '0 1px 4px rgba(0,0,0,.18)' },
  sign: { font: '600 13px var(--font-ui, system-ui, sans-serif)', color: '#1d2420', background: 'rgba(255,250,245,.94)', border: '1px solid rgba(0,0,0,.12)', borderRadius: '999px', padding: '3px 10px' },
}

/** A box round a thing, drawn over everything. */
function outline(opacity: number): THREE.BoxHelper {
  const h = new THREE.BoxHelper(new THREE.Object3D(), 0xd98b2b)
  h.visible = false
  const m = h.material as THREE.Material
  m.depthTest = false
  m.transparent = opacity < 1
  m.opacity = opacity
  h.renderOrder = 10
  return h
}

// ---------- Item

function ItemView({ geo, plan, it: raw, mats, models, graph, groups, hidden, dirty }: {
  geo: Geometry
  /** The slice its builder reads: everything for stairs/storage/closet, else roof windows + options. */
  plan: Slice
  it: Item
  mats: SceneMats
  /** The scene's furniture model cache (plan 142). */
  models: SceneModels
  graph: Graph
  groups: Map<string, THREE.Object3D>
  hidden: boolean
  dirty: RefObject<boolean>
}) {
  const it = useJson(raw)
  const built = useMemo(() => buildItem(geo, plan, it, mats, models), [geo, plan, it, mats, models])
  useOwned(built, (b: Built) => disposeBuilt(b, mats.shared), dirty)
  useEffect(() => {
    groups.set(it.id, built.obj)
    const lights = built.lights ?? []
    lights.forEach((l) => graph.winLights.add(l))
    return () => {
      if (groups.get(it.id) === built.obj) groups.delete(it.id)
      lights.forEach((l) => graph.winLights.remove(l))
    }
  }, [built, groups, graph, it.id])
  built.obj.visible = !hidden
  return <primitive object={built.obj} />
}

// ---------- Scene content (inside the Canvas)

interface Drag {
  id: string
  dx: number
  dz: number
  sx: number
  sy: number
  armed: boolean
  last: string
}

function SceneContent(props: SceneProps & { layerRef: RefObject<HTMLDivElement | null>; apiRef: RefObject<SceneHandle | null> }) {
  const { plan, view, camera: camReq, highlights, shellToday = false, walking = false, ghost, layerRef, apiRef, labels } = props
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const getThree = useThree((s) => s.get)
  const today = shellToday
  const bedroom = useBedroom(props.bedroomPack, gl.capabilities.getMaxAnisotropy(), props.onBedroomPackError)

  // ----- geometry and the plan slices builders key on. Each slice is a
  // JSON-stable copy, so a builder reruns only when what it reads changes.
  const attic = useJson(plan.options.attic)
  const geo = useMemo(() => deriveGeometry(atticOf(attic)), [attic])
  const rplan = withFittedClosets(geo, plan) // fitted closets drawn at their fitted size
  const options = useJson(rplan.options)
  const materials = useJson(rplan.materials)
  const items = useJson(rplan.items)
  const skyItems = useJson(rplan.items.filter((i) => i.type === 'skylight'))
  const stairItems = useJson(rplan.items.filter((i) => i.type === 'stairs' || isUp(i)))
  const zoneItems = useJson(rplan.items.filter((i) => i.type === 'stairs' || i.type === 'wall' || isUp(i)))
  /** Everything: for builders that read other items (stairs, storage, closet). */
  const full = useMemo<Slice>(() => ({ items, options }), [items, options])
  /** Roof windows only: the slopes, plasterboard, and items that read only the options. */
  const skySlice = useMemo<Slice>(() => ({ items: skyItems, options }), [skyItems, options])
  /** Stairs only: openings in the floors, knee-wall eaves, the floor below, dims. */
  const stairSlice = useMemo<Slice>(() => ({ items: stairItems, options }), [stairItems, options])
  const zoneSlice = useMemo<Slice>(() => ({ items: zoneItems, options }), [zoneItems, options])
  const hlStable = useJson(highlights ?? null)
  const ghostStable = useJson(ghost ?? null)

  // ----- photo mode (plan 143). These effects come first so a plan, view or
  // measuring-step change ends the session (putting the scene back) before the
  // builders and lights below react to the change.
  const photo = useRef<PhotoState | null>(null)
  const photoMod = useRef<PhotoModule | null>(null)
  const photoEnd = useRef<(phase: 'off' | 'failed') => void>(() => {})
  useEffect(() => {
    photoEnd.current('off')
  }, [plan, view, hlStable, shellToday, bedroom])
  useEffect(() => {
    if (camReq) photoEnd.current('off')
  }, [camReq])

  // ----- long-lived objects
  const [graph] = useState(makeGraph)
  const dirty = useRef(true)
  const groups = useRef(new Map<string, THREE.Object3D>()).current
  const [boxOf] = useState(() => createItemBoxes(groups))
  const nice = view.quality === 'nice'
  // 2k textures only where they pay off: 'nice' quality on a fine pointer (desktop)
  const texRes: TexRes = nice && !coarsePointer() ? '2k' : '1k'
  const [mats] = useState(() => createMats(gl.capabilities.getMaxAnisotropy(), texRes))
  useEffect(() => () => mats.dispose(), [mats])
  useEffect(() => mats.setRes(texRes), [mats, texRes])
  useEffect(() => mats.apply(materials, bedroom), [mats, materials, bedroom])
  // furniture model templates live as long as the scene; items share their geometry and materials
  const [library] = useState(() => createModels(gl.capabilities.getMaxAnisotropy()))
  useEffect(() => () => library.dispose(), [library])
  const models = useMemo(() => ({ ...library, bedroom }), [library, bedroom])

  const [lights] = useState(() => {
    const hemi = new THREE.HemisphereLight('#e4edf7', '#a08c74', SUN_STYLE.morning.hemi)
    const sun = new THREE.DirectionalLight('#fff0dc', 3.2)
    sun.castShadow = true
    sun.shadow.bias = -0.0002
    sun.shadow.normalBias = 0.012
    sun.shadow.radius = 3
    Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 0.5, far: 40 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.camera.layers.enableAll() // cut-away surfaces still cast shadows
    return { hemi, sun }
  })
  // the real sun (plan 144): where it is for the house at the chosen Swedish date and time
  const site = useJson(plan.options.site)
  const year = useMemo(() => stockholmYear(), [])
  const realOn = view.sunMode === 'real'
  const real = useMemo(() => (realOn ? sunAt(year, view.sunDate, view.sunMinutes, site) : null), [realOn, year, view.sunDate, view.sunMinutes, site])
  const night = !realOn && view.sun === 'night'
  const darkSky = night || (!!real && real.altitude <= 0)
  const mood = useMemo(() => real ? realSunLook(real.altitude) : SUN_STYLE[view.sun], [real, view.sun])
  const solarOffset = useMemo(() => {
    if (real) return new THREE.Vector3(...sunVector(real.altitude, real.azimuth, site.ridgeBearing)).multiplyScalar(13.6)
    return new THREE.Vector3(...SUN_STYLE[view.sun].off).multiplyScalar(1.6)
  }, [real, site.ridgeBearing, view.sun])
  const patches = useMemo(() => nice && !darkSky && !today && mood.int > .2
    ? sunPatches(geo, full, solarOffset) : [], [nice, darkSky, today, mood, geo, full, solarOffset])
  const matchingRoom = useMemo(() => {
    if (!bedroom?.light || today || ghostStable) return false
    return bedroom.light.key === shellKey(full)
  }, [bedroom, today, ghostStable, full])
  const roomLight = matchingRoom && nice && (!darkSky || (night && bedroom?.decor)) ? bedroom?.light : undefined
  const print = useMemo(() => (
    matchingRoom && bedroom?.decor ? wallPrint(items, bedroom.decor.landscape) : null
  ), [matchingRoom, bedroom, items])
  const openings = useMemo(() => skyHolesOk(geo, skyItems), [geo, skyItems])
  const [glazing] = useState(createGlazing)
  useEffect(() => () => glazing.dispose(), [glazing])
  useEffect(() => {
    const { hemi, sun } = lights
    const c = new THREE.Vector3(geo.L / 2, 0, 0)
    sun.target.position.copy(c)
    sun.target.updateMatrixWorld()
    sun.position.copy(c).add(solarOffset)
    sun.intensity = mood.int
    sun.color.set(mood.color)
    sun.visible = mood.int > 0
    const fill = daylightFill(mood, darkSky ? 0 : openings.size)
    hemi.intensity = fill.hemi
    scene.environmentIntensity = fill.env
  }, [lights, scene, mood, darkSky, openings, geo.L, solarOffset])
  useEffect(() => {
    const { sun } = lights
    const sz = nice ? 2048 : 1024
    if (sun.shadow.mapSize.x !== sz) {
      sun.shadow.mapSize.set(sz, sz)
      if (sun.shadow.map) {
        sun.shadow.map.dispose()
        sun.shadow.map = null as unknown as THREE.WebGLRenderTarget
      }
    }
  }, [lights, nice])
  useEffect(() => () => {
    lights.sun.dispose()
    lights.hemi.dispose()
  }, [lights])

  // Cut-away surfaces sit on layer 1 so the camera does not see them, yet they
  // must still cast the sun's shadow (v41, on three 0.187, set
  // `sun.shadow.camera.layers.enableAll()` and its shadow pass honoured each
  // light's shadow-camera layers). three 0.185's shadow pass tests objects
  // against the *viewing* camera's layers, so render each light's shadow with
  // the viewing camera's layers set to that light's shadow-camera layers.
  useEffect(() => {
    const sm = gl.shadowMap
    const orig = sm.render
    sm.render = function (this: THREE.WebGLShadowMap, ls, sc, cam) {
      const mask = cam.layers.mask
      try {
        for (const l of ls) {
          cam.layers.mask = (l as THREE.Light & { shadow?: THREE.LightShadow }).shadow?.camera.layers.mask ?? mask
          orig.call(this, [l], sc, cam)
        }
      } finally {
        cam.layers.mask = mask
      }
    }
    return () => {
      sm.render = orig
    }
  }, [gl])

  // Keep the plan backdrop clear when orbiting outside the measured roof.
  const [windowSky] = useState(createWindowSky)
  const gradient = useMemo(() => skyTexture(darkSky), [darkSky])
  const warm = real ? real.altitude < Math.PI / 12 : view.sun === 'morning' || view.sun === 'evening'
  const skyLight = darkSky ? null : !real && view.sun === 'overcast' ? 'overcast' : warm ? 'warm' : 'day'
  const liveSky = liveSkyMode(texRes, gl.capabilities)
  // Preparation still draws live frames. Keep the float panorama selected
  // from the first of those frames until the tracer has stopped.
  const background = () => windowSky.at(geo, camera.position, skyLight, photo.current ? 'photo' : liveSky) ?? gradient
  useEffect(() => () => windowSky.dispose(), [windowSky])
  useEffect(() => () => {
    scene.background = null
    gradient.dispose()
  }, [scene, gradient])
  useEffect(() => {
    const env = roomEnvMap(gl)
    scene.environment = env.texture
    return () => {
      scene.environment = null
      env.dispose()
    }
  }, [gl, scene])

  // the evening lamps: warm point lights, only in the 'night' mood
  const lampItems = useJson(rplan.items.filter((i) => i.type === 'wall' || i.type === 'nightstand' || i.type === 'desk' || i.type === 'sofa'))
  const spots = useMemo(() => lampSpots(geo, lampItems, options.board, bedroom ? BEDROOM_LAMP : undefined), [geo, lampItems, options.board, bedroom])
  const lamps = useMemo(() => (night ? buildLamps(spots, nice) : null), [night, spots, nice])
  useEffect(() => () => lamps?.dispose(), [lamps])
  useEffect(() => glazing.invalidate(), [glazing, full, materials, models, mood, lamps, liveSky])
  // daylight through the windows (their area lights) is gone at night
  graph.winLights.visible = !darkSky

  // ----- shell builders
  const rafters = useMemo(() => buildRafters(geo, mats, options.board, today), [geo, mats, options.board, today])
  useOwned(rafters, (r) => Object.values(r).forEach((g) => disposeObject(g, mats.shared)), dirty)
  const west = useMemo(() => buildWestGable(geo, mats, labels), [geo, mats, labels])
  useOwned(west, (g) => disposeObject(g, mats.shared), dirty)
  const eastLabel = useMemo(() => buildEastLabel(geo, labels), [geo, labels])
  const east = useMemo(() => buildEast(geo, options.gable, mats), [geo, mats, options.gable])
  useOwned(east, (b) => disposeBuilt(b, mats.shared), dirty)
  useEffect(() => {
    const ls = east.lights ?? []
    ls.forEach((l) => graph.winLights.add(l))
    return () => ls.forEach((l) => graph.winLights.remove(l))
  }, [east, graph])
  // Reapply after either the sun moves or a window is rebuilt.
  useEffect(() => {
    const toSun = solarOffset.clone().normalize()
    let projectedArea = 0
    for (const light of graph.winLights.children) {
      if (light instanceof THREE.RectAreaLight) projectedArea += tuneWindowLight(light, toSun, mood)
    }
    lights.hemi.groundColor.copy(reflectedFloorLight(materials.floor, darkSky ? 0 : projectedArea, mood))
  }, [graph, solarOffset, mood, east, skySlice, lights, materials.floor, darkSky])
  const slopes = useMemo(() => buildSlopes(geo, skyItems, mats), [geo, mats, skyItems])
  useOwned(slopes, (s) => Object.values(s).forEach((m) => disposeObject(m, mats.shared)), dirty)
  const board = useMemo(() => buildBoard(geo, skySlice, mats, today), [geo, mats, skySlice, today])
  useOwned(board, (b) => Object.values(b).forEach((g) => disposeObject(g, mats.shared)), dirty)
  const knee = useMemo(() => buildKnee(geo, stairSlice, mats, today), [geo, mats, stairSlice, today])
  useOwned(knee, (g) => disposeObject(g, mats.shared), dirty)
  const floors = useMemo(() => buildFloors(geo, stairSlice, mats), [geo, mats, stairSlice])
  useOwned(floors, (f) => Object.values(f).forEach((m) => disposeObject(m, mats.shared)), dirty)
  const zones = useMemo(() => buildZones(geo, zoneSlice), [geo, zoneSlice])
  useOwned(zones, (m) => disposeObject(m, mats.shared), dirty)
  const below = useMemo(() => buildBelow(geo, stairSlice, mats), [geo, mats, stairSlice])
  useOwned(below, (b) => disposeBelow(b, mats.shared), dirty)
  // The hallway dimmer only touches the lamp's intensities, never the geometry.
  useEffect(() => applyHallwayLamp(below.root, view.belowLamp), [below, view.belowLamp])
  // Door swings: the floor-below leaves turn open in place; the sectors, arcs
  // and partition-door leaves are a small overlay built only while shown.
  const swingsOn = view.doorSwings && !walking && !today
  useEffect(() => applyDoorSwings(below.root, swingsOn), [below, swingsOn])
  const swings = useMemo(() => (swingsOn ? buildSwings(geo, full, mats) : null), [swingsOn, geo, full, mats])
  useOwned(swings, (s) => s && disposeObject(s.group, mats.shared), dirty)
  const dims = useMemo(() => (view.dims ? buildDims(geo, stairSlice, mats, labels) : null), [geo, mats, view.dims, stairSlice, labels])
  useOwned(dims, (d) => d && (disposeObject(d.attic, mats.shared), disposeObject(d.below, mats.shared)), dirty)
  const hl = useMemo(() => (hlStable ? buildHighlights(hlStable, rafters, mats, labels) : null), [hlStable, rafters, mats, labels])
  useOwned(hl, (g) => g && disposeObject(g, mats.shared), dirty)
  // a fix's preview: built from the fix's own plan, the real item hidden meanwhile
  const ghostBuilt = useMemo(() => (ghostStable && !today ? buildGhost(geo, full, ghostStable, mats) : null), [ghostStable, today, geo, full, mats])
  useOwned(ghostBuilt, (g) => g?.dispose(), dirty)
  const fadeId = ghostBuilt?.fadeId ?? null
  const contactItems = useJson(rplan.items.filter(castsFloorContact))
  const shellContacts = useMemo(
    () => roomLight ? roomContacts(geo, roomLight, contactItems, fadeId) : [],
    [geo, roomLight, contactItems, fadeId],
  )
  const contacts = useMemo(() => today ? null : floorContacts(geo, floors.floor, knee), [today, geo, floors, knee])
  useOwned(contacts, (c) => c?.dispose(), dirty)
  useEffect(() => contacts?.update(contactItems, fadeId), [contacts, contactItems, fadeId])
  const fixtures = useMemo(
    () => today ? null : bedsideFixtures(geo, options.board, lampItems, spots, night, fadeId, bedroom?.lamp, bedroom?.decor),
    [today, geo, options.board, lampItems, spots, night, fadeId, bedroom],
  )
  useOwned(fixtures, (g) => g && disposeObject(g, mats.shared), dirty)

  const lamplight = useMemo(
    () => lamps && fixtures && bedroom?.decor ? shadedDraw(lamps.group, fixtures) : null,
    [lamps, fixtures, bedroom],
  )

  // ----- selection helper
  const [helper] = useState(() => outline(1))
  /** Round what the mouse is over, fainter. */
  const [hoverHelper] = useState(() => outline(0.55))
  const hoverId = useRef<string | null>(null)
  useEffect(() => () => [helper, hoverHelper].forEach((h) => {
    h.geometry.dispose()
    ;(h.material as THREE.Material).dispose()
  }), [helper, hoverHelper])

  // ----- cut-away layers: surfaces the camera is outside of move to layer 1, hidden but still casting shadows
  const cuts = useMemo<CutLayer[]>(() => {
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
    const { L, HALF, H } = geo
    return [
      ...(['S', 'N', 'E', 'W'] as const).map((c) => ({
        g: below.cut[c],
        p: below.anchors[c],
        n: c === 'S' ? V(0, 0, 1) : c === 'N' ? V(0, 0, -1) : c === 'E' ? V(1, 0, 0) : V(-1, 0, 0),
        hidden: false,
      })),
      { g: graph.slope.S, p: V(0, 0, HALF), n: V(0, HALF, H).normalize(), hidden: false },
      { g: graph.slope.N, p: V(0, 0, -HALF), n: V(0, HALF, -H).normalize(), hidden: false },
      { g: graph.east, p: V(L, 0, 0), n: V(1, 0, 0), hidden: false },
      { g: graph.west, p: V(0, 0, 0), n: V(-1, 0, 0), hidden: false },
    ]
  }, [geo, below, graph])
  const cutsRef = useRef(cuts)
  useEffect(() => {
    cutsRef.current = cuts
  })

  // ----- latest values for the event handlers and the frame loop
  const live = useRef({ props, geo, rplan })
  useEffect(() => {
    live.current = { props, geo, rplan }
  })

  // ----- camera: presets, tween, OrbitControls, picking and dragging
  const ctl = useRef<{
    controls: OrbitControls | null
    tween: { p0: THREE.Vector3; t0: THREE.Vector3; p: THREE.Vector3; t: THREE.Vector3; start: number; dur: number; drift?: boolean; done?: () => void } | null
    hook: ((dt: number, camera: THREE.PerspectiveCamera) => void) | null
    orbit: boolean
    /** asked for by `setFov`; null = the scene's own */
    fov: number | null
    /** `k` eases to 1 while the picture makes room for a drawer */
    aside: { on: boolean; k: number }
  }>({ controls: null, tween: null, hook: null, orbit: true, fov: null, aside: { on: false, k: 0 } })

  useEffect(() => {
    const el = gl.domElement
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
    const hit = new THREE.Vector3()
    let drag: Drag | null = null
    let downAt: { x: number; y: number } | null = null
    const setNdc = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
    }
    const pick = (): string | null => {
      const hits = ray.intersectObjects([...groups.values()], true).filter((h) => !h.object.userData.overlay && isShown(h.object))
      for (const h of hits) {
        let ob: THREE.Object3D | null = h.object
        while (ob && !ob.userData.itemId) ob = ob.parent
        if (ob) return ob.userData.itemId as string
      }
      return null
    }
    // what the mouse is over: looked up once per frame at most, as it goes through every triangle
    let over: PointerEvent | null = null
    let frame = 0
    const cursor = (c: string) => { if (el.style.cursor !== c) el.style.cursor = c }
    const hover = (id: string | null) => {
      hoverId.current = id
      const it = id ? live.current.rplan.items.find((i) => i.id === id) : undefined
      cursor(!it ? '' : isMovable(it) && !live.current.props.view.locked ? 'grab' : 'pointer')
    }
    const lookUp = () => {
      frame = 0
      if (!over || drag) return
      const can = ctl.current.orbit && !ctl.current.hook && !photo.current && live.current.props.pickable !== false
      if (can) setNdc(over)
      hover(can ? pick() : null)
    }
    const leaveItem = () => {
      over = null
      hover(null)
    }
    const down = (e: PointerEvent) => {
      leaveItem()
      if (!ctl.current.orbit) return
      setNdc(e)
      downAt = { x: e.clientX, y: e.clientY }
      const id = pick()
      if (!id) return
      const { props: p, rplan: rp } = live.current
      const it = rp.items.find((i) => i.id === id)
      if (!it) return
      p.onSelect(id)
      // locked: the press selects and then orbits, like a press on empty space
      if (it.type === 'skylight' || p.view.locked) return
      if (ray.ray.intersectPlane(floorPlane, hit)) {
        const ix = 'x' in it ? it.x : 0
        const iz = 'z' in it ? it.z : 0
        drag = { id, dx: ix - hit.x, dz: iz - hit.z, sx: e.clientX, sy: e.clientY, armed: false, last: '' }
        if (ctl.current.controls) ctl.current.controls.enabled = false
        el.setPointerCapture(e.pointerId)
      }
    }
    const move = (e: PointerEvent) => {
      if (!drag) {
        if (e.pointerType !== 'mouse' || e.buttons) return
        over = e
        frame ||= requestAnimationFrame(lookUp)
        return
      }
      // a dead zone so a click or a shaky press (touch) selects without nudging the item
      if (!drag.armed) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return
        drag.armed = true
        cursor('grabbing')
      }
      setNdc(e)
      if (!ray.ray.intersectPlane(floorPlane, hit)) return
      const { geo: g, props: p, rplan: rp } = live.current
      const it = rp.items.find((i) => i.id === drag?.id)
      if (!it || !isMovable(it)) return // a closet is placed by its wall and side, not dragged
      const patch = dragTo(g, rp, it, hit.x + drag.dx, hit.z + drag.dz)
      const key = JSON.stringify(patch)
      if (key === drag.last) return
      drag.last = key
      p.onMoveItem(drag.id, patch)
    }
    const up = (e: PointerEvent) => {
      cursor('')
      if (drag) {
        const moved = drag.armed
        if (ctl.current.controls) ctl.current.controls.enabled = ctl.current.orbit
        drag = null
        if (moved) live.current.props.onDragEnd()
      } else if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 4) {
        setNdc(e)
        if (!pick()) live.current.props.onSelect(null)
      }
      downAt = null
    }
    const cancel = () => {
      cursor('')
      if (drag) {
        if (ctl.current.controls) ctl.current.controls.enabled = ctl.current.orbit
        const moved = drag.armed
        drag = null
        if (moved) live.current.props.onDragEnd()
      }
      downAt = null
    }
    // registered before OrbitControls so a press on an item stops the orbit before it starts
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', cancel)
    el.addEventListener('pointerleave', leaveItem)
    const controls = new OrbitControls(camera, el)
    controls.enableDamping = true
    controls.dampingFactor = 0.12
    controls.minDistance = 0.4
    controls.maxDistance = 28
    controls.maxPolarAngle = Math.PI * 0.62
    controls.enabled = ctl.current.orbit
    const c0 = cameraPresets(live.current.geo, live.current.rplan).overview
    camera.position.set(...c0.p)
    controls.target.set(...c0.t)
    controls.update()
    const c = ctl.current
    c.controls = controls
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', cancel)
      el.removeEventListener('pointerleave', leaveItem)
      cancelAnimationFrame(frame)
      controls.dispose()
      c.controls = null
    }
  }, [gl, camera, groups])

  const flyTo = (c: Camera, opts: FlyOptions = {}) => {
    const controls = ctl.current.controls
    const p = new THREE.Vector3(...c.p)
    const t = new THREE.Vector3(...c.t)
    if (!controls) return
    if (opts.instant || reducedMotion()) {
      ctl.current.tween = null
      camera.position.copy(p)
      controls.target.copy(t)
      controls.update()
      opts.onDone?.()
      return
    }
    ctl.current.tween = { p0: camera.position.clone(), t0: controls.target.clone(), p, t, start: performance.now(), dur: Math.max(1, opts.ms ?? 650), drift: opts.drift, done: opts.onDone }
  }
  const flyRef = useRef(flyTo)
  useEffect(() => {
    flyRef.current = flyTo
  })

  useEffect(() => {
    if (!camReq) return
    const { geo: g, rplan: rp, props: p } = live.current
    flyRef.current(cameraPresets(g, rp)[camReq], { onDone: () => p.onCameraDone?.() })
  }, [camReq])

  // ----- photo mode: start, end, save (the session itself is ./photo.ts)
  const endPhoto = (phase: 'off' | 'failed') => {
    const ph = photo.current
    if (!ph) return
    photo.current = null
    ph.session?.stop()
    ctl.current.orbit = ph.orbit
    if (ctl.current.controls) ctl.current.controls.enabled = ph.orbit
    if (layerRef.current) layerRef.current.style.visibility = ''
    dirty.current = true // re-apply the cut-away and the labels
    ph.opts.onPhase(phase)
  }
  const startPhoto = (opts: PhotoStartOptions) => {
    if (photo.current) return
    const settings = photoSettings(coarsePointer(), gl.getPixelRatio())
    const ph: PhotoState = { opts, session: null, orbit: ctl.current.orbit }
    photo.current = ph
    // land a camera flight now (its caller hears it ended), then hold the camera still
    const c = ctl.current
    const tw = c.tween
    if (tw) {
      c.tween = null
      camera.position.copy(tw.p)
      c.controls?.target.copy(tw.t)
      c.controls?.update()
      tw.done?.()
    }
    c.orbit = false
    if (c.controls) c.controls.enabled = false
    if (layerRef.current) layerRef.current.style.visibility = 'hidden'
    opts.onPhase('preparing')
    opts.onSamples(0, settings.maxSamples)
    const load: Promise<PhotoModule> = photoMod.current ? Promise.resolve(photoMod.current) : import('./photo')
    load
      .then(async (mod) => {
        photoMod.current = mod
        if (photo.current !== ph) return
        scene.background = background() // a camera flight may have landed inside the attic
        await mod.waitForArtwork([...models.artwork(), ...mats.artwork(), ...windowSky.artwork()])
        await twoFrames()
        if (photo.current !== ph) return
        ph.session = mod.startPhoto(gl, scene, camera, {
          settings,
          hide: [helper, hoverHelper, graph.dims, graph.walk],
          cutaway: cutsRef.current.filter((k) => k.hidden).map((k) => k.g),
          reducedMotion: reducedMotion(),
          onSamples: (n) => ph.opts.onSamples(n, settings.maxSamples),
          onDone: () => ph.opts.onPhase('done'),
        })
        ph.opts.onPhase('rendering')
      })
      .catch((e: unknown) => {
        console.error('Photo mode could not start', e)
        if (photo.current === ph) photoEnd.current('failed')
      })
  }
  const savePhoto = async () => {
    const session = photo.current?.session
    const mod = photoMod.current
    if (!session || !mod) throw new Error('No photo to save')
    const blob = await session.capture() // drawn and read in this same task, before the frame is presented
    mod.downloadBlob(blob, photoFileName(new Date()))
  }
  const photoFns = useRef({ startPhoto, endPhoto, savePhoto })
  useEffect(() => {
    photoFns.current = { startPhoto, endPhoto, savePhoto }
    photoEnd.current = endPhoto
  })
  // a press or wheel on the view (an attempt to move the camera) or the tab hidden ends photo mode
  useEffect(() => {
    const el = gl.domElement
    const leave = () => photoEnd.current('off')
    const onVis = () => {
      if (document.visibilityState === 'hidden') leave()
    }
    el.addEventListener('pointerdown', leave)
    el.addEventListener('wheel', leave, { passive: true })
    document.addEventListener('visibilitychange', onVis)
    return () => {
      el.removeEventListener('pointerdown', leave)
      el.removeEventListener('wheel', leave)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [gl])
  // one tracer per scene lifetime: freed with the scene
  useEffect(
    () => () => {
      photoEnd.current('off')
      photoMod.current?.disposePhoto(gl)
    },
    [gl],
  )

  useEffect(() => {
    apiRef.current = {
      getCamera: () => camera,
      getCanvas: () => gl.domElement,
      getPose: () => {
        const { controls, hook } = ctl.current
        return controls && !hook ? { p: camera.position.toArray(), t: controls.target.toArray() } : null
      },
      flyTo: (c, opts) => flyRef.current(c, opts),
      itemBox: (id) => {
        const box = boxOf(id)
        return box && { min: box.min.toArray(), max: box.max.toArray() }
      },
      itemScreenBox: (id) => {
        const box = boxOf(id)
        const { width, height } = getThree().size
        return box && screenBox(box, camera, width, height)
      },
      setAside: (on) => {
        ctl.current.aside.on = on
      },
      setFov: (fov) => {
        ctl.current.fov = fov
      },
      snapshot: (pose, target) => snapshotRef.current(pose, target),
      floorAt: (x, y) => {
        const r = gl.domElement.getBoundingClientRect()
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null
        const ray = new THREE.Raycaster()
        ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera)
        const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
        return hit && { x: hit.x, z: hit.z }
      },
      setOrbitEnabled: (on) => {
        ctl.current.orbit = on
        if (ctl.current.controls) ctl.current.controls.enabled = on
      },
      setFrameHook: (fn) => {
        ctl.current.hook = fn
        if (fn) ctl.current.tween = null
      },
      startPhoto: (o) => photoFns.current.startPhoto(o),
      stopPhoto: () => photoFns.current.endPhoto('off'),
      savePhoto: () => photoFns.current.savePhoto(),
    }
    return () => {
      apiRef.current = null
    }
  }, [apiRef, camera, gl, boxOf, getThree])

  // ----- post-processing, 'nice' quality only
  const composerRef = useRef<EffectComposer | null>(null)
  const daylight = useRef<ReturnType<typeof daylightPass> | null>(null)
  const bloom = useRef<UnrealBloomPass | null>(null)
  useEffect(() => {
    if (!nice) return
    const composer = new EffectComposer(gl)
    const gtao = new GTAOPass(scene, camera, 16, 16)
    // The west gable and single-plane walls are seen from their back inside.
    // The normal/depth override must keep both sides just like their materials,
    // or contact shadows and light shafts stop at the sky behind them.
    gtao.normalMaterial.side = THREE.DoubleSide
    // Keep occlusion local to folds and joints. The depth cutoff stops
    // foreground pillows from shading the wall across an empty gap.
    gtao.updateGtaoMaterial({ radius: 0.28, distanceExponent: 1.45, thickness: 0.18, scale: 1.2, samples: 20 })
    gtao.updatePdMaterial({ radius: 7, lumaPhi: 4, depthPhi: 0.04, normalPhi: 3, samples: 24 })
    gtao.blendIntensity = 0.68
    daylight.current = daylightPass(camera, lights.sun, gtao.depthTexture, gtao.normalTexture)
    bloom.current = new UnrealBloomPass(new THREE.Vector2(256, 256), BLOOM.strength, BLOOM.radius, BLOOM.threshold)
    composer.addPass(new RenderPass(scene, camera))
    composer.addPass(gtao)
    composer.addPass(daylight.current.pass)
    composer.addPass(bloom.current)
    // The offscreen scene loses the canvas's MSAA. FXAA detects visible
    // contrast in sRGB, so run it after tone mapping and colour conversion.
    composer.addPass(new OutputPass())
    composer.addPass(edgeSmoothing())
    composerRef.current = composer
    return () => {
      daylight.current = null
      bloom.current = null
      composerRef.current = null
      composer.passes.forEach((p) => p.dispose())
      composer.dispose()
    }
  }, [gl, scene, camera, lights, nice])
  useEffect(() => {
    const c = composerRef.current
    if (!c) return
    c.setPixelRatio(dpr)
    c.setSize(size.width, size.height)
  }, [size.width, size.height, dpr, nice])

  // ----- labels: page elements pinned to 3D points, crisp and untouched by the shading pass
  const labelEls = useRef(new Map<THREE.Object3D, HTMLSpanElement>())
  useEffect(() => {
    const els = labelEls.current
    return () => {
      els.forEach((el) => el.remove())
      els.clear()
    }
  }, [])
  const syncLabels = () => {
    const layer = layerRef.current
    if (!layer) return
    const seen = new Set<THREE.Object3D>()
    scene.traverse((ob) => {
      const d = ob.userData.label as LabelData | undefined
      if (!d) return
      seen.add(ob)
      if (labelEls.current.has(ob)) return
      const el = document.createElement('span')
      el.textContent = d.text
      el.dataset.kind = d.kind
      Object.assign(el.style, { position: 'absolute', left: '0', top: '0', whiteSpace: 'nowrap', display: 'none' }, LABEL_STYLE[d.kind])
      layer.appendChild(el)
      labelEls.current.set(ob, el)
    })
    labelEls.current.forEach((el, ob) => {
      if (!seen.has(ob)) {
        el.remove()
        labelEls.current.delete(ob)
      }
    })
  }

  // ----- the light and tone every picture of the plan is drawn with
  const drawLit = (draw: () => void) => {
    if (lamplight && !photo.current) lamplight(draw)
    else drawInteractive(gl, scene, lights.sun, darkSky, graph.winLights.children, scene.background !== gradient,
      draw, { sash: mats.M.sash, sky: mood.env, soft: !!roomLight })
  }

  // ----- small pictures from other poses: drawn between two frames, which find the scene as they left it
  const snapshots = useRef<ReturnType<typeof createSnapshots> | null>(null)
  useEffect(() => () => {
    snapshots.current?.dispose()
    snapshots.current = null
  }, [gl])
  const snapshot = (pose: Camera, target: HTMLCanvasElement) => {
    const ctx = target.getContext('2d')
    if (!ctx || !target.width || !target.height) return false
    if (walking || photo.current || gl.getContext().isContextLost()) return false
    const shots = (snapshots.current ??= createSnapshots(gl))
    shots.aim(pose, target.width, target.height)
    const eye = shots.camera.position
    // a previewed fix shows a ghost instead of the item: the plan itself still has the item
    const faded = fadeId ? groups.get(fadeId) : undefined
    const extras = [helper, hoverHelper, graph.dims, graph.walk, ghostBuilt?.group].filter((o) => o?.visible)
    const { background: sky } = scene
    const { autoUpdate, needsUpdate } = gl.shadowMap
    try {
      extras.forEach((o) => o!.visible = false)
      if (faded) faded.visible = true
      cuts.forEach((cut) => putOnLayer(cut, view.cutaway && isOutside(cut, eye)))
      scene.background = windowSky.loaded(geo, eye, skyLight) ?? gradient
      // no light has moved: the last frame's shadows still hold unless something was rebuilt since
      if (!dirty.current) gl.shadowMap.autoUpdate = gl.shadowMap.needsUpdate = false
      drawLit(() => shots.draw(scene, nice))
      shots.copyTo(ctx)
      return true
    } finally {
      extras.forEach((o) => o!.visible = true)
      if (faded) faded.visible = false
      cuts.forEach((cut) => putOnLayer(cut, cut.hidden))
      scene.background = sky
      Object.assign(gl.shadowMap, { autoUpdate, needsUpdate })
    }
  }
  const snapshotRef = useRef(snapshot)
  useEffect(() => {
    snapshotRef.current = snapshot
  })

  // ----- the lens: `setFov` and `setAside`, on top of whatever moves the camera
  const aimLens = (dt: number, { width, height }: { width: number; height: number }) => {
    const { hook, fov: asked, aside } = ctl.current
    // walk mode has its own angle, and it and a photo use the whole window
    const taken = !!hook || !!photo.current
    const want = aside.on && !taken ? 1 : 0
    const fov = taken ? camera.fov : asked ?? OWN_FOV
    const moved = aside.k !== want
    if (moved) aside.k = taken || reducedMotion() ? want : stepAside(aside.k, want, dt)
    const resized = aside.k > 0 && (camera.view?.fullWidth !== width || camera.view.fullHeight !== height)
    if (!moved && !resized && camera.fov === fov) return
    camera.fov = fov
    aimAside(camera, aside.k, width, height)
    if (ctl.current.controls) ctl.current.controls.panSpeed = 1 / camera.zoom // a pan still follows the pointer
  }

  // ----- frame loop (priority 1: this callback renders)
  const v = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ size: now }, delta) => {
    const c = ctl.current
    const dt = Math.min(0.05, delta)
    // photo mode: the tracer draws; while it prepares, the camera holds still
    const ph = photo.current
    if (ph?.session) {
      ph.session.frame()
      return
    }
    if (!ph && c.hook) c.hook(dt, camera)
    else if (!ph) {
      const tw = c.tween
      if (tw) {
        const kk = Math.min(1, (performance.now() - tw.start) / tw.dur)
        const e = easeFlight(kk, tw.drift)
        camera.position.lerpVectors(tw.p0, tw.p, e)
        c.controls?.target.lerpVectors(tw.t0, tw.t, e)
        if (kk >= 1) {
          c.tween = null
          tw.done?.()
        }
      }
      c.controls?.update()
    }
    aimLens(dt, now)
    const { props: p } = live.current
    const force = dirty.current
    if (force) {
      dirty.current = false
      syncLabels()
    }
    scene.background = background()
    cuts.forEach((cut) => {
      const hide = p.view.cutaway && isOutside(cut, camera.position)
      if (hide !== cut.hidden || force) {
        cut.hidden = hide
        putOnLayer(cut, hide)
      }
    })
    zones.visible = p.view.zones
    graph.rafterGroup.visible = rafters.S.visible = rafters.N.visible = p.view.rafters
    const sel = p.selectedId ? groups.get(p.selectedId) : undefined
    // the selection box would compete with a warning's highlight: hidden while one is shown
    if (sel && sel.visible && !isFocus(p.highlights)) {
      helper.setFromObject(sel)
      helper.visible = true
    } else helper.visible = false
    const under = hoverId.current && hoverId.current !== p.selectedId && p.pickable !== false ? groups.get(hoverId.current) : undefined
    hoverHelper.visible = !!under?.visible
    if (under?.visible) hoverHelper.setFromObject(under)
    if (dims) {
      dims.attic.visible = !p.highlights && camera.position.y >= 0
      dims.below.visible = !p.highlights && camera.position.y < 0
    }
    // The downstairs dimmer stays independent of the attic's roof windows.
    syncHallwayEnv(below.dimMats, scene.environment, ENV_INTENSITY * mood.env, p.view.belowLamp)
    const composer = composerRef.current
    const renderFrame = () => {
      if (p.view.quality === 'nice' && composer) {
        if (bloom.current) bloom.current.enabled = darkSky
        const render = () => composer.render(dt)
        const draw = liveSky === 'high' && !ph && !today && !ghostStable
          ? () => glazing.draw(gl, scene, camera, geo, openings, groups, render)
          : render
        const sky = daylight.current
        const field = night && ph ? undefined : roomLight
        if (sky?.update(live.current.geo, patches, materials.floor, field, graph.winLights.children, shellContacts,
          realOn ? null : fixtures, night)) {
          sky.withSkyFill(lights.hemi, draw)
        } else draw()
      } else gl.render(scene, camera)
    }
    drawLit(renderFrame)
    // place the labels: hidden with their group, or behind the camera
    const layer = layerRef.current
    if (layer) {
      const w = layer.clientWidth
      const h = layer.clientHeight
      labelEls.current.forEach((el, ob) => {
        let vis = true
        for (let q: THREE.Object3D | null = ob; q && vis; q = q.parent) vis = q.visible
        if (vis) {
          ob.getWorldPosition(v).project(camera)
          vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1
        }
        if (!vis) {
          if (el.style.display !== 'none') el.style.display = 'none'
          return
        }
        el.style.display = ''
        let px = ((v.x + 1) / 2) * w
        let py = ((1 - v.y) / 2) * h
        // Name signs ("Väster · mot bostaden") describe a whole side, not a point
        // on a line, so keep them inside the canvas instead of cut at its edge.
        // Dimension labels stay on their line (a moved one would mislabel it).
        if (el.dataset.kind === 'sign') {
          const hw = el.offsetWidth / 2 + 4
          const hh = el.offsetHeight / 2 + 4
          px = Math.min(Math.max(px, hw), Math.max(hw, w - hw))
          py = Math.min(Math.max(py, hh), Math.max(hh, h - hh))
        }
        // a warning's label sits just beside its line's midpoint, not on top of the line: to
        // the right, else the left, and kept inside the view (on a phone it may then cover the line)
        if (el.dataset.kind === 'focus') {
          const lw = el.offsetWidth
          let x = px + 12 + lw <= w - 4 ? px + 12 : px - 12 - lw
          x = Math.min(Math.max(x, 4), Math.max(4, w - 4 - lw))
          el.style.transform = `translate(${x.toFixed(1)}px,${py.toFixed(1)}px) translate(0,-50%)`
        } else el.style.transform = `translate(${px.toFixed(1)}px,${py.toFixed(1)}px) translate(-50%,-50%)`
      })
    }
  }, 1)

  // ----- the scene graph
  // Keep the roof windows on the stable model cache. Loading the bedroom
  // would otherwise rebuild their lights after the sun has been applied.
  const skyIn = (side: 'S' | 'N'): ReactNode =>
    items
      .filter((i) => i.type === 'skylight' && i.slope === side)
      .map((it) => <ItemView key={it.id} geo={geo} plan={skySlice} it={it} mats={mats} models={library} graph={graph} groups={groups} hidden={today || it.id === fadeId} dirty={dirty} />)
  graph.below.visible = rplan.options.below.show
  return (
    <>
      <primitive object={lights.hemi} />
      <primitive object={lights.sun} />
      <primitive object={lights.sun.target} />
      <primitive object={graph.winLights} />
      {lamps && <primitive object={lamps.group} />}
      {fixtures && <primitive object={fixtures} />}
      <primitive object={helper} />
      <primitive object={hoverHelper} />
      <primitive object={graph.shell}>
        <primitive object={graph.slope.S}>
          <primitive object={slopes.S} />
          <primitive object={rafters.S} />
          <primitive object={board.S} />
          {skyIn('S')}
        </primitive>
        <primitive object={graph.slope.N}>
          <primitive object={slopes.N} />
          <primitive object={rafters.N} />
          <primitive object={board.N} />
          {skyIn('N')}
        </primitive>
        <primitive object={graph.east}>
          <primitive object={east.obj} />
        </primitive>
        <primitive object={graph.west}>
          <primitive object={west} />
          {print && <primitive object={print} />}
        </primitive>
        <primitive object={graph.rafterGroup}>
          <primitive object={board.ridge} />
        </primitive>
        <primitive object={knee} />
        <primitive object={floors.floor} />
        {contacts && <primitive object={contacts.group} />}
        <primitive object={floors.edge} />
        <primitive object={zones} />
        <primitive object={eastLabel} />
      </primitive>
      <primitive object={graph.below}>
        <primitive object={below.root} />
        <primitive object={floors.ceil} />
      </primitive>
      <primitive object={graph.items}>
        {items
          .filter((i) => i.type !== 'skylight')
          .map((it) => (
            <ItemView
              key={it.id}
              geo={geo}
              plan={it.type === 'curved' || it.type === 'spiral' || it.type === 'storage' || it.type === 'closet' ? full : skySlice}
              it={it}
              mats={mats}
              models={models}
              graph={graph}
              groups={groups}
              hidden={today || it.id === fadeId}
              dirty={dirty}
            />
          ))}
      </primitive>
      <primitive object={graph.dims}>
        {dims && <primitive object={dims.attic} />}
        {dims && <primitive object={dims.below} />}
      </primitive>
      <primitive object={graph.walk}>{hl && <primitive object={hl} />}</primitive>
      {swings && <primitive object={swings.group} />}
      {ghostBuilt && <primitive object={ghostBuilt.group} />}
    </>
  )
}
