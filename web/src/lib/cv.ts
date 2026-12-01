export const CV_SCHEMA_VERSION = 1

export interface CvRun {
  text: string
  bold?: boolean
  href?: string
}

export type CvRichText = CvRun[]

export interface CvParagraph {
  id: string
  text: CvRichText
}

export interface CvBullet extends CvParagraph {
  hidden: boolean
}

export interface CvRole {
  id: string
  title: string
  location: string
  dates: string
  bullets: CvBullet[]
}

export interface CvEmployer {
  id: string
  name: string
  roles: CvRole[]
}

export interface CvEntry extends CvParagraph {
  heading: string
  organization?: string
  location?: string
  dates?: string
}

export const CV_CONTACT_KINDS = ['email', 'phone', 'location', 'linkedin', 'link'] as const
export type CvContactKind = typeof CV_CONTACT_KINDS[number]

export interface CvContact {
  id: string
  kind: CvContactKind
  text: string
  href?: string
}

interface CvSectionBase {
  id: string
  heading: string
  column: 'sidebar' | 'main'
  pageBreakBefore?: boolean
}

export type CvSection = CvSectionBase & (
  | { kind: 'profile'; paragraphs: CvParagraph[] }
  | { kind: 'contacts'; contacts: CvContact[] }
  | { kind: 'skills'; entries: CvEntry[] }
  | { kind: 'education'; entries: CvEntry[] }
  | { kind: 'earlier'; entries: CvEntry[] }
  | { kind: 'experience'; employers: CvEmployer[] }
)

export const CV_FONTS = ['Carlito', 'Arial', 'Calibri', 'Georgia', 'Verdana', 'Times New Roman'] as const
export type CvFont = typeof CV_FONTS[number]

export const CV_ICON_SYMBOLS = [
  'linkedin', 'envelope', 'phone', 'pin', 'link', 'profile', 'briefcase',
  'graduation', 'tools', 'history', 'compass',
] as const
export type CvIconSymbol = typeof CV_ICON_SYMBOLS[number]

export interface CvIcon {
  symbol: CvIconSymbol
  color: string
  visible: boolean
  inheritEmployer: boolean
}

const NAVY_COLORS = {
  banner: '#19345C',
  bannerText: '#FFFFFF',
  sidebar: '#F1F0ED',
  employer: '#365E70',
  body: '#000000',
  timeline: '#EBD3AF',
  divider: '#EBD3AF',
  accent: '#987340',
  bullet: '#000000',
}

export type CvColorKey = keyof typeof NAVY_COLORS
export const CV_COLOR_KEYS = Object.keys(NAVY_COLORS) as CvColorKey[]

export const CV_THEME_LIMITS = {
  nameSize: { min: 16, max: 44, step: 0.5 },
  titleSize: { min: 8, max: 24, step: 0.5 },
  headingSize: { min: 8, max: 20, step: 0.5 },
  bodySize: { min: 7, max: 17, step: 0.5 },
  bulletSpacing: { min: 0, max: 6, step: 0.1 },
  sidebarWidth: { min: 36, max: 82, step: 1 },
  cornerRadius: { min: 0, max: 8, step: 0.5 },
} as const

export type CvThemeNumber = keyof typeof CV_THEME_LIMITS

export interface CvTheme extends Record<CvThemeNumber, number> {
  colors: Record<CvColorKey, string>
  fontFamily: CvFont
  icons: Record<string, CvIcon>
  matchSectionIcons: boolean
}

export const NAVY_GOLD: CvTheme = {
  colors: NAVY_COLORS,
  fontFamily: 'Carlito',
  nameSize: 34,
  titleSize: 16,
  headingSize: 15,
  bodySize: 10,
  bulletSpacing: 0.8,
  sidebarWidth: 50,
  cornerRadius: 3,
  icons: {},
  matchSectionIcons: false,
}

export const WINE_GOLD: CvTheme = {
  ...NAVY_GOLD,
  colors: { ...NAVY_GOLD.colors, banner: '#5B1925' },
  icons: {},
}

export interface CvThemePreset {
  id: string
  name: string
  theme: CvTheme
}

export const CV_BUILT_IN_PRESETS: readonly CvThemePreset[] = [
  { id: 'navy-gold', name: 'Navy & Gold', theme: NAVY_GOLD },
  { id: 'wine-gold', name: 'Wine & Gold', theme: WINE_GOLD },
]

export interface CvDocument {
  schemaVersion: typeof CV_SCHEMA_VERSION
  revision: number
  id: string
  title: string
  kind: 'master' | 'tailored'
  sourceId?: string
  header: { name: string; title: string }
  sections: CvSection[]
  theme: CvTheme
  layout: { zoom: number }
}

export function cloneCv(document: CvDocument, id: string, title: string): CvDocument {
  return { ...structuredClone(document), id, title, kind: 'tailored', sourceId: document.id, revision: 0 }
}

