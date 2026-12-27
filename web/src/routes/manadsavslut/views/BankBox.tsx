import { Landmark, Lock, TriangleAlert } from 'lucide-react'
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

/** The user's bank: when it was asked, asking it now, and what it needs from them. */
export default function BankBox({ feed, onRenew, onConnect }: {
  feed: BankFeed
  onRenew: (accountId: string) => void
  onConnect: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm).bank
  const { lang } = useLang()
  const { own, checking, arrived, needs: { ended, ending, failed } } = feed
  if (!feed.loaded) return null
  if (!own.length) return (
    <div className="ma-bank">
      <span className="view-round" aria-hidden="true"><Icon icon={Landmark} size={20} /></span>
      <div className="ma-bank-text"><b>{v.none}</b><p>{v.noneText}</p></div>
      <button type="button" className="btn-quiet" onClick={onConnect}>{v.connect}</button>
    </div>
  )

  const works = ended.length < own.length
  const last = lastChecked(own.map((account) => account.last_sync_at), lang, v.today)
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
      {feed.code ? (
        <div className="ma-bank">
          <span className="view-round" aria-hidden="true"><Icon icon={Lock} size={20} /></span>
          <div className="ma-bank-text"><b>{v.code}</b><p>{v.codeText}</p></div>
          <button type="button" className="btn-go" onClick={() => void feed.enterCode()}>{v.enterCode}</button>
        </div>
      ) : works && (
        <div className={'ma-bank' + (checking ? ' is-busy' : '')} data-bank="">
          <span className="view-round" aria-hidden="true"><Icon icon={Landmark} size={20} /></span>
          <div className="ma-bank-text" role="status">
            {checking ? <><b>{v.asking}</b><p>{v.askingText}</p></> : (
              <>
                <b>{own.filter((account) => !ended.includes(account)).map((account) => account.display_name).join(', ')}</b>
                {feed.failure || failed.length > 0
                  ? <p className="ma-bank-error">{feed.failure ?? (failed[0].error === 'bank_unavailable' ? t.imp.bankUnavailable : t.imp.fetchFailed(failed[0].account.display_name))}</p>
                  : (
                    <p>
                      {last ? v.last(last) : v.never}
                      {arrived && ' · ' + (arrived.ids.length ? v.got(arrived.ids.length) : v.nothing)}
                      {arrived && arrived.unreadable > 0 && t.imp.skippedNote(arrived.unreadable)}
                    </p>
                  )}
              </>
            )}
          </div>
          <span className="ma-wire" aria-hidden="true">{checking && [0, 1, 2, 3, 4].map((i) => <i key={i} style={{ animationDelay: `${i * 0.12}s` }} />)}</span>
          <button type="button" className="btn-quiet" disabled={checking} aria-busy={checking} onClick={() => void feed.check()}>
            {feed.failure || failed.length > 0 ? v.retry : v.check}
          </button>
        </div>
      )}
      {works && <p className="ma-private"><Icon icon={Lock} size={16} />{v.private}</p>}
    </>
  )
}
