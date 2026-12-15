import { ACESFilmicToneMapping, DataTexture, DepthTexture, DirectionalLight, FloatType, LessEqualCompare, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, RectAreaLight, Scene, Texture, Vector3, WebGLRenderTarget } from 'three'
import { expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { daylightPass, drawInteractive, roofWindowLight } from './daylight'
import { SKY_RANGE } from './windowSky'
import { reflectedFloorLight, tuneWindowLight } from './lighting'
import { daylightFill, ENV_INTENSITY, realSunLook, SUN_STYLE } from './materials'

it('preserves daylight highlights and keeps the sun penumbra consistent between Fast and High', () => {
  expect.assertions(8)
  const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1.1 }
  const scene = new Scene()
  const sun = new DirectionalLight()
  scene.environmentIntensity = .2
  for (const size of [1024, 2048]) {
    sun.shadow.mapSize.set(size, size)
    drawInteractive(gl, scene, sun, false, [], false, () => {
      expect(gl.toneMapping).toBe(ACESFilmicToneMapping)
      expect(scene.environmentIntensity).toBeLessThan(.2)
      expect(sun.shadow.radius * 14 / size).toBeCloseTo(.014, 3)
    })
    expect(scene.environmentIntensity).toBe(.2)
  }
})

it('lights from the pane in daylight and restores the opening even after an interrupted frame', () => {
  const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1.1 }
  const scene = new Scene()
  const sun = new DirectionalLight()
  const opening = new Vector3(1, 1, 1)
  const pane = new Vector3(1, 1.3, 1.35)
  const roof = roofWindowLight(.78, 1.18, .06, opening, pane)
  const gable = new RectAreaLight()
  scene.environment = new Texture()
  const sash = new MeshStandardMaterial()
  const frame = { sash, sky: 1 }
  const windows = [roof, gable]
  const state = () => [
    gl.toneMapping, gl.toneMappingExposure, scene.environmentIntensity, scene.backgroundIntensity, sun.shadow.radius,
    roof.position.clone(), roof.width, roof.height, sash.envMap, sash.envMapIntensity,
  ]
  const initial = state()
  expect(() => drawInteractive(gl, scene, sun, false, windows, true, () => {
    expect(roof.position).toEqual(pane)
    expect(roof.width).toBeCloseTo(.66)
    expect(roof.height).toBeCloseTo(1.06)
    expect(gable.position).toEqual(new Vector3())
    expect(scene.backgroundIntensity).toBeGreaterThan(1)
    expect(sash.envMap).toBe(scene.environment)
    expect(sash.envMapIntensity).toBeGreaterThan(scene.environmentIntensity)
    throw Error('interrupted')
  }, frame)).toThrow('interrupted')
  expect(state()).toEqual(initial)
  drawInteractive(gl, scene, sun, true, windows, false, () => expect(state()).toEqual(initial), frame)
})

it('softens peak sun only during the interactive Studio draw and leaves low sun warm', () => {
  const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1.1 }
  const scene = new Scene()
  const sun = new DirectionalLight()
  const sash = new MeshStandardMaterial()
  function duringDraw(intensity: number, soft = true, dark = false) {
    sun.intensity = intensity
    let direct = 0
    drawInteractive(gl, scene, sun, dark, [], false, () => {
      direct = sun.intensity
    }, { sash, sky: 1, soft })
    expect(sun.intensity).toBe(intensity)
    return direct
  }
  const { evening, morning, midday, night, overcast } = SUN_STYLE
  const peak = duringDraw(midday.int)
  expect(peak).toBeLessThan(midday.int * .6)
  expect(peak).toBeGreaterThan(duringDraw(morning.int))
  expect(duringDraw(evening.int)).toBeCloseTo(evening.int * .72)
  expect(duringDraw(midday.int, false)).toBe(midday.int)
  expect(duringDraw(night.int, true, true)).toBe(night.int)
  expect(duringDraw(overcast.int)).toBe(0)
})

it('restores sky range only on byte panoramas and leaves the photo exposure alone', () => {
  const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1.1 }
  const scene = new Scene()
  const sun = new DirectionalLight()
  scene.background = new DataTexture()
  drawInteractive(gl, scene, sun, false, [], true, () => {
    expect(scene.backgroundIntensity).toBeCloseTo(1.45 * SKY_RANGE)
  })
  expect(scene.backgroundIntensity).toBe(1)
  scene.background.type = FloatType
  drawInteractive(gl, scene, sun, false, [], true, () => {
    expect(scene.backgroundIntensity).toBeCloseTo(1.45)
  })
  expect(scene.backgroundIntensity).toBe(1)
})

