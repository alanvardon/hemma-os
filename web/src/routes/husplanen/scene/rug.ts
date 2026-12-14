import * as THREE from 'three'
import { rb } from './util'

/** One pair of linear, tileable maps per scene. A tuft spans about 4 mm.
 * Stagger the knots and derive the normals from the same fibres as the dye. */
export function woolMaterial(maxAnisotropy: number) {
  const size = 256
  const pile = new Float32Array(size * size)
  const colour = new Uint8Array(4 * pile.length)
  const normal = new Uint8Array(4 * pile.length)
  let seed = 87
  function noise() {
    seed = Math.imul(1664525, seed) + 1013904223 >>> 0
    return seed / 2 ** 32
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = size * y + x
      const value = noise()
      const left = (x + (y % 4 < 2 ? 0 : 2)) % 4
      const tuft = left && x ? pile[i - 1] : noise()
      pile[i] = .65 * tuft + .35 * value
      colour.fill(95 + 148 * pile[i] + 12 * value, 4 * i, 4 * i + 3)
      colour[4 * i + 3] = 255
    }
  }
  for (let i = 0; i < pile.length; i++) {
    const x = i % size, y = Math.floor(i / size)
    const dx = pile[y * size + (x + size - 1) % size] - pile[y * size + (x + 1) % size]
    const dy = pile[(i + pile.length - size) % pile.length] - pile[(i + size) % pile.length]
    const s = 127 / Math.sqrt(1 + dx * dx + dy * dy)
    normal[4 * i] = 128 + dx * s
    normal[4 * i + 1] = 128 + dy * s
    normal[4 * i + 2] = 128 + s
    normal[4 * i + 3] = 255
  }
  function tile(data: Uint8Array) {
    const t = new THREE.DataTexture(data, size, size)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.setScalar(1 / .32)
    t.anisotropy = Math.min(maxAnisotropy, 8)
    t.generateMipmaps = true
    t.magFilter = THREE.LinearFilter
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.needsUpdate = true
    return t
  }
  const map = tile(colour), normalMap = tile(normal)
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#dac9a9', map, normalMap, vertexColors: true, roughness: .96,
    sheen: .38, sheenRoughness: .85, sheenColor: '#f5ead7',
  })
  mat.addEventListener('dispose', () => { map.dispose(); normalMap.dispose() })
  return mat
}

/** Rounded binding around a shallow cut pile. The four facets of each motif
 * meet at its crown, with contrasting nap directions along the border. */
export function wovenRug(w: number, d: number, mat: THREE.Material) {
  const binding = rb(w, .009, d, .003, mat, 0, .0045, 0)
  const edge = new THREE.BufferAttribute(new Float32Array(binding.geometry.attributes.position.count * 4), 4)
  for (let i = 0; i < edge.count; i++) edge.setXYZW(i, .75, .73, .68, 1)
  binding.geometry.setAttribute('color', edge)

  const width = w - .016, depth = d - .016
  const nx = Math.max(1, Math.round(width / .14)), nz = Math.max(1, Math.round(depth / .14))
  const positions: number[] = [], uv: number[] = [], colors: number[] = []
  function point(i: number, j: number, height: number, tone: number) {
    const x = width * (i / nx - .5), z = depth * (j / nz - .5)
    const fringe = i === 0 || j === 0 || i === nx || j === nz
    positions.push(x, fringe ? .009 : height, z)
    uv.push(x, -z)
    colors.push(tone, tone, tone, 1)
  }
  const corners = [[0, 0], [0, 1], [1, 1], [1, 0]]
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const border = i === 0 || j === 0 || i === nx - 1 || j === nz - 1
      const nap = (i + j) % 2 ? -1 : 1
      for (let k = 0; k < 4; k++) {
        const [a, b] = corners[k], [c, e] = corners[(k + 1) % 4]
        const diagonal = k % 2 ? -1 : 1
        const tone = 1 + nap * (border ? .13 * diagonal : .069 + .032 * diagonal)
        point(i + a, j + b, .0105, tone * .96)
        point(i + c, j + e, .0105, tone * .96)
        point(i + .5, j + .5, .012, tone)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  geometry.computeVertexNormals()
  const pile = new THREE.Mesh(geometry, mat)
  pile.castShadow = pile.receiveShadow = true
  return [binding, pile]
}
