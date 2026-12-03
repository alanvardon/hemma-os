import type { CvBullet, CvContact, CvEmployer, CvEntry, CvParagraph, CvRichText, CvRole, CvSection } from './cv'

export const sectionLabels: Record<CvSection['kind'], string> = {
  profile: 'Profil',
  contacts: 'Kontaktuppgifter',
  skills: 'Kompetenser',
  education: 'Utbildning',
  earlier: 'Tidigare erfarenhet',
  experience: 'Arbetslivserfarenhet',
}

export const contactLabels: Record<CvContact['kind'], string> = {
  email: 'E-post',
  phone: 'Telefon',
  linkedin: 'LinkedIn',
  location: 'Ort',
  link: 'Länk',
}

export type CvLabelItem =
  | { type: 'section'; item: CvSection }
  | { type: 'employer'; item: CvEmployer }
  | { type: 'role'; item: CvRole }
  | { type: 'entry'; item: CvEntry }
  | { type: 'contact'; item: CvContact }
  | { type: 'paragraph'; item: CvParagraph }
  | { type: 'bullet'; item: CvBullet }

const plain = (runs: CvRichText) => runs.map((run) => run.text).join('')

/** Display label for any CV item, with a Swedish fallback when it is empty. */
export function cvItemLabel(row: CvLabelItem): string {
  switch (row.type) {
    case 'section': return row.item.heading || sectionLabels[row.item.kind]
    case 'employer': return row.item.name || 'Arbetsgivare'
    case 'role': return row.item.title || 'Roll'
    case 'entry': return row.item.heading || plain(row.item.text) || 'Post'
    case 'contact': return row.item.text || contactLabels[row.item.kind]
    case 'paragraph': return plain(row.item.text) || 'Stycke'
    case 'bullet': return plain(row.item.text) || 'Punkt'
  }
}
