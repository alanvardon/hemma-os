// HouseholdMenu — the household / account surface (plan 16h). A small header
// button opens a dialog to see who's in the household, invite a partner by email
// (a pending household_invites row they auto-join on first sign-in), withdraw a
// pending invite, and sign out. Plan 50 adds the two lifecycle paths for someone
// who was already provisioned: an "accept invite to another household" banner and
// a "leave household" action, both via security-definer RPCs. All data access
// goes through lib/household.ts, which is RLS-scoped to the caller's household.
import { useEffect, useState } from 'react'
import AnimatedDialog from './AnimatedDialog'
import { supabase } from '../lib/supabase'
import {
  acceptInvite,
  createInvite,
  leaveHousehold,
  listInvites,
  listMembers,
  pendingInviteStatus,
  removeInvite,
  signOut,
  type Invite,
  type Member,
  type PendingInviteStatus,
} from '../lib/household'
import { persistenceErrorMessage } from '../lib/persistence-error'
import type { SyncIdentity } from '../lib/sync-coordinator'
import {
  prepareSyncForSignOut,
  prepareSyncForHouseholdTransition,
  completeSyncHouseholdTransition,
  completeSyncSignOut,
  restoreSyncAfterFailedHouseholdTransition,
  restoreSyncAfterFailedSignOut,
  syncCoordinator,
} from '../lib/sync'
import { demoMode } from '../lib/demo/mode'
import { hasLegacyQuarantine, removeLegacyQuarantine } from '../lib/legacy-data'
import DemoSection from './DemoSection'
import HouseholdPeopleSection from './HouseholdPeopleSetup'
import { usePersonIdentity } from './usePersonIdentity'
import { setMyProfileName, identityErrorMessage } from '../lib/person-identity'
import { PersonAvatar, PersonLabel, personInitials } from './PersonBadge'
import { useLang, useMessages } from './LanguageProvider'
import { m } from './messages'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// The tool routes (Hushållsbudget, Månadsavslut, Bolånekoll) link to identity
// management once bound. They don't own the household dialog, so they ask for it
// via this event; the always-mounted HouseholdMenu opens itself in response.
const OPEN_EVENT = 'hemma:open-household'
export function openHouseholdDialog() {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT))
}

export default function HouseholdMenu() {
  const [open, setOpen] = useState(false)
  // When the signed-in account is mapped to a household person, the trigger
  // becomes that person's initial avatar (plan 111); it keeps the same
  // accessible label and still opens the household dialog.
  const { myPerson } = usePersonIdentity()
  const t = useMessages(m).household

  useEffect(() => {
    const openIt = () => setOpen(true)
    window.addEventListener(OPEN_EVENT, openIt)
    return () => window.removeEventListener(OPEN_EVENT, openIt)
  }, [])

  return (
    <>
      <button
        type="button"
        className="household-btn"
        title={t.title}
        aria-label={t.title}
        onClick={() => setOpen(true)}
      >
        {myPerson ? (
          <span className="household-btn-avatar" aria-hidden="true">{personInitials(myPerson.display_name)}</span>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="9" cy="8" r="3" />
            <path d="M15.5 11a2.6 2.6 0 1 0-2.3-3.8" />
            <path d="M3.5 19v-1a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4v1" />
            <path d="M16.5 14.2A4 4 0 0 1 20.5 18v1" />
          </svg>
        )}
      </button>
      <AnimatedDialog open={open} onOpenChange={setOpen} contentClassName="modal modal-narrow">
        <HouseholdPanel open={open} onClose={() => setOpen(false)} />
      </AnimatedDialog>
    </>
  )
}


function HouseholdPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { myPerson, identity, refresh: refreshIdentity } = usePersonIdentity()
  const tm = useMessages(m)
  const { lang } = useLang()
  const t = tm.household
  const roleLabel = (role: string) => (role === 'owner' ? t.roleOwner : t.roleMember)
  const [email, setEmail] = useState<string | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [inviteStatus, setInviteStatus] = useState<PendingInviteStatus>('none')
  const [invite, setInvite] = useState('')
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [signOutChoice, setSignOutChoice] = useState<'closed' | 'choose' | 'confirm-remove'>('closed')
  const [confirmLegacyRemove, setConfirmLegacyRemove] = useState(false)
  // Own profile name editor (plan 111): defaults to the login email.
  const [nameInput, setNameInput] = useState('')
  const [nameDirty, setNameDirty] = useState(false)
  const [nameSaving, setNameSaving] = useState(false)
  const [nameError, setNameError] = useState('')

  // Load the current user + household state each time the dialog opens.
  useEffect(() => {
    if (!open) return
    let alive = true
    setConfirmLeave(false)
    setError('')
    setActionError('')
    setNameDirty(false)
    setNameError('')
    supabase.auth.getUser().then(({ data }) => { if (alive) setEmail(data.user?.email ?? null) })
    Promise.all([listMembers(), listInvites(), pendingInviteStatus()]).then(([m, i, pending]) => {
      if (!alive) return
      setMembers(m)
      setInvites(i)
      setInviteStatus(pending)
    })
    return () => { alive = false }
  }, [open])

  // Prefill the name field from the server profile name, until the user edits it.
  useEffect(() => {
    if (open && !nameDirty) setNameInput(identity?.myProfileName ?? '')
  }, [open, nameDirty, identity?.myProfileName])

  async function onSaveName() {
    setNameSaving(true)
    setNameError('')
    try {
      await setMyProfileName(nameInput)
      await refreshIdentity()
      await refreshMembers()
      setNameDirty(false)
    } catch (err) {
      setNameError(identityErrorMessage(err, lang))
    } finally {
      setNameSaving(false)
    }
  }

  // Accept an invite to another household, then fully reload so every store
  // re-reads under the new household. See lib/household.acceptInvite.
  async function onAccept() {
    setBusy(true)
    setActionError('')
    let snapshot: SyncIdentity | null = null
    try {
      snapshot = await prepareSyncForHouseholdTransition()
      if (!snapshot) throw new Error('No active household')
      await acceptInvite()
      completeSyncHouseholdTransition(snapshot)
      window.location.reload()
    } catch (error) {
      if (snapshot) restoreSyncAfterFailedHouseholdTransition(snapshot)
      setBusy(false)
      setActionError(persistenceErrorMessage(error, lang))
    }
  }

  // Leave the current household (two-step confirm). Reloads on success so the
  // stores fall back to the fresh household claim_household provisions next.
  async function onLeave() {
    if (!confirmLeave) { setConfirmLeave(true); setActionError(''); return }
    setBusy(true)
    setActionError('')
    let snapshot: SyncIdentity | null = null
    try {
      snapshot = await prepareSyncForHouseholdTransition()
      if (!snapshot) throw new Error('No active household')
      await leaveHousehold()
      completeSyncHouseholdTransition(snapshot)
      window.location.reload()
    } catch {
      if (snapshot) restoreSyncAfterFailedHouseholdTransition(snapshot)
      setBusy(false)
      setConfirmLeave(false)
      setActionError(t.leaveFailed)
    }
  }

  async function refreshInvites() {
    setInvites(await listInvites())
  }

  async function refreshMembers() {
    setMembers(await listMembers())
  }

  async function onInvite(e: React.FormEvent) {
    e.preventDefault()
    const addr = invite.trim().toLowerCase()
    setError('')
    if (!EMAIL_RE.test(addr)) { setError(t.invalidEmail); return }
    if (addr === email?.toLowerCase()) { setError(t.isYou); return }
    if (invites.some((i) => i.email === addr)) { setError(t.alreadyInvited); return }
    setBusy(true)
    try {
      await createInvite(addr)
      setInvite('')
      await refreshInvites()
    } catch {
      setError(t.inviteFailed)
    } finally {
      setBusy(false)
    }
  }

  async function onRemove(addr: string) {
    setBusy(true)
    setActionError('')
    try {
      await removeInvite(addr)
      await refreshInvites()
    } catch (error) {
      setActionError(persistenceErrorMessage(error, lang))
    } finally {
      setBusy(false)
    }
  }

  async function onSignOut(removeLocalData: boolean) {
    setActionError('')
    setBusy(true)
    let snapshot: SyncIdentity | null = null
    let serverSignedOut = false
    try {
      snapshot = await prepareSyncForSignOut(removeLocalData)
      if (!snapshot) throw new Error('No active household')
      await signOut()
      serverSignedOut = true
      completeSyncSignOut(snapshot, removeLocalData)
      setSignOutChoice('closed')
      onClose()
    } catch (error) {
      if (snapshot && !serverSignedOut) restoreSyncAfterFailedSignOut(snapshot)
      setBusy(false)
      setActionError(serverSignedOut
        ? t.signedOutLocalFailed
        : persistenceErrorMessage(error, lang))
    }
  }

  function onRemoveLegacy() {
    if (!confirmLegacyRemove) { setConfirmLegacyRemove(true); return }
    removeLegacyQuarantine()
    setConfirmLegacyRemove(false)
  }

  return (
    <>
      <div className="modal-header">
        <h2 className="modal-title">{t.title}</h2>
        <button type="button" className="modal-close" aria-label={tm.common.close} onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        {inviteStatus !== 'none' && (
          <section className="hh-section hh-invite-banner">
            <p className="hh-banner-title">
              {inviteStatus === 'ambiguous' ? t.inviteAmbiguousTitle : t.inviteTitle}
            </p>
            {inviteStatus === 'ambiguous' ? (
              <p className="modal-note hh-banner-note">{t.inviteAmbiguousNote}</p>
            ) : (
              <>
                <p className="modal-note hh-banner-note">{t.inviteNote}</p>
                <button type="button" className="btn btn-primary" onClick={onAccept} disabled={busy}>
                  {t.join}
                </button>
              </>
            )}
            {actionError && <p className="auth-error hh-error">{actionError}</p>}
          </section>
        )}
        <section className="hh-section">
          <p className="const-group-title">{t.signedIn}</p>
          <div className="hh-account-row">
            {myPerson && (
              <PersonAvatar name={myPerson.display_name} self size="md" decorative={false} />
            )}
            <div className="hh-account-identity">
              {myPerson && (
                <PersonLabel name={myPerson.display_name} self className="hh-account-name" />
              )}
              <span className="hh-email">{email ?? '…'}</span>
            </div>
            {!demoMode && <button type="button" className="btn btn-ghost hh-signout" onClick={() => setSignOutChoice('choose')}>{t.signOut}</button>}
          </div>
          <div className="hh-profile-name">
            <label htmlFor="hh-profile-name-input">{t.yourName}</label>
            <div className="hh-profile-name-row">
              <input
                id="hh-profile-name-input"
                className="hh-invite-input"
                type="text"
                maxLength={60}
                value={nameInput}
                placeholder={email ?? t.yourName}
                autoComplete="off"
                onChange={(e) => { setNameInput(e.target.value); setNameDirty(true); setNameError('') }}
              />
              <button type="button" className="btn btn-ghost" disabled={nameSaving || !nameDirty} onClick={() => void onSaveName()}>
                {nameSaving ? tm.common.saving : tm.common.save}
              </button>
            </div>
            <p className="modal-note hh-profile-name-hint">{t.nameHint}</p>
            {nameError && <p className="auth-error hh-error">{nameError}</p>}
          </div>
          {signOutChoice !== 'closed' && (
            <div className="hh-signout-choice" role="group" aria-label={t.signOutChoiceLabel}>
              <p className="modal-note">
                {syncCoordinator.getOutbox().length > 0
                  ? t.signOutPending
                  : t.signOutChoose}
              </p>
              {signOutChoice === 'confirm-remove' ? (
                <>
                  <p className="auth-error">{t.signOutRemoveWarning}</p>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void onSignOut(true)}>{t.confirmSignOut}</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void onSignOut(false)}>{t.keepAndSignOut}</button>
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setSignOutChoice('confirm-remove')}>{t.removeAndSignOut}</button>
                </>
              )}
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setSignOutChoice('closed')}>{tm.common.cancel}</button>
              <p className="modal-note">{t.legacySeparate}</p>
            </div>
          )}
          {hasLegacyQuarantine() && (
            <div className="hh-legacy-data">
              <button type="button" className="btn btn-ghost" onClick={onRemoveLegacy}>
                {confirmLegacyRemove ? t.confirmRemoveLegacy : t.removeLegacy}
              </button>
              {confirmLegacyRemove && <p className="auth-error">{t.cannotUndo}</p>}
            </div>
          )}
        </section>

        <DemoSection />

        <HouseholdPeopleSection members={members} invites={invites} myEmail={email} onSaved={() => void refreshMembers()} />

        <section className="hh-section">
          <p className="const-group-title">{t.members}</p>
          {members.length === 0 ? (
            <p className="modal-note">{t.onlyYou}</p>
          ) : (
            <ul className="hh-list">
              {members.map((m) => {
                const isYou = !!m.email && m.email.toLowerCase() === email?.toLowerCase()
                const name = m.display_name && m.display_name.trim() !== '' ? m.display_name : (m.email ?? t.unknownMember)
                const showEmail = !!m.email && m.email !== name
                return (
                  <li key={m.user_id} className="hh-list-row">
                    <span className="hh-role-dot" data-role={m.role} aria-hidden="true" />
                    <PersonAvatar name={name} self={isYou} other={!isYou} size="sm" />
                    <span className="hh-member-email">
                      <PersonLabel name={name} self={isYou} variant="audit" className="hh-member-person" />
                      {showEmail && <span className="hh-member-addr">{m.email}</span>}
                    </span>
                    <span className="hh-role">{roleLabel(m.role)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {/* The account is made up in demo mode: nobody can be invited to it, and nobody can leave it. */}
        {!demoMode && <>
        <section className="hh-section">
          <p className="const-group-title">{t.invitePartner}</p>
          <p className="modal-note hh-invite-note">{t.inviteHelp}</p>
          <form className="hh-invite-form" onSubmit={onInvite}>
            <input
              type="email"
              className="hh-invite-input"
              placeholder={t.invitePlaceholder}
              value={invite}
              onChange={(e) => { setInvite(e.target.value); setError('') }}
              autoComplete="off"
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !invite.trim()}>
              {t.invite}
            </button>
          </form>
          {error && <p className="auth-error hh-error">{error}</p>}

          {invites.length > 0 && (
            <ul className="hh-list hh-invites">
              {invites.map((i) => (
                <li key={i.email} className="hh-list-row hh-invite-row">
                  <span className="hh-invite-email">{i.email}</span>
                  <span className="hh-pending">{t.pending}</span>
                  <button
                    type="button"
                    className="drift-delete"
                    aria-label={t.removeInvite(i.email)}
                    disabled={busy}
                    onClick={() => onRemove(i.email)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="hh-section hh-leave-section">
          <div className="hh-leave-row">
            <div className="hh-leave-copy">
              <p className="hh-leave-title">{t.leaveTitle}</p>
              <p className="modal-note hh-leave-note">{t.leaveNote}</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost hh-leave-btn"
              data-confirm={confirmLeave}
              onClick={onLeave}
              disabled={busy}
            >
              {confirmLeave ? t.confirm : t.leave}
            </button>
          </div>
          {inviteStatus === 'none' && actionError && (
            <p className="auth-error hh-error">{actionError}</p>
          )}
        </section>
        </>}
      </div>
    </>
  )
}
