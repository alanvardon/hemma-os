// @vitest-environment jsdom
// The app's own stores and the real supabase-js client, started in demo mode on a
// device that holds real data.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const REAL = 'REAL-HOUSEHOLD-DATA'
const device = vi.hoisted(() => {
  const real = window.localStorage
  real.setItem('hemma-demo-mode', '1')
  real.setItem('hemma_lang', 'en')
  real.setItem('bostadskalkyl_salary_log_v1', 'REAL-HOUSEHOLD-DATA')
  real.setItem('sb-localhost-auth-token', 'REAL-HOUSEHOLD-DATA')
  const network = vi.fn(() => Promise.reject(new Error('the network was used')))
  vi.stubGlobal('fetch', network)
  return { real, before: JSON.stringify({ ...real }), network }
})

import { createCvStore } from '../cv-store'
import * as Bank from '../bank-feed-store'
import { claimHousehold, listMembers, pendingInviteStatus } from '../household'
import { loadBudget, saveBudget } from '../hushallsbudget-store'
import * as House from '../huskalendern-store'
import { loadPlans } from '../husplanen-store'
import * as MonthEnd from '../manadsavslut-store'
import * as Mortgage from '../mortgage-store'
import { failedReads } from '../read-status'
import { listDrafts, saveHalf } from '../salary-drafts-store'
import * as Salary from '../salary-store'
import * as Transfer from '../salary-transfer-store'
import { loadScenarios } from '../storage'
import { supabase } from '../supabase'
import { activateSyncIdentity, syncCoordinator } from '../sync'
import { demoMode } from './mode'

beforeAll(async () => {
  const { data } = await supabase.auth.getSession()
  activateSyncIdentity({ userId: data.session!.user.id, householdId: await claimHousehold() })
})
afterAll(() => { vi.unstubAllGlobals() })

