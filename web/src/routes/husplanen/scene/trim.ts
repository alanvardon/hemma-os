// Painted joinery in local metres. Keep the mitred corners in one mesh so
// the extra bevels don't add draw calls or coplanar faces at the joints.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rectPath } from './util'

/** Outside dimensions in XY, centred on the origin. A casing is open at the foot. */
function profile(w: number, h: number, band: number, depth: number, casing = false, steps = 1) {
  const x = w / 2
  const y = h / 2
  const shape = new THREE.Shape()
  shape.moveTo(-x, -y)
  if (casing) {
    shape.lineTo(-x + band, -y)
    shape.lineTo(-x + band, y - band)
    shape.lineTo(x - band, y - band)
    shape.lineTo(x - band, -y)
  } else {
    shape.holes.push(rectPath(-x + band, -y + band, x - band, y - band))
  }
  shape.lineTo(x, -y)
  shape.lineTo(x, y)
  shape.lineTo(-x, y)
  shape.closePath()
  // Keep the bevel inside the specified profile, clear of the opening.
  const r = Math.min(0.003, depth / 3, band / 3)
  const core = depth - 2 * r
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: core, steps, bevelThickness: r, bevelSize: r, bevelOffset: -r, bevelSegments: 2,
  })
  return geo.translate(0, 0, -core / 2)
}

export function moulding(w: number, h: number, band: number, depth: number, mat: THREE.Material, casing = false) {
  const m = new THREE.Mesh(profile(w, h, band, depth, casing), mat)
  m.castShadow = m.receiveShadow = true
  return m
}

// Paint shared by the roof lining and skirting. Interpolate the distances
// to BOTH ends before choosing the nearer joint. A minimum evaluated only
// at the vertices would paint the whole length dark. Distances are in
// half-falloff lengths. The path tracer already resolves these contacts.
export function joineryPaint() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .65 })
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec2 joint; varying vec2 vJoint;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvJoint = joint;')
    shader.fragmentShader = 'varying vec2 vJoint;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        diffuseColor.rgb *= 1. - .46 * exp2(-max(0., min(vJoint.x, vJoint.y)));
      `)
  }
  return mat
}

/** A 14 mm skirting with an eased foot and stepped cap. Back at x=0, centred on z. */
export function skirting(length: number, mat: THREE.Material) {
  const s = new THREE.Shape()
  s.moveTo(0, 0)
  s.lineTo(.011, 0)
  s.lineTo(.014, .002)
  s.lineTo(.014, .057)
  s.absarc(.011, .057, .003, 0, Math.PI / 2, false)
  s.lineTo(.011, .067)
  s.absarc(.008, .067, .003, 0, Math.PI / 2, false)
  s.lineTo(0, .07)
  s.closePath()
  const geo = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false, curveSegments: 2 })
  geo.translate(0, 0, -length / 2)
  tint(geo, '#f2f0eb')
  const { position } = geo.attributes
  const joint = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2)
  for (let i = 0; i < position.count; i++) {
    // At the foot the floor blocks light. Across the cap the wall does.
    joint.setXY(i, position.getY(i) / .008, position.getX(i) / .003)
  }
  geo.setAttribute('joint', joint)
  const m = new THREE.Mesh(geo, mat)
  m.castShadow = m.receiveShadow = true
  return m
}

// Keep the painted profiles, hardware and recessed seals in the
// same draw. Four colour channels also match the photo scene's vertex layout.
export const SASH_HALF_DEPTH = .035
const PAINT = '#f6f5f2'
const SEAL = '#35393b'
function tint(geo: THREE.BufferGeometry, colour: string) {
  const { r, g, b } = new THREE.Color(colour)
  const colors = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 4), 4)
  for (let i = 0; i < colors.count; i++) colors.setXYZW(i, r, g, b, 1)
  return geo.setAttribute('color', colors)
}

function assembly(parts: THREE.BufferGeometry[], mat: THREE.Material) {
  const mesh = new THREE.Mesh(mergeGeometries(parts), mat)
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

/** A single painted return avoids a glint between adjacent bevels at
 * the ceiling. Shade the joint in the same mesh on either slope. */
export function roofLining(w: number, h: number, width: number, depth: number, side: number, mat: THREE.Material) {
  const body = profile(w + 2 * width, h + 2 * width, width, depth, false, Math.ceil(depth / .018))
  const { position, normal } = body.attributes
  const joint = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2)
  body.setAttribute('joint', joint)
  const { color } = tint(body, '#d2dae3').attributes
  // The sash centre is 50 mm in from the outer end, independent of
  // insulation. Keep the occlusion tight against its room-facing edge.
  const face = depth / 2 - .05 - SASH_HALF_DEPTH
  for (let i = 0; i < position.count; i++) {
    // Along each jamb the head and sill occlude its ends. Swap axes for
    // the horizontal returns. Leave the mitred front face in full light.
    if (Math.abs(normal.getZ(i)) > .01) joint.setXY(i, 20, 20)
    else {
      const jamb = Math.abs(normal.getX(i)) > .5
      const half = jamb ? h / 2 : w / 2
      const along = jamb ? position.getY(i) : position.getX(i)
      joint.setXY(i, (half - along) / .034, (half + along) / .034)
    }
    const gap = Math.max(0, face - side * position.getZ(i))
    const light = 1 - .63 * Math.exp(-gap / .032)
    color.setXYZ(i, color.getX(i) * light, color.getY(i) * light, color.getZ(i) * light)
  }
  const mesh = new THREE.Mesh(body, mat)
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

/** The timber, parting line, raised bead and rubber gasket together occupy
 * the measured frame width. Positive depth runs towards the pane. */
export function roofSash(w: number, h: number, frame: number, side: number, mat: THREE.Material) {
  function ring(from: number, to: number, front: number, back: number, colour: string) {
    const geo = profile(w - 2 * from, h - 2 * from, to - from, back - front)
    return tint(geo.translate(0, 0, side * (front + back) / 2), colour)
  }
  const parts = [
    ring(0, frame - .028, -SASH_HALF_DEPTH, SASH_HALF_DEPTH, PAINT),
    ring(frame - .028, frame - .024, -.03, .028, '#898987'),
    ring(frame - .024, frame - .008, -.041, .018, PAINT),
    ring(frame - .008, frame, .004, .02, SEAL),
  ]
  for (const sign of [-1, 1]) {
    const hinge = new RoundedBoxGeometry(.024, .088, .012, 1, .003)
    parts.push(tint(hinge.translate(sign * (w / 2 - .017), 0, -side * (SASH_HALF_DEPTH + .006)), '#dfded9'))
  }
  return assembly(parts, mat)
}

/** The vent backing sits inside the top rail, behind the grip and its
 * end brackets. X projects into the room, Y descends from the head, Z spans
 * the opening. The grip stops just short of the glass on either slope. */
export function sashPull(length: number, mat: THREE.Material) {
  const rail = (x: number, y: number, z: number, depth: number, height: number, width: number, colour: string) =>
    tint(new RoundedBoxGeometry(depth, height, width, 1, .003).translate(x, y, z), colour)
  return assembly([
    rail(.012, -.018, 0, .024, .022, length, PAINT),
    rail(.012, -.038, 0, .009, .023, length - .036, SEAL),
    rail(.038, -.05, 0, .016, .018, length, '#e1e2e0'),
    ...[-1, 1].map(end => rail(.022, -.037, end * (length / 2 - .012), .03, .029, .024, PAINT)),
  ], mat)
}
