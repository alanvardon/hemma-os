// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mode = vi.hoisted(() => ({ demoMode: false, setDemoMode: vi.fn() }))
vi.mock('../lib/demo/mode', () => ({ get demoMode() { return mode.demoMode }, setDemoMode: mode.setDemoMode }))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  return { supabase: createSupabaseMock().supabase }
})

import { activateSyncIdentity } from '../lib/sync'
import DemoBanner from './DemoBanner'
import HouseholdMenu from './HouseholdMenu'
import { ConfirmProvider } from './useConfirm'

const openDialog = () => { render(<HouseholdMenu />); fireEvent.click(screen.getByRole('button', { name: 'Hushåll' })) }
const theSwitch = () => screen.getByRole('switch', { name: 'Visa påhittade uppgifter' })

describe('demo mode', () => {
  beforeEach(() => {
    mode.demoMode = false
    mode.setDemoMode.mockReset()
    activateSyncIdentity({ userId: 'user-1', householdId: 'house-1' })
  })
  afterEach(cleanup)

  it('is turned on in the household dialog', () => {
    openDialog()
    expect(theSwitch()).not.toBeChecked()
    fireEvent.click(theSwitch())
    expect(mode.setDemoMode).toHaveBeenCalledWith(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says so when the device can’t store the choice', () => {
    mode.setDemoMode.mockImplementation(() => { throw new Error('full') })
    openDialog()
    fireEvent.click(theSwitch())
    expect(screen.getByRole('alert')).toHaveTextContent('Demoläget kunde inte startas')
  })

  it('asks before the dialog shows the real figures again', () => {
    mode.demoMode = true
    openDialog()
    expect(theSwitch()).toBeChecked()
    fireEvent.click(theSwitch())
    expect(mode.setDemoMode).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(theSwitch()).toBeChecked()
    fireEvent.click(theSwitch())
    fireEvent.click(screen.getByRole('button', { name: 'Visa riktiga uppgifter' }))
    expect(mode.setDemoMode).toHaveBeenCalledWith(false)
  })

  it('has no way to sign out, invite or leave from the made-up account', () => {
    openDialog()
    for (const name of ['Logga ut', 'Bjud in', 'Lämna']) expect(screen.getByRole('button', { name })).toBeInTheDocument()
    cleanup()
    mode.demoMode = true
    openDialog()
    for (const name of ['Logga ut', 'Bjud in', 'Lämna']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  })

  it('leaves from the banner only after a yes', async () => {
    render(<ConfirmProvider><DemoBanner /></ConfirmProvider>)
    expect(screen.getByRole('status')).toHaveTextContent('Demoläge: alla uppgifter är påhittade')
    expect(document.documentElement).toHaveClass('has-offline-banner')
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Avbryt' }))
    await waitFor(() => expect(mode.setDemoMode).not.toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Visa riktiga uppgifter' }))
    await waitFor(() => expect(mode.setDemoMode).toHaveBeenCalledWith(false))
  })
})
