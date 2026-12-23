import { useEffect, useMemo, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import DialogShell from '../../components/DialogShell'
import Icon from '../../components/Icon'
import Segmented from '../../components/Segmented'
import { useConfirm } from '../../components/useConfirm'
import { useSecondFactor } from '../../components/useSecondFactor'
import * as Bank from '../../lib/bank-feed-store'
import { consentStatus, formatConsentDate } from '../../lib/bank-consent'
import type { Person } from '../../lib/manadsavslut'
import { bankErrorMessage, consentWarning } from './bankCopy'
import { redirectTo } from './redirect'
import { renewBankLink } from './renewBank'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { m, type ManadsavslutMessages } from './messages'

interface Props {
  open: boolean
  /** Person to preselect in the add flow (set when renewing an expired link). */
  presetPerson: Person | null
  selfSlot: Person | null
  accounts: Bank.BankAccount[]
  myUserId: string | null
  displayNames: { a: string; b: string }
  duName: (p: Person | null | undefined) => string
  onChanged: () => void
  onClose: () => void
  onToast: (msg: string) => void
}

function errorLabel(code: string, t: ManadsavslutMessages): string {
  if (code === 'consent_expired') return t.bank.errConsentExpired
  if (code === 'bank_unavailable') return t.bank.errBankUnavailable
  return t.bank.errServer
}

type Override = { display_name?: string; fronted_by?: Person }

export default function BankConnectionsDialog({ open, presetPerson, selfSlot, accounts, myUserId, displayNames, duName, onChanged, onClose, onToast }: Props) {
  const confirm = useConfirm()
  // The bank-feed function can need a code from the authenticator app (plan 170).
  const withSecondFactor = useSecondFactor()
  const { lang } = useLang()
  const t = useMessages(m)
  const [adding, setAdding] = useState(false)
  const [country, setCountry] = useState<Bank.BankCountry>('SE')
  const [banks, setBanks] = useState<Bank.BankInfo[] | null>(null)
  const [banksError, setBanksError] = useState('')
  const [query, setQuery] = useState('')
  const [bank, setBank] = useState<string | null>(null)
  const [person, setPerson] = useState<Person>('a')
  const [busy, setBusy] = useState(false)
  const [renewing, setRenewing] = useState<string | null>(null)
  // Optimistic edits; dropped on failure (value reverts) and when fresh data arrives.
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  useEffect(() => { setOverrides({}) }, [accounts])

  // Opening for a renewal jumps straight into the add flow with the person set.
  useEffect(() => {
    if (!open) return
    setAdding(presetPerson !== null)
    setPerson(presetPerson ?? selfSlot ?? 'a')
    setBank(null); setQuery('')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !adding) return
    let cancelled = false
    setBanks(null); setBanksError(''); setBank(null)
    withSecondFactor(() => Bank.listBanks(country), () => !cancelled).then(
      list => { if (!cancelled) { if (list.done) setBanks(list.value); else leaveAdding() } },
      err => { if (!cancelled) setBanksError(bankErrorMessage(err, t)) },
    )
    return () => { cancelled = true }
  }, [open, adding, country, t]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Back to the accounts, or out if the dialog was opened only to add a bank. */
  function leaveAdding() { if (presetPerson !== null) onClose(); else setAdding(false) }

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('sv-SE')
    return (banks ?? []).filter(b => !q || b.name.toLocaleLowerCase('sv-SE').includes(q))
  }, [banks, query])

  const otherSlot: Person | null = selfSlot ? (selfSlot === 'a' ? 'b' : 'a') : null
  const ownerLabel = (a: Bank.BankAccount) => a.user_id === myUserId ? t.bank.you : (otherSlot ? displayNames[otherSlot] : t.bank.partner)

  async function patch(a: Bank.BankAccount, change: Override) {
    setOverrides(o => ({ ...o, [a.id]: { ...o[a.id], ...change } }))
    try {
      await Bank.updateBankAccount(a.id, change)
      onChanged()
    } catch {
      setOverrides(o => { const n = { ...o }; delete n[a.id]; return n })
      onToast(t.bank.saveFailed)
    }
  }

  async function disconnect(a: Bank.BankAccount) {
    const ok = await confirm({
      title: t.bank.disconnectTitle(a.display_name),
      message: t.bank.disconnectMessage,
      confirmLabel: t.bank.disconnect,
    })
    if (!ok) return
    try {
      if (!(await withSecondFactor(() => Bank.disconnectBank(a.id))).done) return
      onChanged()
      onToast(t.bank.disconnected)
    } catch (err) { onToast(bankErrorMessage(err, t)) }
  }

  async function renew(a: Bank.BankAccount) {
    if (renewing) return
    setRenewing(a.id)
    try {
      // Leaves the page on success; without a known bank, pick one manually.
      const renewed = await withSecondFactor(() => renewBankLink(a))
      if (renewed.done && renewed.value) return
      if (renewed.done) {
        setPerson(a.fronted_by); setBank(null); setQuery('')
        setAdding(true)
      }
    } catch (err) {
      onToast(bankErrorMessage(err, t))
    }
    setRenewing(null)
  }

  async function connect() {
    if (!bank || busy) return
    setBusy(true)
    try {
      const link = await withSecondFactor(() => Bank.startLink({ aspsp_name: bank, country, fronted_by: person }))
      if (link.done) redirectTo(link.value)
      else setBusy(false)
    } catch (err) {
      onToast(bankErrorMessage(err, t))
      setBusy(false)
    }
  }

  return (
    <DialogShell open={open} onClose={onClose} className="ma-dialog" ariaLabel={t.bank.dialogTitle}>
      <div className="dialog-body ma-bank-dialog">
        <h3 className="dialog-title">{t.bank.dialogTitle}</h3>

        {!adding ? (
          <>
            {accounts.length === 0 ? (
              <p className="empty">{t.bank.noAccounts}</p>
            ) : (
              <ul className="ma-bank-accounts">
                {accounts.map(a => {
                  const mine = a.user_id === myUserId
                  const v = { ...a, ...overrides[a.id] }
                  const err = a.last_sync_error
                  const consent = consentStatus(a.consent_valid_until, Date.now())
                  const validUntil = formatConsentDate(a.consent_valid_until, lang)
                  const expiredErr = err === 'consent_expired'
                  const warn = consent.warn || expiredErr
                  return (
                    <li key={a.id} className="ma-bank-account">
                      <div className="ma-bank-account-head">
                        {mine ? (
                          <input type="text" className="ma-bank-name" aria-label={t.bank.nameAria(a.display_name)} defaultValue={v.display_name} maxLength={80}
                            key={a.id + ':' + v.display_name}
                            onBlur={e => { const name = e.target.value.trim(); if (name && name !== v.display_name) void patch(a, { display_name: name }); else e.target.value = v.display_name }} />
                        ) : <strong className="ma-bank-name-ro">{v.display_name}</strong>}
                        <span className="row-flag ma-person-pill">{duName(v.fronted_by)}</span>
                      </div>
                      <p className="config-note">
                        {a.masked_identifier ? a.masked_identifier + ' · ' : ''}{t.bank.owner(ownerLabel(a))} · {t.bank.lastSynced(a.last_sync_at)}
                        {validUntil && <> · {t.bank.validUntil(validUntil)}</>}
                      </p>
                      {err && !expiredErr && <span className="row-flag row-flag-pending">{errorLabel(err, t)}</span>}
                      {warn && (
                        <div className="ma-bank-consent-warn">
                          <span className="ma-bank-consent-text">
                            <Icon icon={TriangleAlert} size={15} />
                            {consentWarning(consent.daysLeft, expiredErr || consent.state === 'expired', t)}
                          </span>
                          {mine && (
                            <button type="button" className="btn btn-ghost" disabled={renewing !== null} aria-busy={renewing === a.id}
                              aria-label={t.imp.renewAria(v.display_name)} onClick={() => void renew(a)}>
                              {renewing === a.id ? t.imp.opening : t.imp.renew}
                            </button>
                          )}
                        </div>
                      )}
                      {mine && (
                        <div className="ma-bank-account-actions">
                          <Segmented small value={v.fronted_by} ariaLabel={t.bank.whoseCardIs(a.display_name)} onChange={p => void patch(a, { fronted_by: p })}
                            options={[{ v: 'a' as Person, label: duName('a') }, { v: 'b' as Person, label: duName('b') }]} />
                          <button type="button" className="btn btn-ghost btn-danger" onClick={() => void disconnect(a)}>{t.bank.disconnect}</button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>{t.bank.close}</button>
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>{t.bank.add}</button>
            </div>
          </>
        ) : (
          <>
            <div className="form-field">
              <span>{t.bank.country}</span>
              <Segmented value={country} onChange={setCountry} ariaLabel={t.bank.country}
                options={[{ v: 'SE' as Bank.BankCountry, label: t.bank.sweden }, { v: 'NO' as Bank.BankCountry, label: t.bank.norway }]} />
              {country === 'NO' && <p className="config-note">{t.bank.onlySek}</p>}
            </div>
            <div className="form-field ma-bank-picker">
              <label htmlFor="ma-bank-search">{t.bank.bank}</label>
              <input id="ma-bank-search" type="text" autoComplete="off" placeholder={t.bank.search} value={query} onChange={e => setQuery(e.target.value)} />
              {banksError ? <p className="config-note" role="alert">{banksError}</p>
                : banks === null ? <p className="config-note" role="status">{t.bank.loadingBanks}</p>
                : (
                  <ul className="ma-bank-list" aria-label={t.bank.banksAria}>
                    {shown.length === 0 && <li className="config-note">{t.bank.noMatch}</li>}
                    {shown.map(b => (
                      <li key={b.name}>
                        <button type="button" className={'ma-bank-option' + (bank === b.name ? ' is-selected' : '')} aria-pressed={bank === b.name} onClick={() => setBank(b.name)}>{b.name}</button>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
            <div className="form-field">
              <span>{t.bank.whoseCard}</span>
              <Segmented value={person} onChange={setPerson} ariaLabel={t.bank.whoseCard}
                options={[{ v: 'a' as Person, label: duName('a') }, { v: 'b' as Person, label: duName('b') }]} />
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost" onClick={leaveAdding}>{t.bank.back}</button>
              <button type="button" className="btn btn-primary" disabled={!bank || busy} aria-busy={busy} onClick={() => void connect()}>
                {busy ? t.imp.opening : t.bank.continue}
              </button>
            </div>
          </>
        )}
      </div>
    </DialogShell>
  )
}
