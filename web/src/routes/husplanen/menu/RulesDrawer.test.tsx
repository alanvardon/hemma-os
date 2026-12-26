// @vitest-environment jsdom
// Plan 146, new form in plan 212: the building rules drawer. The example plan's
// turning stairs leave 164 cm of free height above someone on the existing
// stairs below (under 200 cm), and its three window sills pass. What fails and
// what the model cannot tell is open from the start; the rest is a press away.
import { useState } from 'react'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../../lib/husplanen/attic'
import { examplePlan } from '../../../lib/husplanen/plan'
import { checkRules, RULES_SOURCE, type RuleResult } from '../../../lib/husplanen/rules'
import { render } from '../renderEn'
import { ruleKey } from '../rulesText'
import RulesDrawer from './RulesDrawer'

afterEach(cleanup)

const plan = examplePlan()
const rules = checkRules(deriveGeometry(plan.options.attic), plan)
const count = (status: RuleResult['status']) => rules.filter((r) => r.status === status).length

function Harness({ onLocate = () => {} }: { onLocate?: (r: RuleResult) => void }) {
  const [at, setAt] = useState<string | null>(null)
  return (
    <RulesDrawer
      rules={rules}
      items={plan.items}
      selectedId={null}
      onSelect={() => {}}
      onLocate={(r) => {
        setAt((k) => (k === ruleKey(r) ? null : ruleKey(r)))
        onLocate(r)
      }}
      locatedKey={at}
      fixList={<p>The fixes</p>}
    />
  )
}

const group = (name: RegExp) => screen.getByRole('button', { name })

describe('Building rules', () => {
  it('groups the rules by how they went, with how many in each, and opens what needs a look', () => {
    render(<Harness />)
    expect(group(/^Does not meet the rules/)).toHaveTextContent(String(count('fail')))
    expect(group(/^Does not meet the rules/)).toHaveAttribute('aria-expanded', 'true')
    expect(group(/^The model cannot tell/)).toHaveTextContent(String(count('unknown')))
    expect(group(/^The model cannot tell/)).toHaveAttribute('aria-expanded', 'true')
    expect(group(/^OK/)).toHaveTextContent(String(count('ok')))
    expect(group(/^OK/)).toHaveAttribute('aria-expanded', 'false')
    expect(group(/^Judged case by case/)).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows what fails with whose it is, the numbers and the paragraph', () => {
    render(<Harness />)
    const row = screen.getByText(/Free height 164 cm/).closest('.vp-rule') as HTMLElement
    expect(within(row).getByText('Turning stairs')).toBeTruthy()
    expect(row.textContent).toContain('above someone on the existing stairs below')
    expect(row.textContent).toContain('200')
    expect(row.textContent).toContain('BFS 2024:9 2 kap. 25 §')
  })

  it('rows that say the same are one row with how many there are', async () => {
    render(<Harness />)
    expect(screen.queryByText(/Sill 100 cm above the floor/)).toBeNull()
    await userEvent.click(group(/^OK/))
    const sill = screen.getByText(/Sill 100 cm above the floor — at most 120 cm allowed/)
    expect(sill.closest('.vp-rule')).toHaveTextContent('Roof window × 3')
    await userEvent.click(group(/^Judged case by case/))
    expect(screen.getByText(/change of use is for the kommun to decide/)).toBeTruthy()
    await userEvent.click(group(/^OK/))
    expect(screen.queryByText(/Sill 100 cm above the floor/)).toBeNull()
  })

  it('says which rules these are', () => {
    render(<Harness />)
    expect(screen.getByText(RULES_SOURCE)).toBeTruthy()
  })

  it('a row with a place shows it, with its fixes under it, and hides it again', async () => {
    const onLocate = vi.fn()
    render(<Harness onLocate={onLocate} />)
    const row = screen.getByRole('button', { name: /^Show where: Does not meet the rules\. Turning stairs\. Free height 164 cm/ })
    expect(row).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(row)
    expect(onLocate).toHaveBeenLastCalledWith(rules.find((r) => r.status === 'fail'))
    expect(row).toHaveAttribute('aria-pressed', 'true')
    expect(within(row.closest('li')!).getByText('The fixes')).toBeTruthy()
    await userEvent.click(row)
    expect(row).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText('The fixes')).toBeNull()
  })

  it('pressing a row for several things goes from one to the next, and then hides', async () => {
    const onLocate = vi.fn()
    render(<Harness onLocate={onLocate} />)
    await userEvent.click(group(/^OK/))
    const row = screen.getByRole('button', { name: /Sill 100 cm above the floor/ })
    const windows = plan.items.filter((i) => i.type === 'skylight').map((i) => i.id)
    for (let i = 0; i < windows.length + 1; i++) await userEvent.click(row)
    expect(onLocate.mock.calls.map(([r]) => r.itemId)).toEqual([...windows, windows.at(-1)])
    expect(row).toHaveAttribute('aria-pressed', 'false')
  })
})
