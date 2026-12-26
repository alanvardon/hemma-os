import { Box3, BoxGeometry, Group, Mesh, Object3D, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { aimAside, createItemBoxes, fitFov, OWN_FOV, screenBox, stepAside } from './lens'

const W = 1440
const H = 900

function lookingAtOrigin() {
  const camera = new PerspectiveCamera(OWN_FOV, W / H, 0.05, 200)
  camera.position.set(0, 0, 5)
  camera.updateMatrixWorld()
  return camera
}
const around = (x: number, y: number, z: number, size = 1) =>
  new Box3().setFromCenterAndSize(new Vector3(x, y, z), new Vector3(size, size, size))

describe('room for a drawer', () => {
  const run = (fps: number, seconds: number) => {
    let k = 0
    for (let i = 0; i < Math.round(seconds * fps); i++) k = stepAside(k, 1, 1 / fps)
    return k
  }

  it('eases at the same speed whatever the frame rate, and lands exactly', () => {
    expect(run(120, 0.2)).toBeCloseTo(run(30, 0.2), 5)
    expect(run(60, 0.2)).toBeGreaterThan(0.8)
    expect(run(60, 1)).toBe(1)
    let k = 1
    for (let i = 0; i < 60; i++) k = stepAside(k, 0, 1 / 60)
    expect(k).toBe(0)
  })

  it('moves the middle of the picture 238 px to the left, shrinks it, and undoes both exactly', () => {
    const camera = lookingAtOrigin()
    const before = camera.projectionMatrix.clone()
    const plain = screenBox(around(0, 0, 0), camera, W, H)!
    aimAside(camera, 1, W, H)
    const aside = screenBox(around(0, 0, 0), camera, W, H)!
    expect((aside.x0 + aside.x1) / 2).toBeCloseTo(W / 2 - 238)
    expect((aside.y0 + aside.y1) / 2).toBeCloseTo(H / 2)
    expect((aside.x1 - aside.x0) / (plain.x1 - plain.x0)).toBeCloseTo(0.77)
    aimAside(camera, 0, W, H)
    expect(camera.projectionMatrix.equals(before)).toBe(true)
  })

  it('still picks what is under the pointer', () => {
    const camera = lookingAtOrigin()
    aimAside(camera, 1, W, H)
    const { x0, x1, y0, y1 } = screenBox(around(1, 0.5, 0, 0.01), camera, W, H)!
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2((x0 + x1) / W - 1, 1 - (y0 + y1) / H), camera)
    expect(ray.ray.distanceToPoint(new Vector3(1, 0.5, 0))).toBeLessThan(0.001)
  })
})

describe('screenBox', () => {
  it('spans the nearest face of a box straight ahead', () => {
    const { x0, y0, x1, y1 } = screenBox(around(0, 0, 0), lookingAtOrigin(), W, H)!
    const half = 0.5 / (4.5 * Math.tan((OWN_FOV * Math.PI) / 360)) * (H / 2)
    expect([x0, y0, x1, y1]).toEqual([W / 2 - half, H / 2 - half, W / 2 + half, H / 2 + half].map((n) => expect.closeTo(n, 6)))
  })

  it('has nothing to show for a box behind the camera', () => {
    expect(screenBox(around(0, 0, 8), lookingAtOrigin(), W, H)).toBeNull()
  })

  it('does not flip a box that reaches past the camera', () => {
    // to the right of the camera, from ahead of it to behind it
    const box = new Box3(new Vector3(1, -0.5, 0), new Vector3(2, 0.5, 8))
    const { x0, x1 } = screenBox(box, lookingAtOrigin(), W, H)!
    expect(x0).toBeGreaterThan(W / 2)
    expect(x1).toBeGreaterThan(W)
  })
})

it('opens the angle of a narrow picture to keep the width of a 3:2 one', () => {
  const width = (aspect: number) => Math.tan((fitFov(aspect) * Math.PI) / 360) * aspect
  expect(fitFov(1.6)).toBe(OWN_FOV)
  expect(fitFov(1.5)).toBe(OWN_FOV)
  expect(width(1)).toBeCloseTo(width(1.5))
  expect(width(0.5)).toBeCloseTo(width(1.5))
})

describe('createItemBoxes', () => {
  function item(x: number, w: number) {
    const g = new Group()
    g.position.x = x
    g.add(new Mesh(new BoxGeometry(w, 1, 1)))
    return g
  }

  it('measures a drawn item without its warning box, and only once', () => {
    const bed = item(2, 1)
    const clash = new Mesh(new BoxGeometry(9, 9, 9))
    clash.userData.overlay = true
    bed.children.unshift(clash)
    const boxOf = createItemBoxes(new Map([['bed', bed]]))
    const box = boxOf('bed')!
    expect([box.min.x, box.max.x]).toEqual([1.5, 2.5])
    expect(boxOf('bed')).toBe(box)
  })

  it('measures again when the item is redrawn or its model arrives', () => {
    const groups = new Map<string, Object3D>([['bed', item(2, 1)]])
    const boxOf = createItemBoxes(groups)
    boxOf('bed')
    groups.set('bed', item(3, 1))
    expect(boxOf('bed')!.min.x).toBe(2.5)
    const bed = groups.get('bed')!
    bed.clear()
    bed.add(new Mesh(new BoxGeometry(2, 1, 1)))
    expect(boxOf('bed')!.min.x).toBe(2)
  })

  it('has no box for an unknown, hidden or empty item', () => {
    const attic = new Group()
    const bed = item(0, 1)
    attic.add(bed)
    attic.visible = false
    const boxOf = createItemBoxes(new Map<string, Object3D>([['bed', bed], ['empty', new Group()]]))
    expect([boxOf('bed'), boxOf('empty'), boxOf('gone')]).toEqual([null, null, null])
  })
})
