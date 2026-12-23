import { useId } from 'react'
import { outdatedRules, type Constants, type OutdatedRule } from '../lib/calc'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

// Tells the user that these settings still hold the rules replaced on 1 April
// 2026. Saved settings are never changed silently: onUpdate is the only way.
// Renders nothing when there is nothing outdated.
export default function RulesNotice({ constants, onUpdate }: { constants: Constants; onUpdate: () => void }) {
  const t = useMessages(m).rulesNotice
  const titleId = useId()
  const outdated = outdatedRules(constants)
  if (outdated.length === 0) return null
  const lines: Record<OutdatedRule, string> = { minDownPayment: t.minDownPayment, incomeSurcharge: t.incomeSurcharge }

  return (
    <div className="rules-notice" role="note" aria-labelledby={titleId}>
      <p className="rules-notice-title" id={titleId}>{t.title}</p>
      <ul>
        {outdated.map((rule) => <li key={rule}>{lines[rule]}</li>)}
      </ul>
      <button type="button" className="btn btn-ghost" onClick={onUpdate}>{t.update}</button>
    </div>
  )
}
