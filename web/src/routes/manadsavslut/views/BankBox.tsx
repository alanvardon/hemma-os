import { Landmark, Lock, RefreshCw, TriangleAlert } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { formatConsentDate } from '../../../lib/bank-consent'
import { m } from '../messages'
import type { BankFeed } from '../useBankFeed'
import { vm } from './messages'

/** The latest check of the user's own cards: "i dag 08:12" or "22 dec". */
function lastChecked(times: (string | null)[], lang: 'sv' | 'en', today: (time: string) => string): string | null {
  const latest = Math.max(...times.map((time) => Date.parse(time ?? '')).filter(Number.isFinite))
  if (!Number.isFinite(latest)) return null
  const at = new Date(latest), locale = lang === 'en' ? 'en-GB' : 'sv-SE'
  return at.toDateString() === new Date().toDateString()
    ? today(at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }))
    : at.toLocaleDateString(locale, { day: 'numeric', month: 'short' }).replace('.', '')
}

/** What the user's bank needs from them before all their purchases can be here. */
export function BankNeeds({ feed, onRenew }: { feed: BankFeed; onRenew: (accountId: string) => void }) {
  const t = useMessages(m)
  const v = useMessages(vm).bank
  const { lang } = useLang()
  const { needs: { ended, ending } } = feed
  const renewButton = (id: string, name: string, go: boolean) => (
    <button type="button" className={go ? 'btn-go' : 'btn-quiet'} disabled={feed.renewing !== null} aria-busy={feed.renewing === id}
      aria-label={t.imp.renewAria(name)} onClick={() => onRenew(id)}>
      {feed.renewing === id ? t.imp.opening : v.renew}
    </button>
  )
  return (
    <>
      {ended.map((account) => (
        <div key={account.id} className="ma-bank is-bad" role="alert">
          <span className="view-round" aria-hidden="true"><Icon icon={TriangleAlert} size={20} /></span>
          <div className="ma-bank-text"><b>{v.ended(account.display_name)}</b><p>{v.endedText}</p></div>
          {renewButton(account.id, account.display_name, true)}
        </div>
      ))}
      {ending.map((account) => (
        <div key={account.id} className="ma-bank is-soon">
          <span className="view-round" aria-hidden="true"><Icon icon={TriangleAlert} size={20} /></span>
          <div className="ma-bank-text"><b>{t.imp.expiring(account.display_name, false, formatConsentDate(account.consent_valid_until, lang))}</b></div>
          {renewButton(account.id, account.display_name, false)}
        </div>
      ))}
      {feed.code && (
        <div className="ma-bank">
          <span className="view-round" aria-hidden="true"><Icon icon={Lock} size={20} /></span>
          <div className="ma-bank-text"><b>{v.code}</b><p>{v.codeText}</p></div>
          <button type="button" className="btn-go" onClick={() => void feed.enterCode()}>{v.enterCode}</button>
        </div>
      )}
    </>
  )
}

/** One line about the user's bank: when it was asked, and asking it now. Without one:
 *  how purchases can come in by themselves. */
export function BankLine({ feed, onConnect, onFile }: { feed: BankFeed; onConnect: () => void; onFile: () => void }) {
  const t = useMessages(m)
  const v = useMessages(vm).bank
  const { lang } = useLang()
  const { own, checking, arrived, needs: { ended, failed } } = feed
  if (!feed.loaded || feed.code || (own.length && ended.length === own.length)) return null
  if (!own.length) return (
    <p className="ma-bank-line">
      <Icon icon={Landmark} size={17} />
      <span>{v.none}</span>
      <span className="ma-bank-ways">
        <button type="button" className="btn-quiet" onClick={onConnect}>{v.connect}</button>
        <button type="button" className="btn-quiet" onClick={onFile}>{v.file}</button>
      </span>
    </p>
  )
  const last = lastChecked(own.map((account) => account.last_sync_at), lang, v.today)
  const problem = feed.failure ?? (failed.length ? failed[0].error === 'bank_unavailable' ? t.imp.bankUnavailable : t.imp.fetchFailed(failed[0].account.display_name) : null)
  return (
    <p className={'ma-bank-line' + (checking ? ' is-busy' : '')} role="status">
      <Icon icon={Landmark} size={17} />
      {checking ? <span>{v.asking} <span className="ma-dots" aria-hidden="true"><i /><i /><i /></span></span> : (
        <span className={problem ? 'ma-bank-error' : undefined}>
          {problem ?? <>
            {last ? v.last(last) : v.never}
            {arrived && ' · ' + (arrived.ids.length ? v.got(arrived.ids.length) : v.nothing)}
            {arrived && arrived.unreadable > 0 && t.imp.skippedNote(arrived.unreadable)}
          </>}
        </span>
      )}
      <button type="button" className="btn-quiet" disabled={checking} aria-busy={checking} onClick={() => void feed.check()}><Icon icon={RefreshCw} size={16} />{problem ? v.retry : v.check}</button>
    </p>
  )
}
