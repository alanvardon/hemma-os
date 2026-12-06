import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { Briefcase, Compass, GraduationCap, History, Link2, Mail, MapPin, Phone, UserRound, Wrench } from 'lucide-react'
import { resolveCvIcon, safeCvHref, type CvDocument, type CvIconSymbol, type CvRichText, type CvTheme } from '../../lib/cv'
import type { CvPageData, CvPageItem } from '../../lib/cv-pagination'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import './cv-page.css'

export type CvPreviewSelection =
  | { type: 'header'; field: 'name' | 'title' }
  | { type: 'section' | 'paragraph' | 'contact' | 'entry' | 'employer' | 'role' | 'bullet' | 'icon'; id: string }

interface SelectionProps {
  selected?: CvPreviewSelection
  onSelect?: (selection: CvPreviewSelection) => void
}

const MARKS = {
  envelope: Mail, phone: Phone, pin: MapPin, link: Link2, profile: UserRound,
  briefcase: Briefcase, graduation: GraduationCap, tools: Wrench, history: History, compass: Compass,
} as const

export function CvIconMark({ symbol }: { symbol: CvIconSymbol }) {
  if (symbol === 'linkedin') {
    return (
      <svg data-cv-icon={symbol} viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M4 8.8h3.4V20H4zm1.7-5.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM10 8.8h3.3v1.5h.1A3.6 3.6 0 0 1 16.6 8c3.5 0 4.2 2.3 4.2 5.3V20h-3.5v-5.9c0-1.4 0-3.2-1.9-3.2s-2.1 1.5-2.1 3.1v6H10z" />
      </svg>
    )
  }
  const Icon = MARKS[symbol]
  return <Icon data-cv-icon={symbol} aria-hidden="true" strokeWidth={2} />
}

function iconForeground(background: string) {
  const value = Number.parseInt(background.slice(1), 16)
  const channels = [value >> 16, (value >> 8) & 255, value & 255]
  const linear = channels.map(channel => {
    const encoded = channel / 255
    return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
  })
  const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
  return luminance > 0.36 ? '#152027' : '#FFFFFF'
}

function cvThemeStyle(theme: CvTheme): CSSProperties {
  const { colors } = theme
  return {
    '--cv-banner': colors.banner,
    '--cv-banner-text': colors.bannerText,
    '--cv-sidebar-fill': colors.sidebar,
    '--cv-employer': colors.employer,
    '--cv-body-color': colors.body,
    '--cv-timeline': colors.timeline,
    '--cv-divider': colors.divider,
    '--cv-accent': colors.accent,
    '--cv-bullet-color': colors.bullet,
    '--cv-font': '"' + theme.fontFamily + '", Carlito, Arial, sans-serif',
    '--cv-name-size': theme.nameSize + 'pt',
    '--cv-title-size': theme.titleSize + 'pt',
    '--cv-heading-size': theme.headingSize + 'pt',
    '--cv-base-body-size': theme.bodySize + 'pt',
    '--cv-bullet-spacing': theme.bulletSpacing + 'mm',
    '--cv-sidebar-width': theme.sidebarWidth + 'mm',
    '--cv-radius': theme.cornerRadius + 'mm',
  } as CSSProperties
}

function isSelected(current: CvPreviewSelection | undefined, target: CvPreviewSelection) {
  if (!current || current.type !== target.type) return false
  if (current.type === 'header' && target.type === 'header') return current.field === target.field
  return 'id' in current && 'id' in target && current.id === target.id
}

function selectable(target: CvPreviewSelection, { selected, onSelect }: SelectionProps) {
  if (!onSelect) return {}
  return {
    'data-cv-selectable': true,
    'data-cv-selected': isSelected(selected, target) || undefined,
    onClick: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault()
      onSelect(target)
    },
  }
}

export function CvRich({ text }: { text: CvRichText }) {
  return (
    <span className="cv-page-rich">
      {text.map((run, index) => {
        const href = safeCvHref(run.href)
        const content = run.bold ? <strong>{run.text}</strong> : run.text
        return href
          ? <a key={index} href={href} target="_blank" rel="noreferrer">{content}</a>
          : <span key={index}>{content}</span>
      })}
    </span>
  )
}

