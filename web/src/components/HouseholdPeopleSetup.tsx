// HouseholdPeopleSetup — the "Personer i hushållet" section of the household
// dialog (plan 111). The household's two people (Person A / Person B) are each
// assigned an account, chosen from a dropdown of the household's members and
// pending invites — no names are typed here (a person's name is their own
// profile name, set beside their email). Any member may assign both; the
// signed-in account is "du" for the slot carrying its own email. Tools map by
// position, so there is no per-tool step. Save is one idempotent server call —
// no optimistic "Du", a failure keeps the editor open with a retryable error.
import { useId, useState } from 'react'
import type { Invite, Member } from '../lib/household'
import {
  assignHouseholdPeople,
  identityErrorMessage,
  refreshHouseholdIdentity,
  type CanonicalSlot,
} from '../lib/person-identity'
import { usePersonIdentity } from './usePersonIdentity'
import { useLang, useMessages } from './LanguageProvider'
import { m } from './messages'

type EditorPhase = 'closed' | 'open'

interface Option { email: string; label: string; name: string }

interface Props {
  members: Member[]
  invites: Invite[]
  myEmail: string | null
  /** Called after a successful save so the parent can refresh the roster. */
  onSaved: () => void
}

export default function HouseholdPeopleSection({ members, invites, myEmail, onSaved }: Props) {
  const identityView = usePersonIdentity()
  const { identity, configured } = identityView
  const idPrefix = useId()
  const tm = useMessages(m)
  const { lang } = useLang()
  const t = tm.householdPeople

  const [editor, setEditor] = useState<EditorPhase>('closed')
  const [emailA, setEmailA] = useState('')
  const [emailB, setEmailB] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  const callerEmail = (myEmail ?? '').trim().toLowerCase()

  // Assignable accounts: household members (with their resolved name) + pending
  // invites (email only, until they join). Deduped by email.
  const memberEmails = new Set(
    members.map((m) => (m.email ?? '').toLowerCase()).filter(Boolean),
  )
  const options: Option[] = [
    ...members
      .filter((m) => m.email)
      .map((m) => {
        const email = (m.email as string).toLowerCase()
        const name = m.display_name && m.display_name.trim() !== '' ? m.display_name : email
        return { email, name, label: email === callerEmail ? t.self(name) : name }
      }),
    ...invites
      .filter((i) => !memberEmails.has(i.email.toLowerCase()))
      .map((i) => ({ email: i.email.toLowerCase(), name: i.email, label: t.invited(i.email) })),
  ]

  const emailOfSlot = (slot: CanonicalSlot) =>
    identity?.people.find((p) => p.slot === slot)?.assigned_email ?? ''

  function openEditor() {
    setSaveError('')
    setEmailA(emailOfSlot('a'))
    setEmailB(emailOfSlot('b'))
    setEditor('open')
  }

  function closeEditor() {
    setEditor('closed')
    setSaveError('')
  }

  const duplicate = emailA !== '' && emailA === emailB
  const canSave = !saving && !duplicate

  // The name shown for whichever slot the caller's email is in (their "Du").
  const labelFor = (email: string) =>
    options.find((o) => o.email === email)?.name ?? email
  const mySlot: CanonicalSlot | null =
    callerEmail !== '' && emailA === callerEmail ? 'a'
      : callerEmail !== '' && emailB === callerEmail ? 'b'
      : null

  async function onSave() {
    setSaving(true)
    setSaveError('')
    try {
      await assignHouseholdPeople(emailA || null, emailB || null)
      await refreshHouseholdIdentity()
      setEditor('closed')
      onSaved()
    } catch (error) {
      setSaveError(identityErrorMessage(error, lang))
    } finally {
      setSaving(false)
    }
  }

  // No household yet (provisioning) — nothing meaningful to show.
  if (identityView.status === 'ready' && identity === null) return null

  const slotSelect = (slot: CanonicalSlot, value: string, setValue: (v: string) => void) => (
    <div className="hh-people-field">
      <label htmlFor={`${idPrefix}-slot-${slot}`}>{t.person(slot.toUpperCase())}</label>
      <select
        id={`${idPrefix}-slot-${slot}`}
        className="hh-invite-input hh-people-select"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      >
        <option value="">{t.noneYet}</option>
        {options.map((o) => (
          <option key={o.email} value={o.email}>{o.label}</option>
        ))}
      </select>
    </div>
  )

  return (
    <section className="hh-section">
      <p className="const-group-title">{t.title}</p>

      {(identityView.status === 'loading' || identityView.status === 'idle') && !identity && editor === 'closed' && (
        <p className="modal-note">{t.loading}</p>
      )}
      {identityView.status === 'error' && !identity && editor === 'closed' && (
        <>
          <p className="auth-error hh-error">{t.loadFailed}</p>
          <button type="button" className="btn btn-ghost hh-people-retry" onClick={() => void identityView.refresh()}>
            {tm.common.retry}
          </button>
        </>
      )}

      {editor === 'closed' && identity && configured && (
        <>
          <ul className="hh-list">
            {identityView.people.map((person) => (
              <li key={person.id} className="hh-list-row">
                <span className="hh-person-slot" aria-hidden="true">{person.slot.toUpperCase()}</span>
                <span className="hh-member-email">
                  {person.display_name}
                  {person.id === identity.myPersonId && <span className="hh-you">{t.selfMarker}</span>}
                  {person.assigned_email && person.assigned_email !== person.display_name && (
                    <span className="hh-member-addr"> · {person.assigned_email}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-ghost hh-people-manage" onClick={openEditor}>
            {t.manage}
          </button>
        </>
      )}

      {editor === 'closed' && identity && !configured && (
        <>
          <p className="modal-note hh-people-note">{t.setupNote}</p>
          <button type="button" className="btn btn-primary" onClick={openEditor}>
            {t.getStarted}
          </button>
        </>
      )}

      {editor === 'open' && (
        <form className="hh-people-form" onSubmit={(e) => { e.preventDefault(); if (canSave) void onSave() }}>
          <p className="modal-note hh-people-note">{t.editorNote}</p>
          {slotSelect('a', emailA, setEmailA)}
          {slotSelect('b', emailB, setEmailB)}
          {duplicate && (
            <p className="auth-error hh-error">{t.duplicate}</p>
          )}
          {mySlot && (
            <p className="modal-note hh-people-addr">
              {t.youAre(labelFor(mySlot === 'a' ? emailA : emailB), mySlot.toUpperCase())}
            </p>
          )}
          {saveError && <p className="auth-error hh-error">{saveError}</p>}
          <div className="hh-people-actions">
            <button type="submit" className="btn btn-primary" disabled={!canSave}>
              {saving ? tm.common.saving : t.savePeople}
            </button>
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={closeEditor}>
              {tm.common.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
