import { reloadApp } from '../lib/version'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

/**
 * Takes the place of a "nothing here yet" message when the list could not be
 * read and nothing is saved on this device (plan 204): empty is then unknown.
 */
export default function ReadFailed({ text, className }: { text: string; className: string }) {
  const t = useMessages(m).common
  return (
    <div className={'read-failed ' + className} role="status">
      <p>{text}</p>
      <button type="button" className="btn btn-primary" onClick={reloadApp}>{t.retry}</button>
    </div>
  )
}
