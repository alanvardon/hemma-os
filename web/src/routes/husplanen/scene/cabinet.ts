import { Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D } from 'three'
import { fitModel } from '../../../lib/husplanen/modelFit'

export function studioCabinetFit(w: number, h: number, d: number) {
  return fitModel([{ id: 'private', type: 'nightstand', file: '', size: [.45, .5, .4] }], [w, h, d])
}

// The Studio export stores every board in the same cabinet-local coordinates,
// but its separate UV islands turn the grain vertically across the drawers.
function veneer(geometry: BufferGeometry) {
  const { position, uv } = geometry.attributes
  if (!position || !uv) return
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox!
  const drawer = min.z > .14 && max.x - min.x > .40
  const casing = max.y > .49 || min.y < .01
  const bottom = min.y > .10 && max.y < .124
  if (!drawer && !casing && !bottom) return // retain the interior unwrap

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    if (drawer) {
      // A single cut of veneer across both fronts. Carry grain around
      // the small bevels instead of collapsing their UVs to a line.
      const inset = .176 - z
      uv.setXY(i, .5 + 1.2 * (x + .5 * inset), .95 - 1.65 * (y + inset))
    } else if (bottom) {
      uv.setXY(i, .5 + 1.2 * x, .5 + 1.65 * (z - y))
    } else {
      // Follow the curved case from the centre of its top down each side.
      // The quarter bends have a 10 cm radius about (±.128, .396) metres.
      const dx = Math.max(0, Math.abs(x) - .128)
      const dy = Math.max(0, y - .396)
      const arc = .10 * Math.atan2(dx, dy)
      const along = Math.min(Math.abs(x), .128) + arc + Math.max(0, .396 - y)
      const across = z - Math.hypot(dx, dy) + .1
      uv.setXY(i, .5 + .7 * Math.sign(x) * along, .5 + 1.65 * across)
    }
  }
  // Both maps use this UV set. The pack omits tangents, so three derives
  // the normal-map basis from the corrected coordinates at draw time.
  uv.needsUpdate = true
}

// Inside the Studio case, the two brass pulls sit 16 mm off the veneer.
// Keep the contact at their mounting points in cabinet coordinates so
// moving or resizing either stand carries it along with the hardware.
const satinAsh: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.vertexShader = 'varying vec3 cabinetPos;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\ncabinetPos = position;',
  )
  shader.fragmentShader = 'varying vec3 cabinetPos;\n' + shader.fragmentShader.replace(
    '#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      #ifdef USE_MAP
        // The ash has no roughness scan. Open pores in the darker grain
        // scatter more light than the surrounding polished surface.
        float grain = sampledDiffuseColor.g;
        float pore = clamp((texture2D(map, vMapUv, 2.).g - grain) / .35, -.26, .26);
        diffuseColor.rgb *= 1. - .82 * pore;
        roughnessFactor = clamp(roughnessFactor + .46 * pore - .8 * (grain - .35), .29, .66);
        if (cabinetPos.z > .17) {
          float x = abs(cabinetPos.x);
          float y = abs(abs(cabinetPos.y - .30) - .088);
          float pin = length(vec2(x - .057, y));
          float bar = length(vec2(max(0., x - .065), y));
          diffuseColor.rgb *= 1. - .45 * exp2(-pin / .005) - .18 * exp2(-bar / .014);
        }
      #endif
    `,
  )
}

export function finishStudioCabinet(stand: Object3D) {
  stand.traverse(node => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return
    const m = node.material
    if (m.name === 'Ash') {
      veneer(node.geometry)
      m.onBeforeCompile = satinAsh
      m.normalScale.set(.17, Math.sign(m.normalScale.y) * .17)
      m.roughness = .46
    } else if (m.name === 'Brushed') {
      // A broader highlight keeps the small brass pulls legible in shade.
      m.color.setRGB(.91, .65, .31)
      m.metalness = .72
      m.roughness = .39
    }
  })
}
