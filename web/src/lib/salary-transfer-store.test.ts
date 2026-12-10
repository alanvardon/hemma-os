import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createSupabaseMock } from './testSupabaseMock'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
const mock = () => holder.current

import { confirm, list, resendEmail, SalaryTransferError, undo } from './salary-transfer-store'

const TABLE = 'salary_transfer_confirmations'

beforeEach(() => {
  mock().tables[TABLE] = []
  mock().control.fail = false
  mock().control.failing.clear()
  mock().control.errors = {}
  mock().control.rpcHandlers = {}
})

describe('list', () => {
  it('keys parsed rows by submission id and drops malformed ones', async () => {
    mock().tables[TABLE] = [
      { submission_id: 's1', requested_at: '2026-11-25T08:00:00Z', confirmed_at: null, confirmed_from: null, confirmed_amount: null, confirmed_via: null },
      { submission_id: 's2', requested_at: null, confirmed_at: '2026-11-27T09:00:00Z', confirmed_from: 'a', confirmed_amount: 4250, confirmed_via: 'app' },
      { submission_id: 's3', requested_at: null, confirmed_at: null, confirmed_from: null, confirmed_amount: null, confirmed_via: null },
      { submission_id: 's4', requested_at: '2026-11-25T08:00:00Z', confirmed_at: '2026-11-27T09:00:00Z', confirmed_from: 'a', confirmed_amount: '4250', confirmed_via: 'app' },
    ]
    const map = await list()
    expect([...map.keys()]).toEqual(['s1', 's2'])
    expect(map.get('s2')).toMatchObject({ confirmed_from: 'a', confirmed_amount: 4250, confirmed_via: 'app' })
  })

  it('throws on a failed read, so the UI can show no status instead of a guess', async () => {
    mock().control.failing.add(TABLE)
    await expect(list()).rejects.toBeInstanceOf(SalaryTransferError)
  })
})

describe('confirm', () => {
  it('passes the figure the user saw and returns the server answer', async () => {
    const handler = vi.fn(() => ({ status: 'confirmed', confirmed_at: '2026-11-27T09:00:00Z' }))
    mock().control.rpcHandlers.confirm_salary_transfer = handler
    await expect(confirm('sub-1', 'a', 4250)).resolves.toEqual({ status: 'confirmed', confirmed_at: '2026-11-27T09:00:00Z' })
    expect(handler).toHaveBeenCalledWith({ p_submission_id: 'sub-1', p_expected_from: 'a', p_expected_amount: 4250 })
  })

  it('surfaces the Postgres code (40001 figure changed, 42501 not the payer)', async () => {
    mock().control.failing.add('confirm_salary_transfer')
    mock().control.errors.confirm_salary_transfer = { message: 'changed', code: '40001' }
    await expect(confirm('sub-1', 'a', 4250)).rejects.toMatchObject({ code: '40001' })
    mock().control.errors.confirm_salary_transfer = { message: 'nope', code: '42501' }
    await expect(confirm('sub-1', 'a', 4250)).rejects.toMatchObject({ code: '42501' })
  })

  it('throws on an unexpected answer', async () => {
    mock().control.rpcHandlers.confirm_salary_transfer = () => ({ status: 'maybe' })
    await expect(confirm('sub-1', 'a', 4250)).rejects.toThrow(/Unexpected/)
  })
})

describe('undo', () => {
  it.each(['undone', 'not_confirmed'])('returns %s', async (answer) => {
    const handler = vi.fn(() => answer)
    mock().control.rpcHandlers.undo_salary_transfer_confirmation = handler
    await expect(undo('sub-1')).resolves.toBe(answer)
    expect(handler).toHaveBeenCalledWith({ p_submission_id: 'sub-1' })
  })

  it('throws with the code on failure and on an unexpected answer', async () => {
    mock().control.failing.add('undo_salary_transfer_confirmation')
    mock().control.errors.undo_salary_transfer_confirmation = { message: 'nope', code: '42501' }
    await expect(undo('sub-1')).rejects.toMatchObject({ code: '42501' })
    mock().control.failing.clear()
    mock().control.rpcHandlers.undo_salary_transfer_confirmation = () => 'gone'
    await expect(undo('sub-1')).rejects.toThrow(/Unexpected/)
  })
})

describe('resendEmail', () => {
  it.each(['queued', 'already_queued'])('returns %s', async (answer) => {
    const handler = vi.fn(() => answer)
    mock().control.rpcHandlers.request_salary_transfer_email = handler
    await expect(resendEmail('sub-1')).resolves.toBe(answer)
    expect(handler).toHaveBeenCalledWith({ p_submission_id: 'sub-1' })
  })

  it('throws on an RPC error and on an unexpected answer', async () => {
    mock().control.failing.add('request_salary_transfer_email')
    await expect(resendEmail('sub-1')).rejects.toBeInstanceOf(SalaryTransferError)
    mock().control.failing.clear()
    mock().control.rpcHandlers.request_salary_transfer_email = () => 'sent'
    await expect(resendEmail('sub-1')).rejects.toThrow(/Unexpected/)
  })
})
