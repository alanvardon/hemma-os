import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failedReads, reportRead, setReadOwner, subscribeFailedReads } from './read-status'

const A = { userId: 'user-a', householdId: 'house-a' }

beforeEach(() => {
  setReadOwner(null)
  setReadOwner(A)
})

describe('read status', () => {
  it('lists a resource from its failed read until its next good one', () => {
    reportRead('house_items', 'failed')
    reportRead('scenarios', 'failed')
    expect([...failedReads()]).toEqual(['house_items', 'scenarios'])
    reportRead('house_items', 'cloud')
    expect([...failedReads()]).toEqual(['scenarios'])
  })

  it('learns nothing from a read that gave way to unsaved edits', () => {
    reportRead('scenarios', 'pending')
    expect(failedReads().size).toBe(0)
    reportRead('scenarios', 'failed')
    reportRead('scenarios', 'pending')
    expect([...failedReads()]).toEqual(['scenarios'])
  })

  it('gives a new snapshot, and tells listeners, only when the set changes', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeFailedReads(listener)
    const none = failedReads()
    reportRead('scenarios', 'cloud')
    expect(failedReads()).toBe(none)
    expect(listener).not.toHaveBeenCalled()

    reportRead('scenarios', 'failed')
    const one = failedReads()
    expect(one).not.toBe(none)
    expect(none.size).toBe(0) // the old snapshot is not changed behind React's back
    reportRead('scenarios', 'failed')
    expect(failedReads()).toBe(one)
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    reportRead('scenarios', 'cloud')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['another user', { userId: 'user-b', householdId: 'house-a' }],
    ['another household', { userId: 'user-a', householdId: 'house-b' }],
    ['nobody', null],
  ])('is cleared for %s', (_name, next) => {
    reportRead('scenarios', 'failed')
    const listener = vi.fn()
    const unsubscribe = subscribeFailedReads(listener)
    setReadOwner(next)
    expect(failedReads().size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('is kept when the same user and household are activated again', () => {
    reportRead('scenarios', 'failed')
    setReadOwner({ ...A })
    expect([...failedReads()]).toEqual(['scenarios'])
  })
})
