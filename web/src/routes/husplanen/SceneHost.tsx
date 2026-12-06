// Mounts the lazy 3D scene behind a Suspense fallback and an error boundary.
// WebGL missing, a context failure or a render error replaces the scene with a
// notice; the panels (and saving) keep working either way. Only type imports
// from ./scene/Scene here, so three.js stays out of the route's own chunk.

import { Component, lazy, Suspense, useMemo, useState, type ReactNode, type Ref } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import { md } from './drawingMessages'
import { makeLabels } from './scene/labels'
import type { SceneHandle, SceneProps } from './scene/Scene'

const Scene = lazy(() => import('./scene/Scene'))

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function Unavailable() {
  const t = useMessages(m).scene
  return (
    <div className="vp-no3d" role="status">
      <p>{t.noWebgl}</p>
      <p>{t.noWebglHelp}</p>
    </div>
  )
}

export default function SceneHost(props: Omit<SceneProps, 'ref' | 'labels'> & { sceneRef?: Ref<SceneHandle> }) {
  const { sceneRef, ...rest } = props
  const t = useMessages(m).scene
  const sceneText = useMessages(md).scene
  const labels = useMemo(() => makeLabels(sceneText), [sceneText])
  const [gl] = useState(webglAvailable)
  if (!gl) return <Unavailable />
  return (
    <Boundary fallback={<Unavailable />}>
      <Suspense fallback={<div className="vp-loading3d" role="status">{t.loading}</div>}>
        <Scene {...rest} labels={labels} ref={sceneRef} className="vp-scene" />
      </Suspense>
    </Boundary>
  )
}
