// Adjust (plan 212): everything that can be set on the selected thing, what is
// wrong with where it stands ("Show where", and the fixes for the spot shown),
// and what is good to know about it.

import { ChevronDown, LocateFixed, TriangleAlert } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useMessages } from '../../../../components/LanguageProvider'
import type { Geometry } from '../../../../lib/husplanen/attic'
import type { Item, PlanV2 } from '../../../../lib/husplanen/plan'
import { INFO_CODES, realWarnings, type Warning } from '../../../../lib/husplanen/warnings'
import { itemFacts } from '../../itemText'
import { mu } from '../../menuMessages'
import { m } from '../../messages'
import { mt } from '../../textMessages'
import { warningText } from '../../warningText'
import ItemForm, { type Patch } from './forms'

export default function AdjustDrawer({ geo, plan, item, warnings, holesOk, onPatch, onSlide, onDuplicate, onDelete, onLocate, locatedCode, fixList }: {
  geo: Geometry
  plan: PlanV2
  item: Item
  warnings: readonly Warning[]
  holesOk: ReadonlySet<string>
  /** A value that was typed or picked: one step back with Undo. */
  onPatch: (patch: Patch) => void
  /** A slider on its way. */
  onSlide: (patch: Patch) => void
  onDuplicate: () => void
  onDelete: () => void
  /** "Show where": point the 3D view at a warning's spot. */
  onLocate: (w: Warning) => void
  /** The warning whose spot is shown now. */
  locatedCode: string | null
  /** Suggested fixes for it (plan 152), under it. */
  fixList?: ReactNode
}) {
  const t = useMessages(mu)
  const te = useMessages(m).editor
  const tt = useMessages(mt)
  const id = useId()
  const [folded, setFolded] = useState(false)
  const facts = itemFacts(geo, plan, item, holesOk, tt)
  const problems = realWarnings(warnings)
  const good = warnings.filter((w) => INFO_CODES.has(w.code))

  /** The whole of a warning is a button that points the 3D view at its spot. */
  const spot = (w: Warning, i: number) => {
    const text = warningText(w, tt)
    const on = locatedCode === w.code
    return (
      <li key={`${w.code}${i}`}>
        <button type="button" className={`vp-locate ${INFO_CODES.has(w.code) ? 'vp-ok' : 'vp-warn'}`} aria-label={te.showWhere(text)} aria-pressed={on} title={te.showWhereTitle} onClick={() => onLocate(w)}>
          <span className="vp-locate-text">{text}</span>
          <LocateFixed className="vp-locate-icon" size={16} strokeWidth={1.75} aria-hidden />
        </button>
        {on && fixList}
      </li>
    )
  }

  return (
    <>
      <div className="vp-body vp-adjust">
        <div aria-live="polite">
          {problems.length > 0 && (
            <section className="vp-warns" aria-label={t.bar.problems(problems.length)}>
              <button type="button" className="vp-seeall" aria-expanded={!folded} aria-controls={`${id}-problems`} onClick={() => setFolded(!folded)}>
                <TriangleAlert size={18} strokeWidth={1.6} aria-hidden />
                <span>{t.bar.problems(problems.length)}</span>
                <ChevronDown size={16} strokeWidth={1.8} aria-hidden />
              </button>
              <ul id={`${id}-problems`} hidden={folded}>{problems.map(spot)}</ul>
            </section>
          )}
        </div>
        <ItemForm geo={geo} plan={plan} item={item} onPatch={onPatch} onSlide={onSlide} />
        {(facts.length > 0 || good.length > 0) && (
          <section className="vp-known" aria-label={t.adjust.facts}>
            <div className="vp-sub"><h3>{t.adjust.facts}</h3></div>
            {facts.length > 0 && <dl>{facts.map((f) => <div key={f.name}><dt>{f.name}</dt><dd>{f.value}</dd></div>)}</dl>}
            {good.length > 0 && <ul>{good.map(spot)}</ul>}
          </section>
        )}
        {problems.length === 0 && <p className="vp-ok">✓ {te.fits}</p>}
      </div>
      <footer className="vp-foot">
        <button type="button" className="vp-pill is-danger" onClick={onDelete}>{te.delete}</button>
        <button type="button" className="vp-pill" onClick={onDuplicate}>{te.duplicate}</button>
      </footer>
    </>
  )
}
