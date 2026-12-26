// @vitest-environment jsdom
// "Compass and place" (plan 144, new form in plan 212): both belong to the
// shared plan. The slider goes round by single degrees; latitude and longitude
// keep one decimal, inside Sweden's range, and ignore what is not a number.
import { useState } from 'react'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { examplePlan, type PlanV2 } from '../../../lib/husplanen/plan'
import { render } from '../renderEn'
import SiteDrawer from './SiteDrawer'

afterEach(cleanup)

function Harness({ onPlan }: { onPlan?: (p: PlanV2) => void }) {
  const [plan, setPlan] = useState(examplePlan())
  return <SiteDrawer plan={plan} onChange={(p) => { setPlan(p); onPlan?.(p) }} />
}
const slider = () => screen.getByRole('slider', { name: 'The garden end points' })

describe('Compass and place', () => {
  it('shows which way the garden end points, in words', () => {
    render(<Harness />)
    expect(slider()).toHaveValue('90')
    expect(slider()).toHaveAttribute('aria-valuetext', 'east, 90°')
    expect(screen.getByText('east, 90°')).toBeInTheDocument()
    expect(screen.getByLabelText('Latitude')).toHaveValue('59,3')
    expect(screen.getByLabelText('Longitude')).toHaveValue('18')
  })

  it('turns all the way round by single degrees and updates the shared plan', () => {
    const onPlan = vi.fn()
    render(<Harness onPlan={onPlan} />)
    expect([slider().getAttribute('min'), slider().getAttribute('max'), slider().getAttribute('step')]).toEqual(['0', '359', '1'])
    fireEvent.change(slider(), { target: { value: '0' } })
    expect(onPlan.mock.lastCall![0].options.site).toEqual({ ridgeBearing: 0, lat: 59.3, lon: 18 })
    expect(screen.getByText('north, 0°')).toBeInTheDocument()
    for (const [deg, words] of [[23, 'north-east, 23°'], [202, 'south, 202°'], [203, 'south-west, 203°'], [337, 'north-west, 337°'], [338, 'north, 338°'], [359, 'north, 359°']] as const) {
      fireEvent.change(slider(), { target: { value: String(deg) } })
      expect(onPlan.mock.lastCall![0].options.site.ridgeBearing).toBe(deg)
      expect(screen.getByText(words)).toBeInTheDocument()
    }
  })

  it('keeps latitude and longitude to one decimal in range, on commit, and ignores garbage', async () => {
    const onPlan = vi.fn()
    render(<Harness onPlan={onPlan} />)
    const lat = screen.getByLabelText('Latitude')
    await userEvent.clear(lat)
    await userEvent.type(lat, '72,46')
    expect(onPlan).not.toHaveBeenCalled() // typing alone is not a change
    await userEvent.tab()
    expect(onPlan.mock.calls[0][0].options.site.lat).toBe(69)
    const lon = screen.getByLabelText('Longitude')
    await userEvent.clear(lon)
    await userEvent.tab()
    expect(onPlan).toHaveBeenCalledTimes(1)
    expect(lon).toHaveValue('18')
    await userEvent.clear(lon)
    await userEvent.type(lon, '17.54{Enter}')
    expect(onPlan.mock.calls[1][0].options.site.lon).toBe(17.5)
    expect(lon).toHaveValue('17,5')
  })
})
