import { Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, Vector3, WebGLRenderTarget, type WebGLShadowMap } from 'three'
import { expect, it, vi } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { examplePlan, type SkylightItem } from '../../../lib/husplanen/plan'
import { createGlazing, framePane } from './glazing'
import { buildSkylight } from './itemsScene'
import type { SceneMats } from './materials'

const geo = deriveGeometry(ATTIC_DEF)
const original = new MeshStandardMaterial()
const mats = { M: { lining: original, sash: original, glass: original } } as unknown as SceneMats

function windowView(slope: SkylightItem['slope']) {
  const item: SkylightItem = { type: 'skylight', id: 's', slope, bay: 1, size: '78×118', bottom: 1.1 }
  const { obj } = buildSkylight(geo, { items: [item], options: examplePlan().options }, item, mats)
  const pane = obj.children.find(c => c.userData.glass) as Mesh<PlaneGeometry>
  const camera = new PerspectiveCamera(48)
  const center = pane.getWorldPosition(new Vector3())
  camera.position.set(center.x + .3, .8, 0)
  camera.lookAt(center)
  return { pane, camera, center, groups: new Map([[item.id, obj]]) }
}

it.each(['N', 'S'] as const)('frames the mirrored eye through the %s pane with the roof clipped', slope => {
  const { camera, pane } = windowView(slope)
  const mirror = new PerspectiveCamera()
  framePane(mirror, pane, camera.position)
  const local = pane.worldToLocal(camera.position.clone())
  local.z *= -1
  expect(pane.localToWorld(local).distanceTo(mirror.position)).toBeLessThan(1e-6)
  const { width, height } = pane.geometry.parameters
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const point = pane.localToWorld(new Vector3(x * width / 2, y * height / 2, 0)).project(mirror)
    expect(point.x).toBeCloseTo(-x)
    expect(point.y).toBeCloseTo(y)
    expect(point.z).toBeLessThan(-1)
  }
  expect(pane.localToWorld(new Vector3(0, 0, .01)).project(mirror).z).toBeGreaterThan(-1)
})

function setup() {
  const { pane, camera, center, groups } = windowView('S')
  const scene = new Scene()
  scene.add(groups.get('s')!)
  const gl = {
    shadowMap: { autoUpdate: true, needsUpdate: true } as WebGLShadowMap,
    setRenderTarget: vi.fn<(target: WebGLRenderTarget | null) => void>(),
    getRenderTarget: () => null,
    render: vi.fn(),
  }
  const glazing = createGlazing()
  const draw = (render = () => {}) => glazing.draw(gl, scene, camera, geo, new Set(['s']), groups, render)
  return { pane, camera, center, gl, glazing, draw }
}

it('reuses the reflection when turning, updates on movement and skips offscreen, hidden and outside views', () => {
  const { pane, camera, center, gl, glazing, draw } = setup()
  gl.render.mockImplementation(() => {
    expect(pane.material).toBe(original)
    // The first night frame needs the new lamp's shadow map.
    expect(gl.shadowMap.autoUpdate).toBe(true)
    expect(gl.shadowMap.needsUpdate).toBe(true)
  })
  draw(() => {
    expect(pane.material).toBeInstanceOf(ShaderMaterial)
    expect(gl.shadowMap.autoUpdate).toBe(false)
    expect(gl.shadowMap.needsUpdate).toBe(false)
  })
  expect(gl.shadowMap.autoUpdate).toBe(true)
  camera.lookAt(center.clone().addScalar(.02))
  draw(() => expect(gl.shadowMap.autoUpdate).toBe(true))
  expect(gl.render).toHaveBeenCalledOnce()
  camera.position.x += .2
  draw()
  expect(gl.render).toHaveBeenCalledTimes(2)
  glazing.invalidate()
  draw()
  expect(gl.render).toHaveBeenCalledTimes(3)
  glazing.invalidate()
  camera.lookAt(0, 0, -3)
  draw()
  camera.lookAt(center)
  pane.visible = false
  draw()
  pane.visible = true
  camera.position.y = geo.H + 1
  camera.lookAt(center)
  draw()
  expect(gl.render).toHaveBeenCalledTimes(3)
  const dispose = vi.spyOn(gl.setRenderTarget.mock.calls[0][0]!, 'dispose')
  glazing.dispose()
  expect(dispose).toHaveBeenCalledOnce()
})

it('restores shadows, render target and the original glass even after an interrupted frame', () => {
  const { pane, gl, glazing, draw } = setup()
  const fail = () => { throw new Error('interrupted') }
  gl.render.mockImplementationOnce(fail)
  expect(() => draw()).toThrow('interrupted')
  expect(gl.setRenderTarget).toHaveBeenLastCalledWith(null)
  expect(gl.shadowMap).toEqual({ autoUpdate: true, needsUpdate: true })
  expect(() => draw(fail)).toThrow('interrupted')
  expect(gl.shadowMap).toEqual({ autoUpdate: true, needsUpdate: true })
  expect(pane.material).toBe(original)
  glazing.dispose()
})
