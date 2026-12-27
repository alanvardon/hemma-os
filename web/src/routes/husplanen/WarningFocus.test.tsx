// @vitest-environment jsdom
// "Show where" (Owner 2026-11-29): a warning in Adjust, or a rules
// row that points at a place, is a button. Clicking it selects the item, flies
// the 3D view to the spot (the scene's flyTo with warningFocus's camera) and
// sets the highlight; Esc, Hide, clicking it again or selecting another item
// hides it. The example plan's turning stairs c1 leave 164 cm above someone on
// the existing stairs below ('up-down-head', and the free-height rules row).
import { useRef, useState } from 'react'
import { cleanup, screen } from '@testing-library/react'
import { render } from './renderEn'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../lib/husplanen/attic'
import { examplePlan, type PlanV2 } from '../../lib/husplanen/plan'
import { checkRules } from '../../lib/husplanen/rules'
import { ruleFocus, warningFocus } from '../../lib/husplanen/warningFocus'
import { planWarnings } from '../../lib/husplanen/warnings'
import { computeZones } from '../../lib/husplanen/zones'
import AdjustDrawer from './menu/adjust/AdjustDrawer'
import ListDrawer from './menu/ListDrawer'
import RulesDrawer from './menu/RulesDrawer'
import type { SceneHandle } from './scene/Scene'
import { useWarningFocus } from './useWarningFocus'

afterEach(cleanup)

const base = examplePlan()
const geo = deriveGeometry(base.options.attic)
const DOWN = /Show where: Someone walking down the existing stairs would have only 164 cm/

function Harness({ plan, flyTo, showBelow = () => {} }: { plan: PlanV2; flyTo: SceneHandle['flyTo']; showBelow?: () => void }) {
  const [sel, setSel] = useState<string | null>('c1')
  const sceneRef = useRef({ flyTo } as unknown as SceneHandle)
  const stageRef = useRef<HTMLElement>(null)
  const warnings = planWarnings(geo, plan)
  const rules = checkRules(geo, plan)
  const where = useWarningFocus({ geo, plan, warnings, rules, sceneRef, stageRef, select: setSel, showBelow, beforeShow: () => {}, escBusy: false })
  const item = plan.items.find((i) => i.id === sel)
  const select = (id: string) => {
    setSel(id)
    if (where.itemId !== id) where.hide()
  }
  return (
    <>
      <section ref={stageRef} aria-label="3D view">
        {where.focus && (
          <div data-testid="pill">
            {where.caption}
            <button type="button" onClick={() => where.hide(true)}>Hide</button>
          </div>
        )}
      </section>
      <output data-testid="hl">{where.focus ? JSON.stringify(where.focus) : ''}</output>
      {item && (
        <AdjustDrawer
          geo={geo}
          plan={plan}
          item={item}
          warnings={warnings[item.id] ?? []}
          holesOk={new Set()}
          onPatch={() => {}}
          onSlide={() => {}}
          onDuplicate={() => {}}
          onDelete={() => {}}
          onLocate={(w) => where.locateWarning(item.id, w)}
          locatedCode={where.located?.itemId === item.id ? where.located.code ?? null : null}
        />
      )}
      <RulesDrawer rules={rules} items={plan.items} selectedId={sel} onSelect={select} onLocate={where.locateRule} locatedKey={where.located?.ruleKey ?? null} />
      <ListDrawer geo={geo} plan={plan} zones={computeZones(geo, plan)} problems={new Map()} selectedId={sel} onSelect={select} onAdd={() => {}} />
    </>
  )
}

const hl = () => screen.getByTestId('hl').textContent

describe('Show where', () => {
  it('clicking a warning flies the scene to its spot and sets the highlight', async () => {
    const flyTo = vi.fn()
    render(<Harness plan={base} flyTo={flyTo} />)
    const btn = screen.getByRole('button', { name: DOWN })
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    await userEvent.click(btn)
    const f = warningFocus(geo, base, 'c1', { code: 'up-down-head' })!
    expect(flyTo).toHaveBeenCalledTimes(1)
    expect(flyTo).toHaveBeenCalledWith(f.cam)
    expect(JSON.parse(hl() as string)).toEqual(f)
    expect(screen.getByTestId('pill').textContent).toContain('Headroom above the old stairs')
    expect(screen.getByRole('button', { name: DOWN }).getAttribute('aria-pressed')).toBe('true')
  })

  it('Esc hides it and gives focus back to the warning', async () => {
    render(<Harness plan={base} flyTo={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: DOWN }))
    expect(hl()).not.toBe('')
    await userEvent.keyboard('{Escape}')
    expect(hl()).toBe('')
    expect(screen.queryByTestId('pill')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: DOWN }))
  })

  it('Hide, clicking the same warning again, or selecting another item hides it', async () => {
    render(<Harness plan={base} flyTo={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: DOWN }))
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(hl()).toBe('')
    await userEvent.click(screen.getByRole('button', { name: DOWN }))
    await userEvent.click(screen.getByRole('button', { name: DOWN }))
    expect(hl()).toBe('')
    await userEvent.click(screen.getByRole('button', { name: DOWN }))
    expect(hl()).not.toBe('')
    await userEvent.click(screen.getByRole('button', { name: /^Bed/ }))
    expect(hl()).toBe('')
  })

  it('is keyboard-operable: Tab to the warning, Enter or Space shows it', async () => {
    const flyTo = vi.fn()
    render(<Harness plan={base} flyTo={flyTo} />)
    const btn = screen.getByRole('button', { name: DOWN })
    btn.focus()
    await userEvent.keyboard('{Enter}')
    expect(flyTo).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('{Escape}')
    expect(document.activeElement).toBe(btn)
    await userEvent.keyboard(' ')
    expect(flyTo).toHaveBeenCalledTimes(2)
    expect(hl()).not.toBe('')
  })

  it('a rules row with a place shows it: free height above the old stairs', async () => {
    const flyTo = vi.fn()
    render(<Harness plan={base} flyTo={flyTo} />)
    await userEvent.click(screen.getByRole('button', { name: /Show where: Does not meet the rules\. Turning stairs\. Free height 164 cm/ }))
    const row = checkRules(geo, base).find((r) => r.id === 'stair-free-height' && r.itemId === 'c1')!
    const f = ruleFocus(geo, base, row)!
    expect(flyTo).toHaveBeenCalledWith(f.cam)
    expect(JSON.parse(hl() as string).dims).toEqual(f.dims)
    expect(screen.getByTestId('pill').textContent).toContain('Free height on the stairs')
  })

  it('a spot on the hidden floor below shows the floor below', async () => {
    const showBelow = vi.fn()
    const hidden: PlanV2 = { ...base, options: { ...base.options, below: { ...base.options.below, show: false } } }
    render(<Harness plan={hidden} flyTo={vi.fn()} showBelow={showBelow} />)
    await userEvent.click(screen.getByRole('button', { name: DOWN }))
    expect(showBelow).toHaveBeenCalledTimes(1)
  })
})
