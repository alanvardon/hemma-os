import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter } from 'react-router-dom'
import Bostadskalkyl from '../routes/Bostadskalkyl'

/** Home purchase at its three addresses, as in main.tsx. */
export const purchaseRouter = (path: string) => createMemoryRouter([
  { path: '/', element: <p>start page</p> },
  { path: '/bostadskalkyl', element: <Bostadskalkyl /> },
  { path: '/bostadskalkyl/new', element: <Bostadskalkyl /> },
  { path: '/bostadskalkyl/:id', element: <Bostadskalkyl /> },
], { initialEntries: [path] })

const PARTS = { sale: /^(Sälja|Selling)$/, buy: /^(Köpa|Buying)$/, month: /^(Månad|Month)$/, banks: /^(Banker|Banks)$/ }

/** Opens "All figures" at one of its parts, and gives the panel. */
export async function openFigures(part: keyof typeof PARTS) {
  const user = userEvent.setup({ delay: null })
  await user.click((await screen.findAllByRole('button', { name: /^(Alla uppgifter|All figures)$/ }))[0])
  const panel = await screen.findByRole('dialog', { name: /^(Uppgifter|Figures)$/ })
  await user.click(within(panel).getByRole('radio', { name: PARTS[part] }))
  return panel
}
