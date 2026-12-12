import * as THREE from 'three'
import { ceilAt, type Geometry } from '../../../lib/husplanen/attic'
import { TABLE_LAMP_RISE, type LampSpot } from '../../../lib/husplanen/lamps'
import type { Item } from '../../../lib/husplanen/plan'

const radius = 0.132
const top = TABLE_LAMP_RISE + 0.088

// A turned stoneware base with a brass neck and an open, pleated linen shade.
// The shade's two hems and folds are modelled so they survive a close-up.
function fixture(lit: boolean) {
  const group = new THREE.Group()
  const turn = (profile: [number, number][], material: THREE.MeshStandardMaterialParameters, segments = 36): THREE.Mesh => {
    const shape = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments)
    const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial(material))
    mesh.receiveShadow = true
    mesh.castShadow = true
    group.add(mesh)
    return mesh
  }
  turn([
    [0, 0], [.05, 0], [.051, .009], [.058, .012], [.069, .025], [.078, .05],
    [.08, .08], [.078, .103], [.073, .12], [.064, .139], [.045, .16],
    [.034, .17], [.029, .181], [.029, .194], [.025, .197], [0, .197],
  ], { color: '#758279', roughness: .32 })
  turn([
    [.024, .193], [.03, .194], [.03, .202], [.027, .205], [.008, .205],
    [.008, .294], [.019, .295], [.019, .316], [0, .316],
  ], { color: '#c69a5e', metalness: .86, roughness: .27 })

  const bottom = TABLE_LAMP_RISE - .095
  const shade = turn([
    [radius, bottom], [radius, bottom + .005], [radius - .002, bottom + .006],
    [.088, top - .006], [.09, top - .005], [.09, top],
  ], {
    color: '#f1e4ce', roughness: .92, side: THREE.DoubleSide,
    emissive: '#ffcb89', emissiveIntensity: lit ? 1.55 : 0,
  }, 72)
  shade.name = 'Shade'
  const positions = shade.geometry.getAttribute('position')
  // Leave the bound edges round and pull every second pleat inwards.
  for (let i = 6; i < positions.count; i += 12) {
    for (const j of [i + 2, i + 3]) {
      positions.setXYZ(j, positions.getX(j) * .958, positions.getY(j), positions.getZ(j) * .958)
    }
  }
  shade.geometry = shade.geometry.toNonIndexed()
  shade.geometry.computeVertexNormals()
  return group
}

/** Dress the existing light sources, outside the measured and pickable furniture groups.
 * Leave just the original light where there is no room for a full-size shade. */
export function bedsideFixtures(
  geo: Geometry, board: readonly number[], items: readonly Item[], spots: readonly LampSpot[], lit: boolean, hidden: string | null,
) {
  const fixtures = new THREE.Group()
  for (const it of items) {
    if (it.type !== 'nightstand' || it.id === hidden) continue
    const { x, z, h } = it
    if (!spots.some(s => s.kind === 'table' && s.at[0] === x && s.at[2] === z && s.at[1] === h + TABLE_LAMP_RISE)) continue
    if (Math.min(it.w / 2, it.d / 2, x, geo.L - x, geo.KZ - Math.abs(z)) < radius) continue
    if (geo.RAFT_X.some(r => Math.abs(r - x) < radius + geo.RAFT_W / 2)) {
      if (geo.H - (Math.abs(z) + radius) * geo.SLOPE - geo.BOARD_DY < h + top) continue
    } else if (ceilAt(geo, board, x, Math.abs(z) + radius) < h + top) continue
    const lamp = fixture(lit)
    lamp.position.set(x, h, z)
    fixtures.add(lamp)
  }
  return fixtures
}
