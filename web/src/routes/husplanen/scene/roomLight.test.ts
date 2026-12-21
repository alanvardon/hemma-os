import { DepthTexture, DirectionalLight, Group, LessEqualCompare, LinearFilter, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, RectAreaLight, Scene, Texture, Vector3, Vector4, WebGLRenderTarget } from 'three'
import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, boardSpan, deriveGeometry, slopePoint } from '../../../lib/husplanen/attic'
import { examplePlan, type BedItem, type FurnitureItem } from '../../../lib/husplanen/plan'
import { BEDROOM_LAMP, lampSpots } from '../../../lib/husplanen/lamps'
import { bedsideFixtures } from './bedside'
import { wallPrint } from './bedroom'
import { daylightPass, drawInteractive, roofWindowLight } from './daylight'
import { MAX_CONTACTS, readRoomLight, roomContacts, shellKey } from './roomLight'

describe('baked daylight', () => {
  it('tracks the architecture independently of movable furniture and item IDs', () => {
    const plan = examplePlan()
    const original = shellKey(plan)
    const reordered = plan.items.slice().reverse().map(it => ({ ...it, id: 'other-' + it.id }))
    expect(shellKey({ ...plan, items: reordered })).toBe(original)
    expect(shellKey({ ...plan, items: plan.items.filter(it => it.type !== 'bed') })).toBe(original)
    for (const type of ['wall', 'skylight']) {
      expect(shellKey({ ...plan, items: plan.items.filter(it => it.type !== type) })).not.toBe(original)
    }
    const { options } = plan
    expect(shellKey({ ...plan, options: { ...options, attic: { ...options.attic, ridge: 3 } } })).not.toBe(original)
    const knee = { ...options.knee, S: [...options.knee.S, 1] }
    expect(shellKey({ ...plan, options: { ...options, knee } })).not.toBe(original)
    expect(shellKey({ ...plan, options: { ...options, board: [...options.board, 90] } })).not.toBe(original)
  })

  it('reads six linear volumes and releases the shadow sampler on an overcast frame', () => {
    expect(readRoomLight(undefined)).toBeUndefined()
    const meta = { key: 'example', bounds: [.1, 4, 1, 2], rgba: 'AA==' }
    expect(() => readRoomLight(meta)).toThrow()
    const field = readRoomLight({ ...meta, rgba: btoa('A'.repeat(21 * 11 * 15 * 6 * 4)) })!
    expect(field.texture.image).toMatchObject({ width: 21, height: 11, depth: 90 })
    expect(field.texture.minFilter).toBe(LinearFilter)
    const camera = new PerspectiveCamera()
    camera.position.set(1, 1.6, 0)
    const geo = deriveGeometry(ATTIC_DEF)
    const sun = new DirectionalLight()
    const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4), new Texture())
    update(geo, [], 'oak', field)
    expect(pass.enabled).toBe(true)
    expect(pass.material.defines).toMatchObject({ DIRECT_SUN: 0, ROOM_LIGHT: 1 })
    expect(pass.uniforms.probeVolume.value).toBe(field.texture)
    const depth = new DepthTexture(4, 4)
    depth.compareFunction = LessEqualCompare
    sun.shadow.map = new WebGLRenderTarget(4, 4, { depthTexture: depth })
    update(geo, [], 'oak', field)
    expect(pass.material.defines).toMatchObject({ DIRECT_SUN: 1, ROOM_LIGHT: 1 })
    sun.visible = false
    update(geo, [], 'oak', field)
    expect(pass.material.defines.DIRECT_SUN).toBe(0)
    expect(pass.uniforms.sunMap.value).toBeNull()
    sun.visible = true
    update(geo)
    expect(pass.material.defines).toMatchObject({ DIRECT_SUN: 1, ROOM_LIGHT: 0 })
    expect(pass.uniforms.probeVolume.value).toBeNull()
    camera.position.y = -1
    update(geo, [], 'oak', field)
    expect(pass.enabled).toBe(false)
    field.texture.dispose()
    pass.dispose()
    sun.shadow.dispose()
  })

  it('uses the brightest bedroom pane per slope during live daylight and clears stale contacts', () => {
    const field = readRoomLight({ key: 'example', bounds: [.1, 4, 1, 2], rgba: btoa('A'.repeat(21 * 11 * 15 * 6 * 4)) })!
    const camera = new PerspectiveCamera()
    camera.position.set(1, 1.6, 0)
    const geo = deriveGeometry(ATTIC_DEF)
    const sun = new DirectionalLight()
    const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4), new Texture())
    const pane = (x: number, z: number) => roofWindowLight(1.1, 1.1, .05, new Vector3(), new Vector3(x, 1.5, z))
    const north = pane(2, -1)
    const dim = pane(2, -1)
    dim.intensity = 1
    const south = pane(2, 1)
    const gable = new RectAreaLight()
    const windows = [north, dim, gable, pane(5, 1), south]
    const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1 }
    drawInteractive(gl, new Scene(), sun, false, windows, false, () => {
      const panes = pass.uniforms.roofPanes.value
      update(geo, [], 'oak', field, windows)
      expect(pass.material.defines.DIRECT_SUN).toBe(0) // also works under cloud
      expect(panes[0].toArray()).toEqual([2, 1.5, -1, 1])
      expect(panes[1].toArray()).toEqual([2, 1.5, 1, 1])
      south.visible = false
      north.intensity *= 1.5
      update(geo, [], 'oak', field, windows)
      expect(panes[0].w).toBe(1.5)
      expect(panes[1].w).toBe(0)
      update(geo, [], 'oak', undefined, windows)
      expect(panes[0].w).toBe(0)
      update(geo, [], 'oak', field, windows)
      camera.position.y = 5
      update(geo, [], 'oak', field, windows)
      expect(pass.enabled).toBe(false)
      expect(panes[0].w).toBe(0)
    })
    expect(north.position).toEqual(new Vector3())
    field.texture.dispose()
    pass.dispose()
    sun.shadow.dispose()
  })

  it('tracks the emitting face and clear aperture of the winning window when the light changes', () => {
    const field = readRoomLight({ key: 'example', bounds: [.1, 4, 1, 2], rgba: btoa('A'.repeat(21 * 11 * 15 * 6 * 4)) })!
    const camera = new PerspectiveCamera()
    camera.position.set(1, 1, 0)
    const geo = deriveGeometry(ATTIC_DEF)
    const sun = new DirectionalLight()
    const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4), new Texture())
    const north = roofWindowLight(.9, 1.1, .05, new Vector3(), new Vector3(1, 1.5, -1))
    const south = roofWindowLight(.6, 1.1, .05, new Vector3(), new Vector3(2, 1.5, 1))
    const small = roofWindowLight(.6, .6, .05, new Vector3(), new Vector3(3, 1.5, 1))
    north.rotation.x = -Math.PI * .75
    south.rotation.x = -Math.PI * .25
    const windows = [north, south, small]
    drawInteractive({ toneMapping: NeutralToneMapping, toneMappingExposure: 1 }, new Scene(), sun, false, windows, false, () => {
      update(geo, [], 'oak', field, windows)
      const [n, s]: Vector4[] = pass.uniforms.paneFaces.value
      expect(n.y).toBeCloseTo(Math.SQRT1_2)
      expect(n.z).toBeCloseTo(-Math.SQRT1_2)
      expect(s.z).toBeCloseTo(Math.SQRT1_2)
      expect(s.w).toBeCloseTo(.5 / Math.PI)
      small.intensity *= 3
      update(geo, [], 'oak', field, windows)
      expect(s.z).toBeCloseTo(1)
      expect(s.w).toBeCloseTo(.25 / Math.PI)
      update(geo, [], 'oak', field, [])
      expect(s.w).toBe(0)
    })
    field.texture.dispose()
    pass.dispose()
    sun.shadow.dispose()
  })

  it('moves and rotates the shell shadows with the bed, headboard and nightstand', () => {
    const geo = deriveGeometry(ATTIC_DEF)
    const field = readRoomLight({ key: 'example', bounds: [.1, 4, 1, 2], rgba: btoa('A'.repeat(21 * 11 * 15 * 6 * 4)) })!
    const bed: BedItem = { type: 'bed', size: '160×200', id: 'bed', x: 1.2, z: .1, rot: 90 }
    const stand: FurnitureItem = { type: 'nightstand', id: 'stand', x: .6, z: 1.1, rot: 0, w: .4, d: .35, h: .6 }
    const boxes = roomContacts(geo, field, [bed, stand], null)
    expect(boxes).toHaveLength(3)
    const [base, head, table] = boxes
    expect(base.half.x).toBe(.8)
    expect(base.half.z).toBe(1)
    expect(head.center.x).toBeCloseTo(.2)
    expect(head.center.z).toBeCloseTo(.1)
    expect(head.center.y + head.half.y).toBeCloseTo(1)
    expect(head.axis.x).toBeCloseTo(0)
    expect(head.axis.y).toBeCloseTo(1)
    expect(table.half.x).toBe(.2)
    expect(table.half.z).toBe(.175)
    expect(table.center.y + table.half.y).toBeCloseTo(.6)
    expect(table.center.y - table.half.y).toBeCloseTo(.16 * .6)
    const moved = roomContacts(geo, field, [{ ...bed, x: 3, z: 0, size: '90×200', rot: 180 }, stand], stand.id)
    expect(moved).toHaveLength(2)
    expect(moved[1].center.x).toBeCloseTo(3)
    expect(moved[1].center.z).toBeCloseTo(1)
    expect(moved[0].half.x).toBe(.45)
    expect(roomContacts(geo, field, [{ ...bed, x: 5 }, { ...stand, z: geo.KZ + 1 }, { ...stand, type: 'dresser' }], null)).toEqual([])
    expect(roomContacts(geo, field, Array(MAX_CONTACTS + 2).fill(stand), null)).toHaveLength(MAX_CONTACTS)
    const camera = new PerspectiveCamera()
    camera.position.set(1, 1.6, 0)
    const sun = new DirectionalLight()
    const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4), new Texture())
    update(geo, [], 'oak', field, [], boxes)
    expect(pass.uniforms.kneeZ.value).toBe(geo.KZ)
    const { v0 } = boardSpan(geo, false)
    const [, finishedHeight] = slopePoint(geo, 'S', 0, v0, geo.BOARD_D)
    expect(pass.uniforms.kneeTop.value).toBeCloseTo(finishedHeight, 6)
    expect(pass.uniforms.contactCount.value).toBe(3)
    const supports: Vector4[] = pass.uniforms.supports.value
    expect(supports[0].toArray()).toEqual([0, .735, .98, .075])
    expect(supports[1].length()).toBe(0) // no second shadow from the headboard
    expect(supports[2].x + supports[2].y).toBeCloseTo(.2)
    expect(supports[2].z).toBeCloseTo(.175)
    const fallback = roomContacts(geo, field, [{ ...stand, w: .8 }], null)
    update(geo, [], 'oak', field, [], [...moved, ...fallback])
    expect(supports.slice(0, 3).every(v => v.length() === 0)).toBe(true)
    update(geo, [], 'oak', undefined, [], boxes)
    expect(pass.enabled).toBe(false)
    expect(pass.uniforms.contactCount.value).toBe(0)
    field.texture.dispose()
    pass.dispose()
    sun.shadow.dispose()
  })

  it('keeps shell contacts and both shades at night without sampling daylight or leaking into the next frame', () => {
    const field = readRoomLight({ key: 'example', bounds: [.1, 4, 1, 2], rgba: btoa('A'.repeat(21 * 11 * 15 * 6 * 4)) })!
    const camera = new PerspectiveCamera()
    camera.position.set(1, 1.6, 0)
    const geo = deriveGeometry(ATTIC_DEF)
    const sun = new DirectionalLight()
    const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4), new Texture())
    const table: FurnitureItem = { type: 'nightstand', id: 'a', x: .6, z: .9, rot: 0, w: .42, d: .4, h: .5 }
    const items = [table, { ...table, id: 'b', z: -.9 }]
    const contacts = roomContacts(geo, field, items, null)
    const lamp = new Group()
    lamp.name = 'TableLamp'
    const fixtures = bedsideFixtures(geo, [], items, lampSpots(geo, items, [], BEDROOM_LAMP), true, null, lamp)
    const render = (night: boolean) => update(geo, [], 'oak', field, [], contacts, fixtures, night)
    render(false)
    expect(render(true)).toBe(false) // no sky fill
    expect(pass.enabled).toBe(true)
    expect(pass.material.defines).toMatchObject({ ROOM_LIGHT: 0, NIGHT_LIGHT: 1, DIRECT_SUN: 0 })
    expect(pass.uniforms.probeVolume.value).toBeNull()
    expect(pass.uniforms.lampCount.value).toBe(2)
    expect(pass.uniforms.contactCount.value).toBe(2)
    expect(pass.uniforms.supports.value[1].y).toBeGreaterThan(0)
    fixtures.children[0].visible = false
    render(true)
    expect(pass.uniforms.lampCount.value).toBe(1)
    expect(pass.uniforms.bedside.value[0].z).toBe(-.9)
    render(false)
    expect(pass.material.defines).toMatchObject({ ROOM_LIGHT: 1, NIGHT_LIGHT: 0 })
    expect(pass.uniforms.probeVolume.value).toBe(field.texture)
    update(geo, [], 'oak', undefined, [], contacts, fixtures, true)
    expect(pass.enabled).toBe(false)
    expect(pass.uniforms.contactCount.value).toBe(0)
    field.texture.dispose()
    pass.dispose()
    sun.shadow.dispose()
  })

  it('warms only fitted Studio lamps in the active room during preset daylight', () => {
    const field = readRoomLight({ key: 'example', bounds: [.1, 4, 1, 2], rgba: btoa('A'.repeat(21 * 11 * 15 * 6 * 4)) })!
    const camera = new PerspectiveCamera()
    camera.position.set(1, 1.6, 0)
    const geo = deriveGeometry(ATTIC_DEF)
    const sun = new DirectionalLight()
    const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4), new Texture())
    const table: FurnitureItem = { type: 'nightstand', id: 'a', x: .6, z: .9, rot: 0, w: .22, d: .35, h: .5 }
    const items = [table, { ...table, id: 'b', x: 2 }, { ...table, id: 'c', x: 5 }, { ...table, id: 'd', w: .1 }]
    const lamp = new Group()
    lamp.name = 'TableLamp'
    const fixtures = bedsideFixtures(geo, [], items, lampSpots(geo, items, [], BEDROOM_LAMP), false, 'b', lamp)
    fixtures.add(new Group()) // tabletop decoration
    const render = () => update(geo, [], 'oak', field, [], [], fixtures)
    const fs = pass.material.fragmentShader
    const footprint = fs.indexOf('dFdx(surface.xz)')
    expect(footprint).toBeGreaterThan(fs.indexOf('void main()'))
    expect(footprint).toBeLessThan(fs.indexOf('if (depth < 1.'))
    expect(fs).toContain('lampLight(surface, normal, base.rgb, lampDx, lampDy)')
    const { lampCount, bedside } = pass.uniforms
    render()
    expect(lampCount.value).toBe(1)
    expect(bedside.value[0].toArray()).toEqual([table.x, table.h + BEDROOM_LAMP.rise * .9, table.z, .9])
    const fitted = fixtures.children[0]
    fitted.position.x = 2.5
    render()
    expect(bedside.value[0].x).toBe(2.5)
    fitted.visible = false
    render()
    expect(lampCount.value).toBe(0)
    fitted.visible = true
    render()
    update(geo, [], 'oak', field) // real sun omits the decorative light
    expect(lampCount.value).toBe(0)
    update(geo, [], 'oak', undefined, [], [], fixtures)
    expect(lampCount.value).toBe(0)
    camera.position.y = 5
    render()
    expect(lampCount.value).toBe(0)
    field.texture.dispose()
    pass.dispose()
    sun.shadow.dispose()
  })

  it('restores direct sunlight on leaving the interactive frame even after interruption', () => {
    const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1 }
    const sun = new DirectionalLight()
    const { intensity } = sun
    const { radius } = sun.shadow
    expect(() => drawInteractive(gl, new Scene(), sun, false, [], false, () => {
      expect(sun.intensity).toBeLessThan(intensity)
      throw new Error('interrupted')
    }, { sash: new MeshStandardMaterial(), sky: 1, soft: true })).toThrow('interrupted')
    expect(sun.intensity).toBe(intensity)
    expect(sun.shadow.radius).toBe(radius)
  })

  it('leaves the print on the west gable only above a matching headboard', () => {
    const template = new Group()
    const bed: BedItem = { type: 'bed', size: '160×200', id: 'bed', x: 1.2, z: .1, rot: 90 }
    const mounted = wallPrint([bed], template)
    expect(mounted).not.toBe(template)
    expect(mounted?.position.z).toBe(bed.z)
    expect(wallPrint([{ ...bed, x: 2 }], template)).toBeNull()
    expect(wallPrint([{ ...bed, rot: 0 }], template)).toBeNull()
    expect(wallPrint([{ ...bed, z: .45 }], template)).toBeNull()
    expect(wallPrint([], template)).toBeNull()
  })
})
