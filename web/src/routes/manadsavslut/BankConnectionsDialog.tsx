import { useEffect, useMemo, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import DialogShell from '../../components/DialogShell'
import Icon from '../../components/Icon'
import Segmented from '../../components/Segmented'
import { useConfirm } from '../../components/useConfirm'
import * as Bank from '../../lib/bank-feed-store'
import { consentStatus, formatConsentDate } from '../../lib/bank-consent'
import type { Person } from '../../lib/manadsavslut'
import { bankErrorMessage, consentWarning } from './bankCopy'
import { renewBankLink } from './renewBank'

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

const ERROR_LABEL: Record<string, string> = {
  consent_expired: 'Kopplingen har gått ut',
  bank_unavailable: 'Banken svarade inte',
  server_error: 'Fel vid senaste hämtningen',
}

function fmtSync(iso: string | null): string {
  return iso ? 'Senast hämtad ' + iso.slice(0, 10) : 'Inte hämtad ännu'
}

type Override = { display_name?: string; fronted_by?: Person }

export default function BankConnectionsDialog({ open, presetPerson, selfSlot, accounts, myUserId, displayNames, duName, onChanged, onClose, onToast }: Props) {
  const confirm = useConfirm()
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
    Bank.listBanks(country).then(
      list => { if (!cancelled) setBanks(list) },
      err => { if (!cancelled) setBanksError(bankErrorMessage(err)) },
    )
    return () => { cancelled = true }
  }, [open, adding, country])

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('sv-SE')
    return (banks ?? []).filter(b => !q || b.name.toLocaleLowerCase('sv-SE').includes(q))
  }, [banks, query])

  const otherSlot: Person | null = selfSlot ? (selfSlot === 'a' ? 'b' : 'a') : null
  const ownerLabel = (a: Bank.BankAccount) => a.user_id === myUserId ? 'du' : (otherSlot ? displayNames[otherSlot] : 'partnern')

  async function patch(a: Bank.BankAccount, change: Override) {
    setOverrides(o => ({ ...o, [a.id]: { ...o[a.id], ...change } }))
    try {
      await Bank.updateBankAccount(a.id, change)
      onChanged()
    } catch {
      setOverrides(o => { const n = { ...o }; delete n[a.id]; return n })
      onToast('Ändringen kunde inte sparas. Försök igen.')
    }
  }

  async function disconnect(a: Bank.BankAccount) {
    const ok = await confirm({
      title: 'Koppla bort ' + a.display_name + '?',
      message: 'Alla konton från samma bankinloggning kopplas bort och hämtade transaktioner som du inte hunnit hantera tas bort. Poster du redan har importerat ligger kvar.',
      confirmLabel: 'Koppla bort',
    })
    if (!ok) return
    try {
      await Bank.disconnectBank(a.id)
      onChanged()
      onToast('Bankkopplingen togs bort')
    } catch (err) { onToast(bankErrorMessage(err)) }
  }

  async function renew(a: Bank.BankAccount) {
    if (renewing) return
    setRenewing(a.id)
    try {
      // Leaves the page on success; without a known bank, pick one manually.
      if (await renewBankLink(a)) return
      setPerson(a.fronted_by); setBank(null); setQuery('')
      setAdding(true)
    } catch (err) {
      onToast(bankErrorMessage(err))
    }
    setRenewing(null)
  }

  async function connect() {
    if (!bank || busy) return
    setBusy(true)
    try {
      const url = await Bank.startLink({ aspsp_name: bank, country, fronted_by: person })
      window.location.assign(url)
    } catch (err) {
      onToast(bankErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <DialogShell open={open} onClose={onClose} className="ma-dialog" ariaLabel="Bankkopplingar">
      <div className="dialog-body ma-bank-dialog">
        <h3 className="dialog-title">Bankkopplingar</h3>

        {!adding ? (
          <>
            {accounts.length === 0 ? (
              <p className="empty">Inga bankkonton kopplade än.</p>
            ) : (
              <ul className="ma-bank-accounts">
                {accounts.map(a => {
                  const mine = a.user_id === myUserId
                  const v = { ...a, ...overrides[a.id] }
                  const err = a.last_sync_error
                  const consent = consentStatus(a.consent_valid_until, Date.now())
                  const validUntil = formatConsentDate(a.consent_valid_until)
                  const expiredErr = err === 'consent_expired'
                  const warn = consent.warn || expiredErr
                  return (
                    <li key={a.id} className="ma-bank-account">
                      <div className="ma-bank-account-head">
                        {mine ? (
                          <input type="text" className="ma-bank-name" aria-label={'Namn på ' + a.display_name} defaultValue={v.display_name} maxLength={80}
                            key={a.id + ':' + v.display_name}
                            onBlur={e => { const name = e.target.value.trim(); if (name && name !== v.display_name) void patch(a, { display_name: name }); else e.target.value = v.display_name }} />
                        ) : <strong className="ma-bank-name-ro">{v.display_name}</strong>}
                        <span className="row-flag ma-person-pill">{duName(v.fronted_by)}</span>
                      </div>
                      <p className="config-note">
                        {a.masked_identifier ? a.masked_identifier + ' · ' : ''}Ägs av {ownerLabel(a)} · {fmtSync(a.last_sync_at)}
                        {validUntil && <> · Giltig till {validUntil}</>}
                      </p>
                      {err && !expiredErr && <span className="row-flag row-flag-pending">{ERROR_LABEL[err] ?? 'Fel vid senaste hämtningen'}</span>}
                      {warn && (
                        <div className="ma-bank-consent-warn">
                          <span className="ma-bank-consent-text">
                            <Icon icon={TriangleAlert} size={15} />
                            {consentWarning(consent.daysLeft, expiredErr || consent.state === 'expired')}
                          </span>
                          {mine && (
                            <button type="button" className="btn btn-ghost" disabled={renewing !== null} aria-busy={renewing === a.id}
                              aria-label={'Förnya kopplingen till ' + v.display_name} onClick={() => void renew(a)}>
                              {renewing === a.id ? 'Öppnar banken…' : 'Förnya'}
                            </button>
                          )}
                        </div>
                      )}
                      {mine && (
                        <div className="ma-bank-account-actions">
                          <Segmented small value={v.fronted_by} ariaLabel={'Vems kort är ' + a.display_name} onChange={p => void patch(a, { fronted_by: p })}
                            options={[{ v: 'a' as Person, label: duName('a') }, { v: 'b' as Person, label: duName('b') }]} />
                          <button type="button" className="btn btn-ghost btn-danger" onClick={() => void disconnect(a)}>Koppla bort</button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Stäng</button>
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>Lägg till bank</button>
            </div>
          </>
        ) : (
          <>
            <div className="form-field">
              <span>Land</span>
              <Segmented value={country} onChange={setCountry} ariaLabel="Land"
                options={[{ v: 'SE' as Bank.BankCountry, label: 'Sverige' }, { v: 'NO' as Bank.BankCountry, label: 'Norge' }]} />
              {country === 'NO' && <p className="config-note">Endast konton i SEK kan importeras</p>}
            </div>
            <div className="form-field ma-bank-picker">
              <label htmlFor="ma-bank-search">Bank</label>
              <input id="ma-bank-search" type="text" autoComplete="off" placeholder="Sök bank" value={query} onChange={e => setQuery(e.target.value)} />
              {banksError ? <p className="config-note" role="alert">{banksError}</p>
                : banks === null ? <p className="config-note" role="status">Hämtar banker…</p>
                : (
                  <ul className="ma-bank-list" aria-label="Banker">
                    {shown.length === 0 && <li className="config-note">Ingen bank matchar sökningen.</li>}
                    {shown.map(b => (
                      <li key={b.name}>
                        <button type="button" className={'ma-bank-option' + (bank === b.name ? ' is-selected' : '')} aria-pressed={bank === b.name} onClick={() => setBank(b.name)}>{b.name}</button>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
            <div className="form-field">
              <span>Vems kort?</span>
              <Segmented value={person} onChange={setPerson} ariaLabel="Vems kort?"
                options={[{ v: 'a' as Person, label: duName('a') }, { v: 'b' as Person, label: duName('b') }]} />
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost" onClick={() => (presetPerson !== null ? onClose() : setAdding(false))}>Tillbaka</button>
              <button type="button" className="btn btn-primary" disabled={!bank || busy} aria-busy={busy} onClick={() => void connect()}>
                {busy ? 'Öppnar banken…' : 'Fortsätt till BankID'}
              </button>
            </div>
          </>
        )}
      </div>
    </DialogShell>
  )
}