/** Common projection for preview, measurements and exports. */
export function visibleCvSections(sections: CvDocument['sections']): CvDocument['sections'] {
  return sections.map(section => section.kind !== 'experience' ? section : {
    ...section,
    employers: section.employers.map(employer => ({
      ...employer,
      roles: employer.roles.map(role => ({ ...role, bullets: role.bullets.filter(bullet => !bullet.hidden) })),
    })),
  })
}

export function visibleCv(document: CvDocument): CvDocument {
  return { ...document, sections: visibleCvSections(document.sections) }
}

const CONTACT_ICONS: Record<CvContactKind, Pick<CvIcon, 'symbol' | 'color'>> = {
  email: { symbol: 'envelope', color: '#AD614F' },
  phone: { symbol: 'phone', color: '#985646' },
  location: { symbol: 'pin', color: '#947039' },
  linkedin: { symbol: 'linkedin', color: '#0A66C2' },
  link: { symbol: 'link', color: '#54697A' },
}

const SECTION_ICONS: Record<CvSection['kind'], CvIconSymbol> = {
  contacts: 'profile',
  profile: 'profile',
  experience: 'briefcase',
  education: 'graduation',
  skills: 'tools',
  earlier: 'history',
}

export function defaultCvIcon(theme: CvTheme, item: CvSection | CvContact): CvIcon {
  if ('column' in item) {
    return {
      symbol: SECTION_ICONS[item.kind],
      color: NAVY_GOLD.colors.employer,
      visible: item.column === 'main',
      inheritEmployer: theme.matchSectionIcons,
    }
  }
  return { ...CONTACT_ICONS[item.kind], visible: true, inheritEmployer: false }
}

export function resolveCvIcon(theme: CvTheme, item: CvSection | CvContact): CvIcon {
  const icon = Object.hasOwn(theme.icons, item.id) ? theme.icons[item.id] : defaultCvIcon(theme, item)
  return { ...icon, color: icon.inheritEmployer ? theme.colors.employer : icon.color }
}

/** CVs can be imported or shared, so permit only explicit safe protocols. */
export function safeCvHref(value: unknown): string | undefined {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value)) return undefined
  const href = value.trim()
  try {
    const url = new URL(href)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && /^https?:\/\//i.test(href) && url.hostname) return href
    if ((url.protocol === 'mailto:' || url.protocol === 'tel:') && url.pathname) return href
  } catch {
    return undefined
  }
  return undefined
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,119}$/i.test(value)

const isHex = (value: unknown): value is string =>
  typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)

function isOneOf<Value extends string>(value: unknown, options: readonly Value[]): value is Value {
  return typeof value === 'string' && (options as readonly string[]).includes(value)
}

function decodeIcon(value: unknown): CvIcon | null {
  if (!isRecord(value) || !isOneOf(value.symbol, CV_ICON_SYMBOLS) || !isHex(value.color)) return null
  return {
    symbol: value.symbol,
    color: value.color,
    visible: value.visible !== false,
    inheritEmployer: value.inheritEmployer === true,
  }
}

export function decodeCvTheme(value: unknown): CvTheme {
  const raw = isRecord(value) ? value : {}
  const theme = structuredClone(NAVY_GOLD)
  if (isOneOf(raw.fontFamily, CV_FONTS)) theme.fontFamily = raw.fontFamily
  if (typeof raw.matchSectionIcons === 'boolean') theme.matchSectionIcons = raw.matchSectionIcons

  if (isRecord(raw.colors)) {
    for (const key of CV_COLOR_KEYS) {
      const color = raw.colors[key]
      if (isHex(color)) theme.colors[key] = color
    }
  }
  for (const key of Object.keys(CV_THEME_LIMITS) as CvThemeNumber[]) {
    const size = raw[key]
    const { min, max } = CV_THEME_LIMITS[key]
    if (typeof size === 'number' && size >= min && size <= max) theme[key] = size
  }
  if (isRecord(raw.icons)) {
    for (const [id, value] of Object.entries(raw.icons)) {
      const icon = isId(id) ? decodeIcon(value) : null
      if (icon) theme.icons[id] = icon
    }
  }
  return theme
}

export function decodeCvThemePreset(value: unknown): CvThemePreset | null {
  if (!isRecord(value) || !isId(value.id) || typeof value.name !== 'string' || !value.name.trim()) return null
  return { id: value.id, name: value.name, theme: decodeCvTheme(value.theme) }
}

function decodeList<T>(value: unknown, decode: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null
  const result: T[] = []
  for (const raw of value) {
    const item = decode(raw)
    if (!item) return null
    result.push(item)
  }
  return result
}

function decodeRun(value: unknown): CvRun | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null
  const run: CvRun = { text: value.text }
  if (typeof value.bold === 'boolean') run.bold = value.bold
  const href = safeCvHref(value.href)
  if (href) run.href = href
  return run
}

