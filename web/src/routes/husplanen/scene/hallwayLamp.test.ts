import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../../lib/husplanen/attic'
import { examplePlan } from '../../../lib/husplanen/plan'
import { applyHallwayLamp, buildBelow, disposeBelow, envFactor, hallwayLampLevels, syncHallwayEnv } from './belowScene'
import type { SceneMats } from './materials'

describe('hallway lamp dimmer', () => {
  it('scales the v41 intensities and switches the light off at 0', () => {
    expect(hallwayLampLevels(1)).toEqual({ light: 6, disc: 1.6, on: true })
    expect(hallwayLampLevels(0.5)).toEqual({ light: 3, disc: 0.8, on: true })
    expect(hallwayLampLevels(0)).toEqual({ light: 0, disc: 0, on: false })
    expect(hallwayLampLevels(Number.NaN).on).toBe(false)
    expect(hallwayLampLevels(2).light).toBe(6)
  })

  it('updates tagged objects in place', () => {
    const root = new THREE.Group()
    const light = new THREE.PointLight('#fff1dc', 6, 0, 2)
    light.userData.hallwayLamp = 'light'
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(), new THREE.MeshStandardMaterial({ emissiveIntensity: 1.6 }))
    disc.userData.hallwayLamp = 'disc'
    root.add(light, disc)
    applyHallwayLamp(root, 0.5)
    expect(light.intensity).toBe(3)
    expect((disc.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeCloseTo(0.8)
    applyHallwayLamp(root, 0)
    expect(light.visible).toBe(false)
    applyHallwayLamp(root, 1)
    expect(light.visible).toBe(true)
    expect(light.intensity).toBe(6)
  })
})

describe('floor-below environment dimming', () => {
  const std = (o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial(o)
  function fakeMats(): SceneMats {
    const keys = ['sub', 'lower', 'trim', 'oak', 'oakDark', 'walnut', 'metal', 'brass', 'linen', 'duvet', 'sage', 'sofa', 'rug', 'frame', 'sill']
    const M = Object.fromEntries(keys.map((k) => [k, std({ color: '#ffffff' })])) as Record<string, THREE.Material>
    M.glass = new THREE.MeshPhysicalMaterial({ transparent: true })
    M.clash = new THREE.MeshBasicMaterial()
    const M2 = { floor: std(), wall: std(), ceil: std() }
    const shared = new Set<THREE.Material>([...Object.values(M), ...Object.values(M2)])
    return { M, M2, shared } as unknown as SceneMats
  }
  const geo = deriveGeometry(examplePlan().options.attic)

  it('includes the ceiling 20 cm above the hallway lamp in its shadow projection', () => {
    const mats = fakeMats()
    const built = buildBelow(geo, examplePlan(), mats)
    const lamp = built.root.getObjectByProperty('isPointLight', true) as THREE.PointLight
    const camera = lamp.shadow.camera
    const ceiling = new THREE.Vector3(0, 0, -0.2).applyMatrix4(camera.projectionMatrix)
    expect(ceiling.z).toBeGreaterThan(-1)
    expect(ceiling.z).toBeLessThan(1)
    disposeBelow(built, mats.shared)
  })

  it('envFactor maps 0..1 to 0.35..1 and clamps', () => {
    expect(envFactor(1)).toBe(1)
    expect(envFactor(0)).toBeCloseTo(0.35)
    expect(envFactor(0.5)).toBeCloseTo(0.675)
    expect(envFactor(-3)).toBeCloseTo(0.35)
    expect(envFactor(9)).toBe(1)
  })

  it('the floor below renders with its own clones; the shared (attic) materials are untouched', () => {
    const mats = fakeMats()
    const built = buildBelow(geo, examplePlan(), mats)
    const used = new Set<THREE.Material>()
    built.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m) used.add(m)
    })
    expect(built.dimMats.length).toBeGreaterThan(0)
    for (const m of used) expect(mats.shared.has(m)).toBe(false)
    const env = new THREE.Texture()
    syncHallwayEnv(built.dimMats, env, 0.8, 0)
    for (const d of built.dimMats) {
      expect(d.clone.envMap).toBe(env)
      expect(d.clone.envMapIntensity).toBeCloseTo(0.8 * 0.35)
      expect(d.src.envMap).toBeNull()
      expect(d.src.envMapIntensity).toBe(1)
    }
    syncHallwayEnv(built.dimMats, env, 0.8, 1) // in place, same clones
    expect(built.dimMats[0].clone.envMapIntensity).toBeCloseTo(0.8)
  })

  it('a clone follows its source when the source changes', () => {
    const mats = fakeMats()
    const built = buildBelow(geo, examplePlan(), mats)
    const floor = built.dimMats.find((d) => d.src === mats.M2.floor)!
    const tex = new THREE.Texture()
    mats.M2.floor.map = tex
    mats.M2.floor.color.set('#123456')
    syncHallwayEnv(built.dimMats, null, 1, 1)
    expect(floor.clone.map).toBe(tex)
    expect(floor.clone.color.getHex()).toBe(0x123456)
  })

  it('disposing the floor disposes the clones but not the source materials or their textures', () => {
    const mats = fakeMats()
    const tex = new THREE.Texture()
    mats.M2.floor.map = tex
    const built = buildBelow(geo, examplePlan(), mats)
    const cloneSpy = vi.spyOn(built.dimMats[0].clone, 'dispose')
    const srcSpies = built.dimMats.map((d) => vi.spyOn(d.src, 'dispose'))
    const texSpy = vi.spyOn(tex, 'dispose')
    disposeBelow(built, mats.shared)
    expect(cloneSpy).toHaveBeenCalled()
    srcSpies.forEach((s) => expect(s).not.toHaveBeenCalled())
    expect(texSpy).not.toHaveBeenCalled()
  })
})
