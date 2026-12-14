import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { isBedroomPack } from '../bedroomPack'
import { cspImages, freeModel, prepareModel } from './models'

export interface Bedroom {
  bed: THREE.Object3D
  nightstand: THREE.Object3D
  rug: THREE.Object3D
  lamp: THREE.Object3D
  oak: THREE.MeshStandardMaterial
  plaster: THREE.MeshStandardMaterial
  dispose(): void
}

// This export has no external references. Block URL loads even if a future
// version accidentally includes one. Decode embedded JPEGs like public models.
export async function decodeBedroom(bytes: ArrayBuffer, anisotropy: number): Promise<Bedroom> {
  if (typeof createImageBitmap === 'undefined' || !(await isBedroomPack(bytes))) throw new Error('Unsupported bedroom pack')
  const manager = new THREE.LoadingManager()
  manager.setURLModifier(() => { throw new Error('External asset') })
  let failed = false
  manager.onError = () => { failed = true }
  const { scene } = await new GLTFLoader(manager).register(cspImages).parseAsync(bytes, '')
  const part = (name: string) => {
    const node = scene.getObjectByName(name)
    if (!node) throw new Error('Missing bedroom model')
    return node
  }
  const surface = (name: string) => {
    const node = part(name)
    if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)
      || !node.material.map || !node.material.normalMap) throw new Error('Missing bedroom finish')
    return node.material
  }
  try {
    prepareModel(scene, anisotropy)
    // Approximate the study's colour curves and saturation nodes that
    // glTF cannot carry. A material may be shared across several meshes.
    const colours: Record<string, [number, number, number]> = {
      Rose: [.74, 1.02, 1.83], Ivory: [1.35, 1.37, 1.4], Ash: [1, 1.12, 1.27],
      Amber: [.93, 1.14, 1.36], Rattan: [.95, .98, 1.05],
    }
    // GLTFLoader may resolve even after an individual texture failed.
    scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      const m: THREE.MeshStandardMaterial = node.material
      if (colours[m.name]) m.color.setRGB(...colours[m.name])
      if (['Rose', 'Stone', 'Flax', 'Ivory', 'Ash', 'Turned'].includes(m.name) && (!m.map || !m.normalMap)) failed = true
      if (m.name === 'Rattan' && !m.map) failed = true
    })
    if (failed) throw new Error('Missing bedroom texture')
    return {
      bed: part('Bed160'), nightstand: part('Nightstand'), rug: part('Rug'), lamp: part('TableLamp'),
      oak: surface('AmberOak'), plaster: surface('Plaster'), dispose: () => freeModel(scene),
    }
  } catch (error) {
    freeModel(scene)
    throw error
  }
}

export function useBedroom(bytes: ArrayBuffer | undefined, anisotropy: number, onError?: () => void) {
  const [loaded, setLoaded] = useState<{ bytes: ArrayBuffer; bedroom: Bedroom }>()
  useEffect(() => {
    if (!bytes) {
      setLoaded(undefined)
      return
    }
    let cancelled = false
    let current: Bedroom | undefined
    void decodeBedroom(bytes, anisotropy).then((bedroom) => {
      if (cancelled) return bedroom.dispose()
      current = bedroom
      setLoaded({ bytes, bedroom })
    }, () => {
      if (!cancelled) onError?.()
    })
    return () => {
      cancelled = true
      current?.dispose()
    }
  }, [bytes, anisotropy, onError])
  return loaded && loaded.bytes === bytes ? loaded.bedroom : undefined
}
