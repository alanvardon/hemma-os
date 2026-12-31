// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDemoStorage } from './mode'

const real = window.localStorage

describe('demo mode on the device', () => {
  beforeEach(() => { real.clear(); vi.resetModules() })
  afterEach(() => { Object.defineProperty(window, 'localStorage', { configurable: true, value: real }) })

  it('is off until it is turned on, and leaves the storage alone', async () => {
    const { demoMode } = await import('./mode')
    expect(demoMode).toBe(false)
    expect(window.localStorage).toBe(real)
  })

  it('stays on when the app is opened again', async () => {
    real.setItem('hemma-demo-mode', '1')
    real.setItem('secret', 'real')
    const { demoMode } = await import('./mode')
    expect(demoMode).toBe(true)
    expect(localStorage.getItem('secret')).toBeNull()
    localStorage.setItem('secret', 'demo')
    localStorage.clear()
    expect(real.getItem('secret')).toBe('real')
  })

  it('stores theme and language on the device, and nothing else', () => {
    const demo = createDemoStorage(real)
    demo.setItem('bostadskalkyl_theme', 'dark')
    demo.setItem('hemma_lang', 'en')
    demo.setItem('budget', '1')
    expect([real.getItem('bostadskalkyl_theme'), real.getItem('hemma_lang'), real.getItem('budget')]).toEqual(['dark', 'en', null])
    expect([demo.length, demo.key(0), demo.key(1)]).toEqual([1, 'budget', null])
    demo.removeItem('budget')
    expect(demo.getItem('budget')).toBeNull()
  })
})
