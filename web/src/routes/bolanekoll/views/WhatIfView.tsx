import type { ComponentProps } from 'react'
import ProjectionSection from '../sections/ProjectionSection'

/** What a different rate or a larger amortisation would mean. */
export default function WhatIfView(props: ComponentProps<typeof ProjectionSection>) {
  return <ProjectionSection {...props} />
}