it('only scatters daylight inside the measured roof with an active shadow map', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  const camera = new PerspectiveCamera()
  const sun = new DirectionalLight()
  camera.position.set(1, 1.6, 0)
  const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4))
  update(geo)
  expect(pass.enabled).toBe(false)
  const depth = new DepthTexture(4, 4)
  depth.compareFunction = LessEqualCompare
  sun.shadow.map = new WebGLRenderTarget(4, 4, { depthTexture: depth })
  update(geo)
  expect(pass.enabled).toBe(true)
  expect(pass.uniforms.sunMap.value).toBe(depth)
  camera.position.z = 1
  update(geo)
  expect(pass.enabled).toBe(false)
  update(deriveGeometry({ ...ATTIC_DEF, ridge: 3.5 }))
  expect(pass.enabled).toBe(true)
  camera.position.y = -1
  update(geo)
  expect(pass.enabled).toBe(false)
  camera.position.set(1, 1.6, 0)
  sun.intensity = 0
  update(geo)
  expect(pass.enabled).toBe(false)
  pass.dispose()
  sun.shadow.dispose()
})

it('trades uniform fill for directional window light without blacking out closed rooms', () => {
  const midday = SUN_STYLE.midday
  expect(daylightFill(midday, 0)).toEqual({ env: ENV_INTENSITY, hemi: midday.hemi })
  const one = daylightFill(midday, 1)
  const many = daylightFill(midday, 3)
  expect(one.env).toBeLessThan(ENV_INTENSITY)
  expect(one.hemi).toBeLessThan(midday.hemi)
  expect(many.env).toBeLessThan(one.env)
  expect(many.hemi).toBeLessThan(one.hemi)
  expect(many.env).toBeGreaterThan(0)
  expect(many.hemi).toBeGreaterThan(0)
  expect(daylightFill(midday, 10)).toEqual(many)
  expect(daylightFill(realSunLook(Math.PI / 3), 3)).toEqual(many)
  expect(daylightFill(SUN_STYLE.overcast, 3).env).toBeGreaterThan(many.env)
})

it('moves warm fill between roof slopes as the sun moves and restores neutral overcast light', () => {
  const roof = new RectAreaLight()
  roof.lookAt(0, -1, -1)
  const toward = new Vector3(0, 1, 1).normalize()
  const away = new Vector3(0, 1, -1).normalize()
  tuneWindowLight(roof, toward, SUN_STYLE.midday)
  const sunny = roof.intensity
  expect(sunny).toBeGreaterThan(7)
  expect(roof.color.r).toBeGreaterThan(roof.color.b)
  // White paint still reflects diffuse sky on the sunny slope at noon.
  expect(roof.color.b / roof.color.r).toBeGreaterThan(.8)
  tuneWindowLight(roof, toward, SUN_STYLE.evening)
  expect(roof.color.b / roof.color.r).toBeLessThan(.8)
  tuneWindowLight(roof, away, SUN_STYLE.midday)
  expect(roof.intensity).toBeLessThan(7)
  expect(roof.color.r).toBeLessThan(roof.color.b)
  tuneWindowLight(roof, toward, SUN_STYLE.midday)
  expect(roof.intensity).toBe(sunny)
  tuneWindowLight(roof, toward, SUN_STYLE.overcast)
  expect(roof.intensity).toBe(7)
  expect(roof.color.getHexString()).toBe('e3edf8')
})

it('preserves the vertical gable window output and evening glow', () => {
  const gable = new RectAreaLight('#e3edf8', 5.5)
  gable.lookAt(-1, 0, 0)
  tuneWindowLight(gable, new Vector3(1, 0, 0), SUN_STYLE.evening)
  expect(gable.intensity).toBe(5.5)
  expect(gable.color.getHexString()).toBe('ffc58c')
})

it('reflects sun through the roof according to exposed area and the selected finish', () => {
  const roof = new RectAreaLight('#fff', 7, .8, 1.25)
  const toward = new Vector3(0, 1, 1).normalize()
  roof.lookAt(toward.clone().negate())
  const sun = SUN_STYLE.midday
  expect(tuneWindowLight(roof, toward, sun)).toBeCloseTo(1)
  expect(tuneWindowLight(roof, toward.clone().negate(), sun)).toBe(0)
  const base = reflectedFloorLight('whiteoak', 0, sun)
  expect(base.getHexString()).toBe('a08c74')
  expect(reflectedFloorLight('whiteoak', 2, SUN_STYLE.overcast)).toEqual(base)
  const light = reflectedFloorLight('whiteoak', 1, sun)
  expect(light.r).toBeGreaterThan(reflectedFloorLight('smoked', 1, sun).r)
  expect(light.r).toBeGreaterThan(light.b)
  expect(reflectedFloorLight('whiteoak', 3, sun)).toEqual(reflectedFloorLight('whiteoak', 2, sun))
})
