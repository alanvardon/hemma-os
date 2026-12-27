// Around a part of the page that is loaded when it is first used. If it cannot
// be loaded (no connection, a new version since), the page goes back to where
// it was instead of falling over.

import { Component, type ReactNode } from 'react'

export default class PartBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onFail()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}