function decodeSections(value: unknown): CvSection[] | null {
  const ids = new Set<string>()

  function item(value: unknown): (Record<string, unknown> & { id: string }) | null {
    if (!isRecord(value) || !isId(value.id) || ids.has(value.id)) return null
    ids.add(value.id)
    return { ...value, id: value.id }
  }

  function paragraph(value: unknown): CvParagraph | null {
    const raw = item(value)
    if (!raw) return null
    const text = decodeList(raw.text, decodeRun)
    return text && { id: raw.id, text }
  }

  function entry(value: unknown): CvEntry | null {
    if (!isRecord(value) || typeof value.heading !== 'string') return null
    const decoded = paragraph(value)
    if (!decoded) return null
    const result: CvEntry = { ...decoded, heading: value.heading }
    for (const key of ['organization', 'location', 'dates'] as const) {
      const field = value[key]
      if (field === undefined) continue
      if (typeof field !== 'string') return null
      result[key] = field
    }
    return result
  }

  function bullet(value: unknown): CvBullet | null {
    if (!isRecord(value) || (value.hidden !== undefined && typeof value.hidden !== 'boolean')) return null
    const decoded = paragraph(value)
    return decoded && { ...decoded, hidden: value.hidden === true }
  }

  function role(value: unknown): CvRole | null {
    const raw = item(value)
    if (!raw || typeof raw.title !== 'string' || typeof raw.location !== 'string' || typeof raw.dates !== 'string') return null
    const bullets = decodeList(raw.bullets, bullet)
    return bullets && { id: raw.id, title: raw.title, location: raw.location, dates: raw.dates, bullets }
  }

  function employer(value: unknown): CvEmployer | null {
    const raw = item(value)
    if (!raw || typeof raw.name !== 'string') return null
    const roles = decodeList(raw.roles, role)
    return roles && { id: raw.id, name: raw.name, roles }
  }

  function contact(value: unknown): CvContact | null {
    const raw = item(value)
    if (!raw || !isOneOf(raw.kind, CV_CONTACT_KINDS) || typeof raw.text !== 'string') return null
    const href = safeCvHref(raw.href)
    return { id: raw.id, kind: raw.kind, text: raw.text, ...(href ? { href } : {}) }
  }

  return decodeList(value, (value): CvSection | null => {
    const raw = item(value)
    if (!raw || typeof raw.heading !== 'string' || (raw.column !== 'main' && raw.column !== 'sidebar')) return null
    const base: CvSectionBase = { id: raw.id, heading: raw.heading, column: raw.column }
    if (typeof raw.pageBreakBefore === 'boolean') base.pageBreakBefore = raw.pageBreakBefore
    switch (raw.kind) {
      case 'profile': {
        const paragraphs = decodeList(raw.paragraphs, paragraph)
        return paragraphs && { ...base, kind: raw.kind, paragraphs }
      }
      case 'contacts': {
        const contacts = decodeList(raw.contacts, contact)
        return contacts && { ...base, kind: raw.kind, contacts }
      }
      case 'experience': {
        const employers = decodeList(raw.employers, employer)
        return employers && { ...base, kind: raw.kind, employers }
      }
      case 'skills':
      case 'education':
      case 'earlier': {
        const entries = decodeList(raw.entries, entry)
        return entries && { ...base, kind: raw.kind, entries }
      }
      default:
        return null
    }
  })
}

/**
 * Portable JSON backup of a CV. Lossless (hidden bullets are kept); the
 * revision is omitted because it is a per-database save counter.
 */
export function cvToJson(document: CvDocument): string {
  const decoded = decodeCv(document)
  if (!decoded) throw new Error('Cannot export an invalid CV')
  const { revision: _revision, ...portable } = decoded
  return JSON.stringify(portable, null, 2)
}

/** Strict for user content and identity. Defaults are safe for optional display settings. */
export function decodeCv(value: unknown): CvDocument | null {
  if (!isRecord(value) || !isId(value.id) || typeof value.title !== 'string') return null
  if (value.schemaVersion !== undefined && value.schemaVersion !== CV_SCHEMA_VERSION) return null
  if (value.kind !== 'master' && value.kind !== 'tailored') return null
  if (value.sourceId !== undefined && !isId(value.sourceId)) return null
  if (!isRecord(value.header) || typeof value.header.name !== 'string' || typeof value.header.title !== 'string') return null
  const revision = value.revision === undefined ? 0 : value.revision
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null
  const sections = decodeSections(value.sections)
  if (!sections) return null
  const zoom = isRecord(value.layout) ? value.layout.zoom : undefined
  const layout = { zoom: typeof zoom === 'number' && zoom >= 0.5 && zoom <= 2 ? zoom : 1 }
  return {
    schemaVersion: CV_SCHEMA_VERSION,
    revision,
    id: value.id,
    title: value.title,
    kind: value.kind,
    ...(value.sourceId ? { sourceId: value.sourceId } : {}),
    header: { name: value.header.name, title: value.header.title },
    sections,
    theme: decodeCvTheme(value.theme),
    layout,
  }
}
