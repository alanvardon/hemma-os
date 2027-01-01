// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as TransferStore from '../../lib/settlement-transfer-store'
import { useSettlementTransfers } from './useSettlementTransfers'

vi.mock('../../lib/settlement-transfer-store')
vi.mock('../../components/useConfirm', () => ({ useConfirm: () => vi.fn() }))
vi.mock('../../components/usePersonIdentity', () => ({ usePersonIdentity: () => ({ people: [], myPerson: null, status: 'ready' }) }))

afterEach(() => vi.unstubAllGlobals())

it('leaves the page alone when the answer comes after it is closed', async () => {
  let answer!: (rows: Awaited<ReturnType<typeof TransferStore.list>>) => void
  vi.mocked(TransferStore.list).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  const failed = vi.fn()
  process.on('unhandledRejection', failed)
  const payments: never[] = []
  const { unmount } = renderHook(() => useSettlementTransfers({ payments, undo: {} as never, showToast: vi.fn(), refresh: vi.fn() }))
  expect(TransferStore.list).toHaveBeenCalledOnce()
  unmount()
  // As when a test file is done: React can't update anything without a window.
  vi.stubGlobal('window', undefined)
  answer(new Map())
  await new Promise((resolve) => setTimeout(resolve, 0))
  process.off('unhandledRejection', failed)
  expect(failed).not.toHaveBeenCalled()
})
