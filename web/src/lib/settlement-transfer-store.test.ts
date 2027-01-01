import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
const mock = () => holder.current

import { confirm, list, remind, SettlementTransferError, undo } from './settlement-transfer-store'

const TABLE = 'monthend_transfer_confirmations'
const AT = '2026-12-03T09:00:00Z'
beforeEach(() => {
  mock().tables[TABLE] = []
  Object.assign(mock().control, { failing: new Set(), errors: {}, rpcHandlers: {} })
})

describe('list', () => {
  it('by settlement, without the broken ones', async () => {
    mock().tables[TABLE] = [
      { payment_id: 'p1', requested_at: AT, confirmed_at: null, confirmed_from: null, confirmed_amount: null },
      { payment_id: 'p2', requested_at: AT, confirmed_at: AT, confirmed_from: 'b', confirmed_amount: '70' },
    ]
    expect([...(await list()).keys()]).toEqual(['p1'])
  })
  it('a failed read is an error, not "nobody has confirmed"', async () => {
    mock().control.failing.add(TABLE)
    await expect(list()).rejects.toBeInstanceOf(SettlementTransferError)
  })
})

describe('the three that write', () => {
  const calls = [
    ['confirm_monthend_transfer', () => confirm('p1', 'b', 70.25), { p_payment_id: 'p1', p_expected_from: 'b', p_expected_amount: 70.25 }, { status: 'confirmed', confirmed_at: AT }],
    ['undo_monthend_transfer_confirmation', () => undo('p1'), { p_payment_id: 'p1' }, 'undone'],
    ['request_monthend_transfer_email', () => remind('p1'), { p_payment_id: 'p1' }, 'queued'],
  ] as const
  it.each(calls)('%s: what is sent, a refusal with its code, and an answer that says nothing', async (name, run, args, answer) => {
    const handler = vi.fn((_args: unknown): unknown => answer)
    mock().control.rpcHandlers[name] = handler
    await run()
    expect(handler).toHaveBeenCalledWith(args)
    handler.mockReturnValue(null)
    await expect(run()).rejects.toThrow('Unexpected response')
    mock().control.failing.add(name)
    mock().control.errors[name] = { message: 'no', code: '42501' }
    await expect(run()).rejects.toMatchObject({ name: 'SettlementTransferError', code: '42501' })
  })
  it('says when an email is already on its way', async () => {
    mock().control.rpcHandlers.request_monthend_transfer_email = () => 'already_queued'
    expect(await remind('p1')).toBe('already_queued')
  })
})
