// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportRead, setReadOwner } from '../lib/read-status'
import { reloadApp } from '../lib/version'
import { LanguageProvider } from './LanguageProvider'
import OfflineBanner from './OfflineBanner'

vi.mock('../lib/version', () => ({ reloadApp: vi.fn() }))

const STALE = 'Kunde inte hämta det senaste. Du ser den senast sparade versionen.'
const OFFLINE = 'Offline — ändringar sparas lokalt och synkas när du är online igen.'
const read = (resource: string, source: 'cloud' | 'pending' | 'failed') => act(() => { reportRead(resource, source) })
const goOnline = (value: boolean) => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
  act(() => { window.dispatchEvent(new Event(value ? 'online' : 'offline')) })
}

describe('OfflineBanner', () => {
  let originalOnLine: PropertyDescriptor | undefined

  beforeEach(() => {
    originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
  })

  afterEach(() => {
    if (originalOnLine) Object.defineProperty(window.navigator, 'onLine', originalOnLine)
    // Start the next test with nothing failed.
    act(() => { setReadOwner({ userId: 'u', householdId: 'next' }); setReadOwner(null) })
    vi.mocked(reloadApp).mockClear()
  })

  it('renders nothing while online', () => {
    render(<OfflineBanner />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the offline message once the browser reports offline', () => {
    render(<OfflineBanner />)
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Offline — ändringar sparas lokalt och synkas när du är online igen.',
    )
  })

  it('reserves layout space while offline and releases it on reconnect', () => {
    render(<OfflineBanner />)
    const root = document.documentElement

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(root.classList.contains('has-offline-banner')).toBe(true)
    expect(root.style.getPropertyValue('--offline-banner-h')).not.toBe('')

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(root.classList.contains('has-offline-banner')).toBe(false)
    expect(root.style.getPropertyValue('--offline-banner-h')).toBe('')
  })

  it('says a read failed, with a button that reloads the app, until the next good read', () => {
    render(<OfflineBanner />)
    read('house_items', 'failed')
    expect(screen.getByRole('status')).toHaveTextContent(STALE)
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)

    read('house_items', 'pending')
    expect(screen.getByRole('status')).toHaveTextContent(STALE)
    read('house_items', 'cloud')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says it in English', () => {
    render(<LanguageProvider initial="en"><OfflineBanner /></LanguageProvider>)
    read('salary_submissions', 'failed')
    expect(screen.getByRole('status')).toHaveTextContent('Could not fetch the latest data. You are seeing the last saved version.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows only the offline message, without a button, while offline', () => {
    render(<OfflineBanner />)
    read('house_items', 'failed')
    goOnline(false)
    expect(screen.getByRole('status')).toHaveTextContent(OFFLINE)
    expect(screen.queryByText(STALE)).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    goOnline(true)
    expect(screen.getByRole('status')).toHaveTextContent(STALE)
  })

  it('forgets a failed read when the household changes', () => {
    act(() => { setReadOwner({ userId: 'u', householdId: 'a' }) })
    render(<OfflineBanner />)
    read('house_items', 'failed')
    act(() => { setReadOwner({ userId: 'u', householdId: 'b' }) })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('leaves month-end items to the card Månadsavslut already has', () => {
    render(<OfflineBanner />)
    read('monthend_items', 'failed')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(document.documentElement.classList.contains('has-offline-banner')).toBe(false)
    read('monthend_payments', 'failed')
    expect(screen.getByRole('status')).toHaveTextContent(STALE)
  })

  it('reserves layout space for a failed read and releases it, also when it follows offline', () => {
    const root = document.documentElement
    const reserved = () => [root.classList.contains('has-offline-banner'), root.style.getPropertyValue('--offline-banner-h') !== '']
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    height.mockReturnValue(46)
    render(<OfflineBanner />)
    read('house_items', 'failed')
    expect(reserved()).toEqual([true, true])
    height.mockReturnValue(31)
    goOnline(false)
    expect(root.style.getPropertyValue('--offline-banner-h')).toBe('31px')
    height.mockReturnValue(46)
    goOnline(true)
    expect(root.style.getPropertyValue('--offline-banner-h')).toBe('46px')
    read('house_items', 'cloud')
    expect(reserved()).toEqual([false, false])
    height.mockRestore()
  })
})
