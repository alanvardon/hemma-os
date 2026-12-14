import { DepthTexture, DirectionalLight, Group, LessEqualCompare, LinearFilter, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, Scene, Texture, WebGLRenderTarget } from 'three'
import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { examplePlan, type BedItem } from '../../../lib/husplanen/plan'
import { wallPrint } from './bedroom'
import { daylightPass, drawInteractive } from './daylight'
import { readRoomLight, shellKey } from './roomLight'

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
