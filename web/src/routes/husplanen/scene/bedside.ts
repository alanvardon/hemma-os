import * as THREE from 'three'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'
import {
  BEDROOM_LAMP, bedsideScale, TABLE_LAMP_HEIGHT as top, TABLE_LAMP_RADIUS as radius, TABLE_LAMP_RISE, type LampSpot,
} from '../../../lib/husplanen/lamps'
import type { FurnitureItem, Item } from '../../../lib/husplanen/plan'
import { toWorld } from '../../../lib/husplanen/stairs'

// Small linear masks, shared by source across the lamps. Each material owns
// its texture wrapper so disposeObject can release it with the fixture.
function mask(sample: (u: number, v: number, grain: number) => number) {
  const width = 288, height = 128
  const pixels = new Uint8ClampedArray(width * height * 4)
  let seed = 41
  for (let i = 0; i < width * height; i++) {
    seed = Math.imul(1664525, seed) + 1013904223 >>> 0
    const value = sample((i % width + .5) / width, (Math.floor(i / width) + .5) / height, seed / 2 ** 32)
    pixels.fill(value * 255, i * 4, i * 4 + 3)
    pixels[i * 4 + 3] = 255
  }
  const tex = new THREE.DataTexture(new Uint8Array(pixels.buffer), width, height)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.wrapS = THREE.RepeatWrapping
  tex.needsUpdate = true
  return tex
}

const tau = 2 * Math.PI
function glaze(u: number, v: number, grain: number) {
  const drift = Math.cos(tau * u + 7 * v) + Math.sin(3 * tau * u - 12 * v)
  const pooling = Math.sin(32 * v + drift) * .065 + Math.sin(154 * v + drift) * .04
  return grain < .016 ? .09 : .71 + pooling + grain * .15
}

function linen(u: number, v: number, grain: number) {
  // Dense binding transmits very little light. The bulb is brightest at
  // mid-height and the inner folds of the fabric are closer to it.
  const light = v < .032 || v > .968 ? .12 : 1 / (1 + 8 * (v - .52) ** 2)
  const fold = .79 - .19 * Math.cos(36 * tau * u)
  return light * fold * (.9 + grain * .2)
}

// A turned stoneware base with a brass neck and an open, pleated linen shade.
// The shade's two hems and folds are modelled so they survive a close-up.
function fixture(stone: THREE.Texture, glow: THREE.Texture | null) {
  const group = new THREE.Group()
  const turn = (profile: [number, number][], material: THREE.MeshStandardMaterialParameters, segments = 36): THREE.Mesh => {
    const shape = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments)
    const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial(material))
    mesh.receiveShadow = true
    mesh.castShadow = true
    group.add(mesh)
    return mesh
  }
  // Slight throwing ridges catch the window highlights through the glaze.
  const clay = new THREE.SplineCurve([
    [0, 0], [.05, 0], [.051, .009], [.058, .012], [.069, .025], [.078, .05],
    [.08, .08], [.078, .103], [.073, .12], [.064, .139], [.045, .16],
    [.034, .17], [.029, .181], [.029, .194], [.025, .197], [0, .197],
  ].map(([r, y]) => new THREE.Vector2(r, y)))
  const profile: [number, number][] = clay.getPoints(90).map(({ x, y }) => {
    const ridge = y > .012 && y < .17 ? .00022 * Math.sin(y * 550 + Math.sin(y * 111)) : 0
    return [x + ridge, Math.max(0, y)]
  })
  turn(profile, { color: '#99aaa0', map: stone, roughness: .27 }, 48).name = 'Stoneware'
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
    emissive: '#ffcb89', emissiveIntensity: glow ? 1.65 : 0, emissiveMap: glow,
  }, 72)
  shade.name = 'Shade'
  const positions = shade.geometry.getAttribute('position')
  // LatheGeometry assigns equal UV spans to the hems and the full panel.
  const uv = shade.geometry.getAttribute('uv')
  for (let i = 0; i < positions.count; i++) {
    uv.setY(i, (positions.getY(i) - bottom) / (top - bottom))
  }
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

interface BedsideDecor {
  vase: THREE.Object3D
  books: THREE.Object3D
}

function tabletop(geo: Geometry, it: FurnitureItem, decor: BedsideDecor) {
  // Leave the rounded edges and the strip above the drawer pulls clear.
  if (it.w < .42 || it.d < .4) return
  const vase = it.z < 0
  const prop = (vase ? decor.vase : decor.books).clone()
  // The foliage clears the 12 cm shade radius. The low books tuck
  // underneath the shade, 6 cm from the axis of the 4.9 cm lamp base.
  const [x, z] = vase ? toWorld(it, -.098, .139) : toWorld(it, .022, .116)
  prop.position.set(x, it.h, z)
  prop.rotation.y = it.rot * Math.PI / 180
  prop.scale.setScalar(vase ? .68 : .88)

  // Check the full rotated silhouette, including leaves. Allow for the
  // lowest finished ceiling, even if a rafter runs across the tabletop.
  const { min, max } = new THREE.Box3().setFromObject(prop)
  const edge = Math.max(Math.abs(min.z), Math.abs(max.z))
  if (min.x < 0 || max.x > geo.L || edge > geo.KZ || max.y + .01 > roofY(geo, edge) - geo.BOARD_DY) return
  return prop
}

/** Dress the existing light sources, outside the measured and pickable furniture groups.
 * Leave just the original light where there is no room for either shade. */
export function bedsideFixtures(
  geo: Geometry, board: readonly number[], items: readonly Item[], spots: readonly LampSpot[], lit: boolean, hidden: string | null,
  template?: THREE.Object3D, decor?: BedsideDecor,
) {
  const fixtures = new THREE.Group()
  let stone: THREE.Texture | undefined
  let glow: THREE.Texture | undefined
  for (const it of items) {
    if (it.type !== 'nightstand' || it.id === hidden) continue
    const { x, z, h } = it
    const scale = bedsideScale(geo, board, it, template ? BEDROOM_LAMP : undefined)
    if (!scale) continue
    const y = h + (template ? BEDROOM_LAMP.rise : TABLE_LAMP_RISE) * scale
    if (!spots.some(s => s.kind === 'table' && s.at[0] === x && s.at[2] === z && s.at[1] === y)) continue
    if (template) {
      const lamp = template.clone()
      lamp.scale.setScalar(scale)
      lamp.position.set(x, h, z)
      if (lit) lamp.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !['Shade', 'Opal'].includes(o.material.name)) return
        o.material = o.material.clone()
        o.material.emissive.set('#ffcb89')
        o.material.emissiveIntensity = o.material.name === 'Shade' ? .85 : 2
      })
      fixtures.add(lamp)
      const prop = decor && tabletop(geo, it, decor)
      if (prop) fixtures.add(prop)
      continue
    }
    stone = stone?.clone() ?? mask(glaze)
    if (lit) glow = glow?.clone() ?? mask(linen)
    const lamp = fixture(stone, glow ?? null)
    lamp.scale.setScalar(scale)
    lamp.position.set(x, h, z)
    fixtures.add(lamp)
  }
  return fixtures
}
