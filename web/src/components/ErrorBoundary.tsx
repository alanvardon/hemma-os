import { useRouteError, isRouteErrorResponse } from 'react-router-dom'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

export default function ErrorBoundary() {
  const error = useRouteError()
  const t = useMessages(m)
  const offline = typeof navigator !== 'undefined' && !navigator.onLine
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error)

  return (
    <main className="errpage" role="alert">
      <div className="errpage-card">
        <p className="errpage-kicker">Hemma·OS</p>
        <h1 className="errpage-title">
          {offline ? t.errorPage.offlineTitle : t.errorPage.errorTitle}
        </h1>
        <p className="errpage-lead">
          {offline ? t.errorPage.offlineLead : t.errorPage.errorLead}
        </p>
        <div className="errpage-actions">
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            {t.common.retry}
          </button>
          <a
            className="btn btn-ghost"
            href={import.meta.env.BASE_URL + '#/'}
            onClick={() => setTimeout(() => window.location.reload(), 0)}
          >
            {t.errorPage.home}
          </a>
        </div>
        {import.meta.env.DEV && (
          <details className="errpage-detail">
            <summary>{t.errorPage.detail}</summary>
            <pre>{detail}</pre>
          </details>
        )}
      </div>
    </main>
  )
}
