import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { useSecondFactor } from '../../components/useSecondFactor'
import * as Bank from '../../lib/bank-feed-store'
import type { Person } from '../../lib/manadsavslut'
import { consentStatus } from '../../lib/bank-consent'
import { linkEnded, shouldAutoCheck } from '../../lib/month-end-sort'
import { isCodeNeeded } from '../../lib/second-factor'
import { bankErrorMessage } from './bankCopy'
import { m } from './messages'
import { renewBankLink } from './renewBank'

// The last time this device asked the bank by itself, and for whom. Only a time:
// it says nothing about what was bought.
const LAST_TRY_KEY = 'hemma-bank-auto-check'
function lastTry(userId: string): number | null {
  try {
    const [who, at] = (localStorage.getItem(LAST_TRY_KEY) ?? '').split('|')
    return who === userId && Number.isFinite(Number(at)) && at ? Number(at) : null
  } catch { return null }
}
function rememberTry(userId: string): void {
  try { localStorage.setItem(LAST_TRY_KEY, `${userId}|${Date.now()}`) } catch { /* a full device: it asks again next time */ }
}

/**
 * The bank cards of the household and the signed-in user's undecided purchases.
 * Accounts are seen by both; purchases only by the one whose bank it is.
 *
 * On opening it reads what is already here, and then asks the bank by itself when
 * that was long ago (shouldAutoCheck). What it does by itself never opens a
 * question or a message: a code that is needed, or an error, waits in `code` and
 * `failure` for the user to press.
 */
