import { Landmark, Lock, RefreshCw, TriangleAlert } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { SHEET_QUERY } from '../../../components/sheetQuery'
import { formatConsentDate } from '../../../lib/bank-consent'
import { useMedia } from '../../../lib/useMedia'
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

/** Without a bank: how purchases can come in. */
export function BankWays({ feed, onConnect, onFile }: { feed: BankFeed; onConnect: () => void; onFile: () => void }) {
  const v = useMessages(vm).bank
  if (!canAsk(feed) || feed.own.length) return null
  return (
    <p className="ma-bank-ways">
      <button type="button" className="btn-quiet" onClick={onConnect}>{v.connect}</button>
      <button type="button" className="btn-quiet" onClick={onFile}>{v.file}</button>
    </p>
  )
}

/** Asking the user's bank now, beside the months, with the way to their bank connections next to it.
 *  On a phone the first is in the bar at the bottom and the second in the menu. */
export function BankButton({ feed, onConnect }: { feed: BankFeed; onConnect: () => void }) {
  const v = useMessages(vm).bank
  const { lang } = useLang()
  const { own, checking } = feed
  const inBar = useMedia(SHEET_QUERY)
  if (inBar || !canAsk(feed) || !own.length) return null
  const last = lastChecked(own.map((account) => account.last_sync_at), lang, v.today)
  const check = (
    <button type="button" className="icon-button ma-bank-check" disabled={checking} aria-busy={checking} aria-label={checking ? v.asking : v.check} title={`${v.check}. ${last ? v.last(last) : v.never}`} onClick={() => void feed.check()}>
      <Icon icon={RefreshCw} size={19} />
    </button>
  )
  return (
    <span className="ma-bank-tools">
      {check}
      <button type="button" className="icon-button ma-bank-link" aria-label={v.connections} title={v.connections} onClick={onConnect}>
        <Icon icon={Landmark} size={19} />
      </button>
    </span>
  )
}

/** Only when something is wrong: the bank could not be asked, or not all of it could be read. */
export function BankProblem({ feed }: { feed: BankFeed }) {
  const t = useMessages(m)
  const v = useMessages(vm).bank
  const { checking, arrived, failure, needs: { failed } } = feed
  if (checking || !canAsk(feed) || !feed.own.length) return null
  const text = failure ?? (failed.length ? failed[0].error === 'bank_unavailable' ? t.imp.bankUnavailable : t.imp.fetchFailed(failed[0].account.display_name)
    : arrived?.unreadable ? (arrived.ids.length ? v.got(arrived.ids.length) : v.nothing) + t.imp.skippedNote(arrived.unreadable) : null)
  return text && (
    <div className="ma-bank-problem">
      <p role="status"><Icon icon={TriangleAlert} size={16} /><span className="ma-bank-error">{text}</span></p>
      {(failure || failed.length > 0) && <button type="button" className="btn-quiet" onClick={() => void feed.check()}>{v.retry}</button>}
    </div>
  )
}

/** With a code missing or every link ended, BankNeeds says what to do instead. */
const canAsk = ({ loaded, code, own, needs: { ended } }: BankFeed) => loaded && !code && !(own.length > 0 && ended.length === own.length)