describe('demo mode', () => {
  it('replaces the storage of the device, apart from language and theme', () => {
    expect(demoMode).toBe(true)
    expect(localStorage.getItem('bostadskalkyl_salary_log_v1')).toBeNull()
    expect(localStorage.getItem('sb-localhost-auth-token')).toBeNull()
    expect(localStorage.getItem('hemma_lang')).toBe('en')
    expect(JSON.stringify({ ...localStorage })).not.toContain(REAL)
  })

  it('is signed in as a fictional person', async () => {
    expect((await supabase.auth.getUser()).data.user?.email).toBe('kim@example.com')
    expect((await listMembers()).map((m) => [m.display_name, m.slot])).toEqual([['Kim', 'a'], ['Robin', 'b']])
    expect(await pendingInviteStatus()).toBe('none')
  })

  it('fills every tool', async () => {
    expect((await Mortgage.listLoanParts()).length).toBe(3)
    expect((await Mortgage.listPayments()).length).toBe(188)
    expect((await MonthEnd.listItems()).length).toBe(44)
    expect((await Salary.list()).length).toBe(12)
    expect((await House.listItems()).length).toBe(10)
    expect((await loadScenarios()).length).toBe(2)
    expect((await loadPlans()).rows).toHaveLength(1)
    expect((await loadBudget())?.people).toEqual(['Kim', 'Robin'])
    expect(await createCvStore('de300000-0000-4000-8000-00000000000a').load()).toMatchObject({ documents: [{ revision: 1 }], invalidCount: 0 })
    expect(await Bank.listNewInbox()).toHaveLength(5)
    expect(await Bank.syncBanks()).toMatchObject([{ inserted: 0 }])
    expect([...failedReads()]).toEqual([])
  })

  it('saves, changes and deletes, for as long as the page is open', async () => {
    const added = await House.addItem({
      type: 'log', title: 'Bytt lås', category: 'övrigt', date: '2026-12-01', cost: 900, vendor: null, interval_years: null, remind_days: 60, notes: null,
    })
    await House.updateItem(added.id, { cost: 950 })
    expect((await House.listItems()).find((item) => item.id === added.id)?.cost).toBe(950)
    await House.removeItem(added.id)
    expect((await House.listItems()).some((item) => item.id === added.id)).toBe(false)

    const budget = (await loadBudget())!
    await saveBudget({ ...budget, people: ['Kim', 'Alex'] })
    expect((await loadBudget())?.people).toEqual(['Kim', 'Alex'])
    expect(syncCoordinator.getOutbox()).toEqual([])
  })

  it('settles the open month, and takes it back', async () => {
    const { data: before } = await supabase.from('monthend_items').select('id').eq('paid', false)
    const unpaid = (await MonthEnd.listItems()).filter((item) => !item.paid)
    expect(unpaid).toHaveLength(before!.length)
    const { buildSettlement } = await import('../manadsavslut')
    const payment = await MonthEnd.settle(buildSettlement(unpaid, { period_label: 'Demo' }))
    expect((await MonthEnd.listItems()).filter((item) => !item.paid)).toHaveLength(0)
    await MonthEnd.removePayment(payment.id)
    expect((await MonthEnd.listItems()).filter((item) => !item.paid)).toHaveLength(unpaid.length)
  })

  it('changes the bank of the mortgage, takes that back, and deletes a loan', async () => {
    const [mortgage] = await Mortgage.listMortgages()
    const bank = await Mortgage.addBank({ label: 'Andra banken' })
    const changed = await Mortgage.changeMortgageBank({
      old_mortgage_id: mortgage.id, label: 'Nytt avtal', bank_id: bank.id, effective_date: '2099-01-01',
      parts: [{ label: 'Lån', balance: 3_000_000 }],
    })
    expect(await Mortgage.listMortgages()).toHaveLength(2)
    await Mortgage.revertMortgageBankChange(changed.mortgage.id)
    expect(await Mortgage.listMortgages()).toMatchObject([{ id: mortgage.id, archived: false }])
    const [part] = await Mortgage.listLoanParts()
    await Mortgage.removeLoanPart(part.id)
    expect(await Mortgage.listLoanParts()).toHaveLength(2)
    expect((await Mortgage.listPayments()).some((row) => row.loan_part_id === part.id)).toBe(false)
  })

  it('finishes this month’s salaries when Kim adds the missing half', async () => {
    const [robin] = await listDrafts()
    const saved = await saveHalf(robin.month, 'a', [{ label: 'Lön', amount: 50_000 }], null, null)
    expect(saved.status).toBe('finalized')
    const month = (await Salary.list()).find((row) => row.month === robin.month)!
    const robinTotal = robin.income_items.reduce((sum, item) => sum + item.amount, 0)
    expect(month).toMatchObject({ income_a: 50_000, income_b: robinTotal, transfer_from: 'a', transfer_amount: (50_000 - robinTotal) / 2 })
    expect((await Transfer.confirm(month.id!, 'a', month.transfer_amount)).status).toBe('confirmed')
    expect(await Transfer.undo(month.id!)).toBe('undone')
    await expect(Transfer.confirm(month.id!, 'a', 1)).rejects.toMatchObject({ code: '40001' })
  })

  it('refuses a save made from an old version', async () => {
    const { data } = await supabase.rpc('sync_apply_tool_state', { p_operation_id: 'x', p_tool: 'konsultkalkyl', p_data: {}, p_expected_revision: 9 })
    expect(data).toMatchObject({ status: 'conflict' })
  })

  it('refuses what it can’t show instead of making it up', async () => {
    await expect(Bank.listBanks('SE')).rejects.toMatchObject({ code: 'bank_unavailable' })
    expect((await supabase.functions.invoke('riksbank-proxy')).error).toBeTruthy()
    expect((await supabase.rpc('something_new')).error).toBeTruthy()
  })

  it('never touched the network or the data of the device', () => {
    expect(device.network).not.toHaveBeenCalled()
    expect(JSON.stringify({ ...device.real })).toBe(device.before)
  })
})
