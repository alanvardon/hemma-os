import { useEffect, useState } from 'react'
import { Check, Play, Square } from 'lucide-react'
import { Lead } from '../../components/Explain'
import Icon from '../../components/Icon'
import { useLang } from '../../components/LanguageProvider'
import { needsYou, ringDots, type Ahead } from '../../lib/huskalendern-view'
import AheadList from './AheadList'
import type { ItemActions } from './Details'
import Ring from './Ring'
import { dueText, whenText, type T } from './shared'
import type { House } from './types'

const STEP_MS = 1700

/** The year ahead: the ring, what needs somebody now, and what comes after. */
export default function YearView({ ahead, house, chosen, onChoose, open, onOpen, explain, figure, onGuide, t, ...actions }: ItemActions & {
  ahead: readonly Ahead[]
  house: House
  chosen: string | null
  onChoose: (id: string) => void
  open: string | null
  onOpen: (id: string | null) => void
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  t: T
}) {
  const { lang } = useLang()
  const y = t.year
  const dots = ringDots(ahead, house.today)
  const at = dots.find((dot) => dot.one.id === chosen) ?? dots[0] ?? null
  const onRing = new Set(dots.map((dot) => dot.one.id))
  const needs = ahead.filter(needsYou), rest = ahead.filter((one) => !needsYou(one))
  const soon = rest.filter((one) => onRing.has(one.id)), later = rest.filter((one) => !onRing.has(one.id))
  const next = rest[0]

  // One after the other, from the first.
  const [playing, setPlaying] = useState(false)
  const [near, setNear] = useState<string | null>(null)
  const index = dots.findIndex((dot) => dot.one.id === at?.one.id)
  const following = dots[index + 1]?.one.id
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => { if (following) onChoose(following); else setPlaying(false) }, STEP_MS)
    return () => clearTimeout(timer)
  }, [playing, following, onChoose])
  const stopAnd = <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => { setPlaying(false); run(...args) }

  const list = { house, t, chosen: at?.one.id ?? null, open, onPoint: setNear, onOpen: stopAnd((id: string) => { onOpen(open === id ? null : id); onChoose(id) }), ...actions }
  const one = at?.one
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.year}</Lead>}
      <section className="hk-year">
        <div className="hk-year-ring">
          <Ring dots={dots} at={at} today={house.today} onChoose={stopAnd((dot) => onChoose(dot.one.id))}
            near={near} label={(dot) => ({ title: dot.one.item.title, due: dueText(dot.one, t) })}>
            {one ? (
              <div key={one.id} className="hk-ring-text">
                <small className={'hk-due is-' + one.status}>{dueText(one, t)}</small>
                <b>{one.item.title}</b>
                <small>{whenText(one, t, lang)}</small>
                {one.kind === 'job' && <button type="button" className="btn-go" disabled={house.busy} aria-label={t.details.markDoneAria(one.item.title)} onClick={(event) => { setPlaying(false); actions.onDone(one.item, event.currentTarget) }}><Icon icon={Check} size={17} />{t.details.markDone}</button>}
              </div>
            ) : <div className="hk-ring-text"><b>{y.nothing}</b><small>{y.nothingText}</small></div>}
          </Ring>
          <div className="hk-ring-foot">
            <p className="hk-key" aria-hidden="true"><span className="is-today">{y.key.today}</span><span className="is-job">{y.key.job}</span><span className="is-contract">{y.key.contract}</span></p>
            {dots.length > 1 && (
              <button type="button" className="btn-quiet" onClick={() => { if (playing) setPlaying(false); else { onOpen(null); onChoose(dots[0].one.id); setPlaying(true) } }}>
                <Icon icon={playing ? Square : Play} size={15} />{playing ? y.stop : y.play}
              </button>
            )}
          </div>
        </div>
        <div className="hk-year-lists">
          <div ref={figure}>
            {needs.length > 0 ? (<><h2 className="hk-title">{y.needs}</h2><AheadList list={needs} {...list} /></>)
              : <p className="hk-calm"><span className="view-round" aria-hidden="true"><Icon icon={Check} size={20} /></span>{next ? y.calmNext(next.item.title, dueText(next, t)) : y.calm}</p>}
          </div>
          {soon.length > 0 && <div><h2 className="hk-title">{y.soon}</h2><AheadList list={soon} {...list} /></div>}
          {later.length > 0 && <div><h2 className="hk-title">{y.later}</h2><AheadList list={later} {...list} /></div>}
        </div>
      </section>
    </>
  )
}
