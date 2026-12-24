// @vitest-environment jsdom
// Plan 170: who the question belongs to. What it does for each action is tested
// where it is used (Manadsavslut.secondfactor, BankConnectionsDialog,
// BankCallbackHandler).
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { SecondFactorError } from '../lib/second-factor'
import { SecondFactorProvider, useSecondFactor } from './useSecondFactor'

vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  return { supabase: createSupabaseMock().supabase }
})

const outcomes: string[] = []
beforeEach(() => { outcomes.length = 0 })

/** Needs a code at once, like the return from the bank. */
function Asker({ name }: { name: string }) {
  const run = useSecondFactor()
  return (
    <button type="button" onClick={() => {
      void run(async () => { throw new SecondFactorError('mfa_required') }).then((o) => { outcomes.push(`${name} ${o.done ? 'done' : 'stopped'}`) })
    }}>{name}</button>
  )
}
const page = (...names: string[]) => <SecondFactorProvider>{names.map((name) => <Asker key={name} name={name} />)}</SecondFactorProvider>
const question = () => screen.queryByRole('dialog', { name: 'Bekräfta med din autentiseringsapp' })
const press = (name: string) => userEvent.click(screen.getByRole('button', { name, hidden: true }))

it('closes the question with the last one who asked, not with the first', async () => {
  const { rerender } = render(page('shell', 'page'))
  await press('shell')
  await press('page')
  expect(question()).toBeInTheDocument()

  rerender(page('shell'))
  expect(question()).toBeInTheDocument()
  expect(outcomes).toEqual([])

  rerender(page())
  await waitFor(() => expect(question()).not.toBeInTheDocument())
  expect(outcomes).toEqual(['shell stopped', 'page stopped'])
})

it('leaves the question alone when somebody goes who did not ask', async () => {
  const { rerender } = render(page('shell', 'page'))
  await press('shell')
  rerender(page('shell'))
  expect(question()).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
  await waitFor(() => expect(outcomes).toEqual(['shell stopped']))
  // Asked again, the count starts over.
  await press('shell')
  expect(question()).toBeInTheDocument()
  rerender(page())
  await waitFor(() => expect(question()).not.toBeInTheDocument())
})
