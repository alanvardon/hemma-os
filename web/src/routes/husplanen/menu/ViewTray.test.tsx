// @vitest-environment jsdom
// The View tray (plan 212): the camera, the light (plan 144: the real sun is
// one of them, with its date and time) and what is shown. Everything here is
// for this device, except whether the floor below is shown, which is the plan's.
import { useRef, useState } from 'react'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../../lib/husplanen/attic'
import { cameraPresets } from '../../../lib/husplanen/measure'
import { BELOW_LAMP_DEF, defaultViewPrefs, examplePlan, type PlanV2, type ViewPrefs } from '../../../lib/husplanen/plan'
import { render } from '../renderEn'
import type { SceneHandle } from '../scene/Scene'
import SunControl from '../SunControl'
import { todayMonthDay } from '../viewPrefs'
import ViewTray from './ViewTray'

afterEach(cleanup)

const geo = deriveGeometry(examplePlan().options.attic)
interface Seen { plan?: PlanV2; view?: ViewPrefs }

/** The tray plus the real sun's control, wired like the route wires them. */
function Harness({ seen = {}, start, snapshot = () => true, onCamera = () => {}, onSite = () => {} }: {
  seen?: Seen
  start?: Partial<ViewPrefs>
  snapshot?: SceneHandle['snapshot']
  onCamera?: (id: string) => void
  onSite?: () => void
}) {
  const [plan, setPlan] = useState(examplePlan())
  const [view, setView] = useState<ViewPrefs>({ ...defaultViewPrefs(false, '01-15'), ...start })
  const sceneRef = useRef({ snapshot } as unknown as SceneHandle)
  const onView = (v: ViewPrefs) => { setView(v); seen.view = v }
  return (
    <ViewTray
      geo={geo}
      plan={plan}
      view={view}
      camera="overview"
      sceneRef={sceneRef}
      onCamera={onCamera}
      onView={onView}
      onChange={(p) => { setPlan(p); seen.plan = p }}
      onSite={onSite}
      sun={view.sunMode === 'real' && <SunControl view={view} site={plan.options.site} onView={onView} />}
    />
  )
}
const light = (name: string) => within(screen.getByRole('group', { name: 'Light' })).getByRole('button', { name })
const toggle = (name: string) => screen.getByRole('switch', { name })

