import { MathUtils, Matrix3, Mesh, Vector3, type Object3D } from 'three'

// A tapered ridge with zero slope and curvature at both ends.
function ridge(distance: number, width: number) {
  const t = distance / width
  const w = Math.max(0, 1 - t * t)
  return w * w * w
}

// All the Studio cloth layers share bed-local coordinates in metres. Shift
// them together, including the hems, reverse faces and duplicated UV seams.
function drape(x: number, y: number, z: number, out: Vector3) {
  let spread = 0, lift = 0, pull = 0
  if (z < .2) {
    // Compressed linen beneath the pillows and a shallow roll in front.
    const load = ridge(x + .04, .85) * ridge(z + .46, .52)
    lift -= load * (.016 * ridge(y - .49, .24) + .022 * ridge(y - .8, .26))
    // Let the two pillow crowns settle differently against the backrest.
    const crown = ridge(y - .78, .17) * ridge(z + .65, .34)
    lift -= crown * (.019 * ridge(x + .37, .22) + .012 * ridge(x - .21, .18))
    pull += .016 * crown * ridge(x + .31, .26)
    // A soft dip in the cushion's top seam displaces filling towards
    // the front. Keep the bottom seam seated on the linen.
    const hollow = ridge(x - .055 + .32 * (y - .76), .165) * ridge(z + .5, .15)
    lift -= .024 * hollow * ridge(y - .77, .15)
    pull += .022 * ridge(x + .018, .34) * ridge(y - .61, .14) * ridge(z + .34, .18)
    lift += .009 * ridge(x - .18, .63) * ridge(z + .21 - .09 * x, .14) * ridge(y - .49, .18)
  }
  // Gather the free linen diagonally from the tucked sides. Let the
  // creases die out at different points before reaching the folded throw.
  if (Math.abs(z) < .32) {
    const crease = z - .04 + .36 * (x + .37)
    const sheet = ridge(y - .5, .16) * ridge(z, .32)
    lift += sheet * (
      ridge(x + .37, .42) * (.016 * ridge(crease, .1) - .005 * ridge(crease + .08, .08))
      + .013 * ridge(x - .4, .45) * ridge(z + .03 - .25 * x, .115)
    )
  }
  if (z > .02) {
    // The folded throw pulls diagonally over one edge. Carry its swept
    // outline into the hanging fringe, with slack above the near corner.
    const edge = ridge(z - .48, .46)
    pull += edge * (.034 * ridge(x + .13, .78) - .014 * ridge(x - .49, .32))
    // The hem bows towards the foot. A pair of folds turn over the
    // mattress and angle out under their own weight on the hanging sides.
    pull += ridge(z - .715, .22) * (.032 * ridge(x - .2, .54) - .016 * ridge(x + .44, .31))
    const turn = z + .24 * (y - .36) + .038 * x
    const side = ridge(Math.abs(x) - .72, .08)
    spread = Math.sign(x) * side * (
      .014 * ridge(turn - .37, .092) + .011 * ridge(turn - .61, .115)
    )
    const roll = z - .56 - .13 * x
    lift += .018 * ridge(z - .32 + .115 * x, .095) * ridge(x - .06, .69) * ridge(y - .52, .2)
    lift += edge * ridge(y - .52, .23) * (
      .016 * ridge(roll, .116) * ridge(x - .3, .64)
      + .011 * ridge(z - .38 + .29 * x, .14) * ridge(x + .4, .44)
      - .008 * ridge(x + .04, .41)
    )
  }
  if (z > .77) {
    // Carry a diagonal fold over each corner. Its displacement turns
    // from upward to forward as the fabric hangs down the foot.
    const wrap = .35 * (z - .849) + .39 * (.488 - y)
    const right = x - .54 - wrap
    const left = x + .56 + .7 * wrap
    const slack = ridge(right, .096) - .36 * ridge(right + .074, .063)
      + .74 * ridge(left, .12) - .3 * ridge(left - .084, .072)
    const turn = MathUtils.smoothstep(z, .77, .87)
    lift += .014 * slack * turn * ridge(y - .49, .113)
    pull += .009 * slack * MathUtils.smoothstep(z, .842, .91) * ridge(y - .423, .158)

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
  return out.set(spread, lift, pull)
}

// Once per verified template. Transport the authored normals by the local
// inverse transpose rather than splitting the shading at UV boundaries.
export function drapeStudioBed(bed: Object3D) {
  const offset = new Vector3(), dx = new Vector3(), dy = new Vector3(), dz = new Vector3()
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
      transform.set(
        1 + dx.x, dy.x, dz.x,
        dx.y, 1 + dy.y, dz.y,
        dx.z, dy.z, 1 + dz.z,
      ).invert().transpose()
      n.fromBufferAttribute(normal, i).applyNormalMatrix(transform)
      normal.setXYZ(i, n.x, n.y, n.z)
      position.setXYZ(i, x + offset.x, y + offset.y, z + offset.z)
    }
    position.needsUpdate = normal.needsUpdate = true
    node.geometry.computeBoundingBox()
    node.geometry.computeBoundingSphere()
  })
}