function PageIcon({
  item, theme, label, selected, onSelect,
}: SelectionProps & { item: Parameters<typeof resolveCvIcon>[1]; theme: CvTheme; label: string }) {
  const t = useMessages(m).pageAria
  const icon = resolveCvIcon(theme, item)
  if (!icon.visible) return null
  const props = {
    className: 'cv-page-icon',
    style: { backgroundColor: icon.color, color: iconForeground(icon.color) },
    'data-cv-icon-slot': item.id,
  }
  const mark = <CvIconMark symbol={icon.symbol} />
  const target: CvPreviewSelection = { type: 'icon', id: item.id }
  return onSelect ? (
    <button
      {...props}
      type="button"
      aria-label={t.changeIcon(label)}
      data-cv-selectable
      data-cv-selected={isSelected(selected, target) || undefined}
      onClick={() => onSelect(target)}
    >
      {mark}
    </button>
  ) : <span aria-hidden="true" {...props}>{mark}</span>
}

function PageRowContent({
  row, theme, ...selection
}: SelectionProps & { row: CvPageItem; theme: CvTheme }): ReactNode {
  const choose = selectable({ type: row.kind, id: row.key }, selection)
  switch (row.kind) {
    case 'section':
      return (
        <div className="cv-page-section-heading">
          <PageIcon item={row.section} theme={theme} label={row.section.heading} {...selection} />
          <h2 {...choose}>{row.section.heading}</h2>
        </div>
      )
    case 'employer':
      return <h3 {...choose}>{row.employer.name}</h3>
    case 'role': {
      const { location, dates, title } = row.role
      return (
        <div {...choose}>
          <h4>{title}</h4>
          <div className="cv-page-role-detail">{[location, dates].filter(Boolean).join(' / ')}</div>
        </div>
      )
    }
    case 'contact': {
      const href = safeCvHref(row.contact.href)
      return (
        <div className="cv-page-contact">
          <PageIcon item={row.contact} theme={theme} label={row.contact.text} {...selection} />
          <span className="cv-page-contact-label" {...choose}>
            {href ? <a href={href} target="_blank" rel="noreferrer">{row.contact.text}</a> : row.contact.text}
          </span>
        </div>
      )
    }
    case 'paragraph':
      return <p {...choose}><CvRich text={row.text} /></p>
    case 'bullet':
      return (
        <p className="cv-page-bullet" {...choose}>
          {!row.continued && <span className="cv-page-bullet-mark" aria-hidden="true">•</span>}
          <CvRich text={row.text} />
        </p>
      )
    case 'entry': {
      const { heading, organization, location, dates } = row.entry
      return (
        <div {...choose}>
          {!row.continued && (
            <div className="cv-page-entry-detail">
              {heading && <h3>{heading}</h3>}
              {(organization || location) && <div>{[organization, location].filter(Boolean).join(' · ')}</div>}
              {dates && <div className="cv-page-entry-dates">{dates}</div>}
            </div>
          )}
          <CvRich text={row.text} />
        </div>
      )
    }
  }
}

function PageColumn({
  column, rows, theme, ...selection
}: SelectionProps & { column: 'sidebar' | 'main'; rows: CvPageItem[]; theme: CvTheme }) {
  return (
    <div className={`cv-page-column cv-page-${column}`}>
      <div className="cv-page-capacity" data-cv-column={column}>
        <div className="cv-page-rows" data-cv-has-content={rows.length > 0 || undefined}>
          {rows.map((row, index) => (
            <div
              key={row.key}
              className={`cv-page-row cv-page-row--${row.kind}`}
              data-cv-item={row.kind}
              data-cv-item-id={row.key}
              data-cv-section-kind={row.section.kind}
              data-cv-fragment={'continued' in row && row.continued ? 'continuation' : undefined}
              data-cv-first={index === 0 || undefined}
              data-cv-last={index === rows.length - 1 || undefined}
              data-cv-following-role={row.kind === 'role' && !row.firstRole || undefined}
            >
              <PageRowContent row={row} theme={theme} {...selection} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function CvPage({
  document, page, ...selection
}: SelectionProps & { document: CvDocument; page: CvPageData }) {
  const t = useMessages(m).pageAria
  return (
    <article
      className="cv-document-page"
      aria-label={t.pageLabel(page.number)}
      data-page-number={page.number}
      data-cv-compact={page.number > 1 || undefined}
      style={cvThemeStyle(document.theme)}
    >
      <header className="cv-page-banner">
        <h1 {...selectable({ type: 'header', field: 'name' }, selection)}>{document.header.name}</h1>
        {page.number === 1 && (
          <p {...selectable({ type: 'header', field: 'title' }, selection)}>{document.header.title}</p>
        )}
      </header>
      <div className="cv-page-columns">
        <PageColumn column="sidebar" rows={page.sidebar} theme={document.theme} {...selection} />
        <PageColumn column="main" rows={page.main} theme={document.theme} {...selection} />
      </div>
    </article>
  )
}
