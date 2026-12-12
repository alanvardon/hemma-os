import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// Local metres in nightstand-light.glb, before the furniture fit transform.
// The middle shelf faces +z. One mesh for all bindings, boards and page blocks.
export function shelfBooks() {
  const parts: THREE.BufferGeometry[] = []
  let y = .352821
  function book(w: number, d: number, h: number, x: number, z: number, yaw: number, cloth: string, pages: string) {
    function piece(width: number, height: number, depth: number, dx: number, dy: number, dz: number, colour: string) {
      const part = new THREE.BoxGeometry(width, height, depth)
      part.translate(dx, dy, dz).rotateY(yaw).translate(x, y, z)
      const { r, g, b } = new THREE.Color(colour)
      const colours = new THREE.BufferAttribute(new Float32Array(part.attributes.position.count * 4), 4)
      for (let i = 0; i < colours.count; i++) colours.setXYZW(i, r, g, b, 1)
      part.setAttribute('color', colours)
      parts.push(part)
    }
    const board = .0025
    for (const centre of [board / 2, h - board / 2]) piece(w, board, d, 0, centre, 0, cloth)
    piece(w - .007, h - 2 * board, d - .008, 0, h / 2, 0, pages)
    piece(w, h - 2 * board, .004, 0, h / 2, d / 2 - .002, cloth)
    for (const end of [-1, 1]) {
      piece(.002, h - .004, .0005, end * (w / 2 - .016), h / 2, d / 2, '#d6b479')
    }
    y += h
  }
  book(.264, .185, .031, -.044, .079, -.055, '#536779', '#e3d6c1')
  book(.228, .158, .024, -.036, .081, .045, '#c38c61', '#f1e2c6')
  book(.204, .139, .032, -.047, .092, -.14, '#56665a', '#ecdfc8')
  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .83 }))
  mesh.name = 'ShelfBooks'
  return mesh
}