export function useBankFeed({ showToast }: { showToast: (message: string) => void }) {
  const t = useMessages(m)
  const withSecondFactor = useSecondFactor()
  const [accounts, setAccounts] = useState<Bank.BankAccount[]>([])
  const [userId, setUserId] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [inbox, setInbox] = useState<Bank.InboxRow[]>([])
  /** `inbox` is what the server has, and not only empty so far. */
  const [inboxRead, setInboxRead] = useState(false)
  /** Not shared, and those that became a saved purchase. */
  const [dismissed, setDismissed] = useState<Bank.DecidedRow[]>([])
  const [imported, setImported] = useState<Bank.DecidedRow[]>([])
  const [decidedRead, setDecidedRead] = useState<'no' | 'yes' | 'failed'>('no')
  const [checking, setChecking] = useState(false)
  const [code, setCode] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [notices, setNotices] = useState<{ accountId: string; name: string; error: Bank.SyncAccountError }[]>([])
  /** What the last check brought: null before one has been made here. */
  const [arrived, setArrived] = useState<{ ids: string[]; unreadable: number } | null>(null)

  const latest = useRef({ showToast, t })
  useEffect(() => { latest.current = { showToast, t } })

  const loadAccounts = useCallback(async (): Promise<{ own: Bank.BankAccount[]; user: string | null }> => {
    // A failed read only hides the bank; files and typing work all the same.
    const [list, user] = await Promise.all([Bank.listBankAccounts(), Bank.currentUserId()]).catch(() => [[], null] as const)
    setAccounts([...list]); setUserId(user)
    return { own: list.filter((account) => account.user_id === user), user }
  }, [])

  const seen = useRef(new Set<string>())
  const readInbox = useCallback(async (): Promise<string[]> => {
    const rows = await Bank.listNewInbox()
    const fresh = rows.filter((row) => !seen.current.has(row.id)).map((row) => row.id)
    seen.current = new Set(rows.map((row) => row.id))
    setInbox(rows); setInboxRead(true)
    return fresh
  }, [])

  const readDecided = useCallback(async (): Promise<void> => {
    setDecidedRead('no')
    try {
      const [left, kept] = await Promise.all([Bank.listDecidedInbox('dismissed'), Bank.listDecidedInbox('imported')])
      setDismissed(left); setImported(kept); setDecidedRead('yes')
    } catch { setDecidedRead('failed') }
  }, [])

  const running = useRef(false)
  /** Asks the bank. `quiet` is for a check that nobody pressed for. */
  const check = useCallback(async (quiet = false): Promise<void> => {
    if (running.current) return
    running.current = true
    setChecking(true)
    const { t: words, showToast: say } = latest.current
    const run = quiet
      ? async <T,>(action: () => Promise<T>) => ({ done: true as const, value: await action() })
      : withSecondFactor
    try {
      const synced = await run(() => Bank.syncBanks())
      if (!synced.done) return
      setCode(false); setFailure(null)
      const list = await Bank.listBankAccounts()
      setAccounts(list)
      const nameOf = (id: string) => list.find((account) => account.id === id)?.display_name ?? words.unknownAccount
      setNotices(synced.value.filter((r) => r.error).map((r) => ({ accountId: r.id, name: nameOf(r.id), error: r.error! })))
      const read = await run(readInbox)
      if (!read.done) return
      const unreadable = synced.value.reduce((sum, r) => sum + (r.skipped || 0), 0)
      setArrived({ ids: read.value, unreadable })
      if (!quiet && !read.value.length && synced.value.every((r) => !r.error)) say(words.imp.noNew('', unreadable ? words.imp.skippedNote(unreadable) : ''))
    } catch (error) {
      if (isCodeNeeded(error)) setCode(true)
      else {
        setFailure(bankErrorMessage(error, words))
        if (!quiet) say(bankErrorMessage(error, words))
      }
    } finally {
      running.current = false
      setChecking(false)
    }
  }, [readInbox, withSecondFactor])

  /** `linked`: the user has just been at the bank, so it is asked whenever it was last. */
  const open = useCallback(async (linked = false) => {
    const { own, user } = await loadAccounts()
    setLoaded(true)
    if (!own.length || !user) return
    try {
      await readInbox()
    } catch (error) {
      if (isCodeNeeded(error)) setCode(true)
      else setFailure(bankErrorMessage(error, latest.current.t))
      return
    }
    void readDecided()
    if (linked ? own.length > 0 : shouldAutoCheck(own, lastTry(user), Date.now())) {
      rememberTry(user)
      await check(true)
    }
  }, [loadAccounts, readInbox, readDecided, check])
  useEffect(() => { void open() }, [open])

  const own = useMemo(() => accounts.filter((account) => account.user_id === userId), [accounts, userId])
  /** What the user's own cards need: a new link now, a new link soon, or another try. */
  const needs = useMemo(() => {
    const now = Date.now()
    const errorOf = (id: string) => notices.find((notice) => notice.accountId === id)?.error
    const ended = own.filter((account) => linkEnded(account, now) || errorOf(account.id) === 'consent_expired')
    return {
      ended,
      ending: own.filter((account) => !ended.includes(account) && consentStatus(account.consent_valid_until, now).warn),
      failed: own.flatMap((account) => { const error = errorOf(account.id); return error && error !== 'consent_expired' ? [{ account, error }] : [] }),
    }
  }, [own, notices])

  const [renewing, setRenewing] = useState<string | null>(null)
  /** To the bank, with one press. `choose` when it isn't known which bank it is. */
  async function renew(accountId: string, choose: (person: Person | null) => void): Promise<void> {
    if (renewing) return
    const account = accounts.find((a) => a.id === accountId)
    if (!account) { choose(null); return }
    setRenewing(accountId)
    try {
      const renewed = await withSecondFactor(() => renewBankLink(account))
      if (renewed.done && renewed.value) return
      if (renewed.done) choose(account.fronted_by)
    } catch (error) {
      showToast(bankErrorMessage(error, t))
    }
    setRenewing(null)
  }

  /** The code, for purchases that are here but can't be shown without it. */
  async function enterCode(): Promise<void> {
    try {
      const read = await withSecondFactor(readInbox)
      if (!read.done) return
      setCode(false)
      void readDecided()
    } catch (error) {
      showToast(bankErrorMessage(error, t))
      return
    }
    if (userId && shouldAutoCheck(own, lastTry(userId), Date.now())) {
      rememberTry(userId)
      await check(true)
    }
  }

  /** The undecided purchases are all known: not while they are read, a code is needed, or that failed. */
  const known = loaded && (!own.length || inboxRead)

  return {
    accounts, own, needs, known, userId, loaded, inbox, inboxRead, dismissed, imported, decidedRead, checking, code, failure, arrived, renewing,
    check, open, loadAccounts, renew, enterCode, readDecided, setInbox, setDismissed, setImported, withSecondFactor,
  }
}
export type BankFeed = ReturnType<typeof useBankFeed>
