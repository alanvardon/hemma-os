import type { Lang } from './i18n/lang'
import type { SavedCvDocument } from './cv-store'

export interface CvLibraryGroups {
  /** Masters in the given order, each with its copies newest first. */
  masters: { master: SavedCvDocument; copies: SavedCvDocument[] }[]
  /** Copies whose master is missing or that never had one. */
  orphans: SavedCvDocument[]
}

const time = (document: SavedCvDocument) => {
  const value = document.updatedAt ? Date.parse(document.updatedAt) : NaN
  return Number.isNaN(value) ? null : value
}

/** Newest first; documents without a usable date keep their relative order after dated ones. */
function newestFirst(documents: SavedCvDocument[]) {
  return documents
    .map((document, index) => ({ document, index, at: time(document) }))
    .sort((a, b) => (a.at === null && b.at === null ? a.index - b.index
      : a.at === null ? 1 : b.at === null ? -1 : b.at - a.at || a.index - b.index))
    .map(({ document }) => document)
}

/** Nests each tailored copy under its master; masters keep their input order. */
export function groupCvLibrary(documents: SavedCvDocument[]): CvLibraryGroups {
  const masters = documents.filter((document) => document.kind === 'master')
  const masterIds = new Set(masters.map((master) => master.id))
  const copies = documents.filter((document) => document.kind !== 'master')
  return {
    masters: masters.map((master) => ({
      master,
      copies: newestFirst(copies.filter((copy) => copy.sourceId === master.id)),
    })),
    orphans: newestFirst(copies.filter((copy) => !copy.sourceId || !masterIds.has(copy.sourceId))),
  }
}

/** "28 nov", or "28 nov 2025" outside the current year ("28 Nov" in English). Empty for missing or invalid dates. */
export function formatCvChangedDate(updatedAt: string | undefined, now = new Date(), lang: Lang = 'sv') {
  const date = updatedAt ? new Date(updatedAt) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  const options: Intl.DateTimeFormatOptions = date.getFullYear() === now.getFullYear()
    ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }
  // sv-SE abbreviates months with a trailing dot ("nov."); drop it for a cleaner line.
  return date.toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', options).replace(/\./g, '')
}