describe('Camera', () => {
  it('sends the view to a camera and says which one it stands at', async () => {
    const onCamera = vi.fn()
    render(<Harness onCamera={onCamera} />)
    const cameras = within(screen.getByRole('group', { name: 'Camera' }))
    expect(cameras.getAllByRole('button').map((b) => b.textContent)).toEqual(['Overview', 'Floor plan', 'From the east', 'Eye level', 'Floor below', 'Section'])
    expect(cameras.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(cameras.getByRole('button', { name: 'Eye level' }))
    expect(onCamera).toHaveBeenCalledWith('eye')
  })

  it('draws a small picture of each camera, and draws them again when the light changes', async () => {
    const snapshot = vi.fn<SceneHandle['snapshot']>(() => true)
    render(<Harness snapshot={snapshot} />)
    const presets = Object.values(cameraPresets(geo, examplePlan())).map((pose) => JSON.stringify(pose))
    const drawn = () => new Set(snapshot.mock.calls.map(([pose]) => JSON.stringify(pose)))
    await waitFor(() => expect(drawn()).toEqual(new Set(presets)))
    snapshot.mockClear()
    await userEvent.click(light('Evening'))
    await waitFor(() => expect(drawn().size).toBe(presets.length))
  })
})

describe('Light', () => {
  it('has the real sun after the presets, and no date and time until it is chosen', () => {
    render(<Harness />)
    const names = within(screen.getByRole('group', { name: 'Light' })).getAllByRole('button').map((b) => b.textContent)
    expect(names).toEqual(['Compass and place', 'Morning', 'Midday', 'Evening', 'Overcast', 'Lamps on', 'Real sun'])
    expect(screen.queryByLabelText('Time')).toBeNull()
  })

  it('choosing Real sun shows the slider, starting at today’s date', async () => {
    const seen: Seen = {}
    render(<Harness seen={seen} />)
    await userEvent.click(light('Real sun'))
    expect(light('Real sun')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Time')).toHaveAttribute('step', '15')
    expect(seen.view).toMatchObject({ sunMode: 'real', sun: 'morning', sunDate: todayMonthDay() })
    expect(screen.getByText(/^\d+ \w{3} 12:00 · /)).toBeInTheDocument()
  })

  it('the slider and the date picker move the sun', async () => {
    const seen: Seen = {}
    render(<Harness seen={seen} />)
    await userEvent.click(light('Real sun'))
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '780' } })
    expect(screen.getByText(/13:00 · /)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: `${new Date().getFullYear()}-12-21` } })
    expect(seen.view).toMatchObject({ sunMode: 'real', sunDate: '12-21' })
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '720' } })
    expect(screen.getByText('21 Dec 12:00 · sun 7° high')).toBeInTheDocument()
    expect(screen.getByText('Sunrise 08:43 · Sunset 14:48')).toBeInTheDocument()
  })

  it('choosing a preset leaves the real sun and hides the control', async () => {
    const seen: Seen = {}
    render(<Harness seen={seen} start={{ sunMode: 'real' }} />)
    await userEvent.click(light('Evening'))
    expect(seen.view).toMatchObject({ sunMode: 'preset', sun: 'evening' })
    expect(screen.queryByLabelText('Time')).toBeNull()
  })

  it('leads to the compass', async () => {
    const onSite = vi.fn()
    render(<Harness onSite={onSite} />)
    await userEvent.click(screen.getByRole('button', { name: 'Compass and place' }))
    expect(onSite).toHaveBeenCalledOnce()
  })
})

describe('Show in the view', () => {
  it.each([
    ['Headroom', 'zones'],
    ['Measurements', 'dims'],
    ['Rafters', 'rafters'],
    ['Hide nearest walls', 'cutaway'],
    ['Door swings', 'doorSwings'],
    ['Lock furniture', 'locked'],
  ] as const)('%s goes on and off, on this device only', async (name, key) => {
    const seen: Seen = {}
    render(<Harness seen={seen} />)
    const was = defaultViewPrefs(false, '01-15')[key]
    expect(toggle(name)).toHaveAttribute('aria-checked', String(was))
    await userEvent.click(toggle(name))
    expect(seen.view?.[key]).toBe(!was)
    expect(toggle(name)).toHaveAttribute('aria-checked', String(!was))
    await userEvent.click(toggle(name))
    expect(seen.view?.[key]).toBe(was)
    expect(seen.plan).toBeUndefined()
  })

  it('the hallway lamp is off, or on at the level that is not too bright', async () => {
    const seen: Seen = {}
    render(<Harness seen={seen} start={{ belowLamp: 0.8 }} />)
    expect(toggle('Hallway lamp')).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(toggle('Hallway lamp'))
    expect(seen.view?.belowLamp).toBe(0)
    await userEvent.click(toggle('Hallway lamp'))
    expect(seen.view?.belowLamp).toBe(BELOW_LAMP_DEF)
  })

  it('Best picture quality chooses between the two', async () => {
    const seen: Seen = {}
    render(<Harness seen={seen} />)
    await userEvent.click(toggle('Best picture quality'))
    expect(seen.view?.quality).toBe('fast')
    await userEvent.click(toggle('Best picture quality'))
    expect(seen.view?.quality).toBe('nice')
  })

  it('Floor below is part of the plan', async () => {
    const seen: Seen = {}
    render(<Harness seen={seen} />)
    await userEvent.click(toggle('Floor below'))
    expect(seen.plan?.options.below.show).toBe(false)
    expect(seen.view).toBeUndefined()
  })
})
