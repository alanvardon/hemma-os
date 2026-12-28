import { useCallback, useEffect, useState } from 'react'
import { Check, Play, Square, Star } from 'lucide-react'
import DragCurve from '../../components/DragCurve'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { useGlide } from '../../components/useGlide'
import { boxOf, burst } from '../../lib/page-motion'
import { costAt } from '../../lib/studentloan-view'
import { m } from '../StudentLoan.messages'
import LoanCoins from './LoanCoins'
import { gbp } from './shared'
import type { ViewProps } from './types'

/** What it costs for every year the loan could be paid in, as a line to drag along or to
 *  play, and beside it how it is then paid. */
export default function PayWhen({ inputs, years, best, at, onAt }: Pick<ViewProps, 'inputs' | 'years' | 'best' | 'at'> & { onAt: (at: number) => void }) {
  const messages = useMessages(m)
  const t = messages.when
  const [jump, setJump] = useState(0)
  const drawn = useGlide(at, jump)
  const amount = useCallback((place: number) => costAt(years, place), [years])
  const last = years.length - 1, one = years[at]
  const glideTo = (next: number) => { setJump((n) => n + 1); onAt(next) }

  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing) return
    const wait = setTimeout(() => {
      if (at < last) {
        setJump((n) => n + 1)
        onAt(at + 1)
        return
      }
      setPlaying(false)
      if (one.writtenOff >= 0.5) burst(boxOf(document.querySelector('.sl-piles [data-pile="writtenOff"]')), 26)
    }, Math.min(780, Math.max(420, 10_000 / last)))
    return () => clearTimeout(wait)
  }, [playing, at, last, one, onAt])

  const name = one.run ? messages.names.run : at === 0 ? messages.names.now : messages.names.later(one.year)
  const more = one.pv - years[best.at].pv, there = at === best.at
  return (
    <section>
      <div className="view-head">
        <div><h2>{t.title}</h2><p className="view-soft">{t.sub}</p></div>
        <div className="sl-buttons">
          <button type="button" className="btn-quiet best-button" onClick={() => { if (playing) { setPlaying(false); return } glideTo(0); setPlaying(true) }}>
            <Icon key={String(playing)} icon={playing ? Square : Play} size={16} />{playing ? t.stop : t.play}
          </button>
          <button type="button" className={'btn-quiet best-button' + (there ? ' is-chosen' : '')} aria-disabled={there || undefined} onClick={() => { setPlaying(false); if (!there) glideTo(best.at) }}>
            <Icon key={String(there)} icon={there ? Check : Star} size={16} />{there ? t.there : t.go}
          </button>
        </div>
      </div>
      <div className="sl-when">
        <div>
          <DragCurve value={at} drawn={drawn} min={0} max={last} step={1} arrow={1} page={3} pieces={last} amount={amount} zero format={gbp}
            ends={[String(years[0].year), t.end(years[last].year)]} star={{ at: best.at, text: t.star }}
            label={t.aria} valueText={t.says(name, gbp(one.pv))} onChange={(next) => { setPlaying(false); onAt(next) }} />
          <p className="sl-says" data-testid="says">{t.says(name, gbp(one.pv))} {more < 0.5 ? t.least : t.more(gbp(more))}</p>
        </div>
        <LoanCoins years={years} one={one} owed={inputs.balance_gbp} />
      </div>
    </section>
  )
}
