import { MathUtils, Matrix3, Mesh, Vector2, Vector3, type Object3D } from 'three'

// A tapered ridge with zero slope and curvature at both ends.
function ridge(distance: number, width: number) {
  const t = distance / width
  const w = Math.max(0, 1 - t * t)
  return w * w * w
}

// All the Studio cloth layers share bed-local coordinates in metres. Shift
// them together, including the hems, reverse faces and duplicated UV seams.
function drape(x: number, y: number, z: number, out: Vector2) {
  let lift = 0, pull = 0
  if (z < .2) {
    // Compressed linen beneath the pillows and a shallow roll in front.
    const load = ridge(x + .04, .85) * ridge(z + .46, .52)
    lift -= load * (.016 * ridge(y - .49, .24) + .022 * ridge(y - .8, .26))
    // Let the two pillow crowns settle differently against the backrest.
    const crown = ridge(y - .78, .17) * ridge(z + .65, .34)
    lift -= crown * (.019 * ridge(x + .37, .22) + .012 * ridge(x - .21, .18))
    pull += .016 * crown * ridge(x + .31, .26)
    lift += .009 * ridge(x - .18, .63) * ridge(z + .21 - .09 * x, .14) * ridge(y - .49, .18)
  }
  if (z > .02) {
    // The folded throw pulls diagonally over one edge. Carry its swept
    // outline into the hanging fringe, with slack above the near corner.
    const edge = ridge(z - .48, .46)
    pull += edge * (.034 * ridge(x + .13, .78) - .014 * ridge(x - .49, .32))
    const roll = z - .56 - .13 * x
    lift += edge * ridge(y - .52, .23) * (
      .016 * ridge(roll, .116) * ridge(x - .3, .64)
      + .011 * ridge(z - .38 + .29 * x, .14) * ridge(x + .4, .44)
      - .008 * ridge(x + .04, .41)
    )
  }
  if (z > .77) {
    // Short, oblique gathers at the tucked foot fade over the roundover.
    const h = y - .3
    const tuck = ridge(h - .058, .2) * MathUtils.smoothstep(z, .77, .9)
    pull += tuck * (
      .010 * ridge(x + .49 + .32 * h, .065) - .006 * ridge(x + .43 + .19 * h, .06)
      + .007 * ridge(x + .31 + .21 * h, .081) - .005 * ridge(x - .26 - .09 * h, .075)
      + .008 * ridge(x - .4 - .28 * h, .069) - .006 * ridge(x - .47 - .34 * h, .059)
    )
    // A diagonal pull at the hem fans out as the sheet rolls over the foot.
    const pinch = x + .08 + .52 * h
    pull += tuck * (.007 * ridge(pinch, .09) - .004 * ridge(pinch + .063, .066))
    lift -= .006 * ridge(z - .863, .092) * ridge(y - .48, .09)
      * (ridge(x + .46, .105) + ridge(x - .35, .145))
  }
  return out.set(lift, pull)
}

// Once per verified template. Transport the authored normals by the local
// inverse transpose rather than splitting the shading at UV boundaries.
export function drapeStudioBed(bed: Object3D) {
  const offset = new Vector2(), dx = new Vector2(), dy = new Vector2(), dz = new Vector2()
  const transform = new Matrix3(), n = new Vector3()
  const step = .0001
  bed.traverse(node => {
    if (!(node instanceof Mesh) || !['Flax', 'Rose'].includes(node.material.name)) return
    const { position, normal } = node.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
      drape(x, y, z, offset)
      drape(x + step, y, z, dx).sub(offset).divideScalar(step)
      drape(x, y + step, z, dy).sub(offset).divideScalar(step)
      drape(x, y, z + step, dz).sub(offset).divideScalar(step)
      transform.set(1, 0, 0, dx.x, 1 + dy.x, dz.x, dx.y, dy.y, 1 + dz.y).invert().transpose()
      n.fromBufferAttribute(normal, i).applyNormalMatrix(transform)
      normal.setXYZ(i, n.x, n.y, n.z)
      position.setXYZ(i, x, y + offset.x, z + offset.y)
    }
    position.needsUpdate = normal.needsUpdate = true
    node.geometry.computeBoundingBox()
    node.geometry.computeBoundingSphere()
  })
}
