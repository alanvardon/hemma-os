import type { CvBullet, CvContact, CvEmployer, CvEntry, CvParagraph, CvRichText, CvRole, CvSection } from './cv'
import { defineMessages, pick, type Lang } from './i18n/lang'

// Editor chrome only (outline, diff list, pickers): the printed CV never reads
// these. Swedish is the default so callers that pass no language are unchanged.
const labels = defineMessages({
  sv: {
    sections: {
      profile: 'Profil',
      contacts: 'Kontaktuppgifter',
      skills: 'Kompetenser',
      education: 'Utbildning',
      earlier: 'Tidigare erfarenhet',
      experience: 'Arbetslivserfarenhet',
    },
    contacts: {
      email: 'E-post',
      phone: 'Telefon',
      linkedin: 'LinkedIn',
      location: 'Ort',
      link: 'Länk',
    },
    employer: 'Arbetsgivare',
    role: 'Roll',
    entry: 'Post',
    paragraph: 'Stycke',
    bullet: 'Punkt',
    header: 'Sidtopp',
  },
  en: {
    sections: {
      profile: 'Profile',
      contacts: 'Contact details',
      skills: 'Skills',
      education: 'Education',
      earlier: 'Earlier experience',
      experience: 'Work experience',
    },
    contacts: {
      email: 'Email',
      phone: 'Phone',
      linkedin: 'LinkedIn',
      location: 'Location',
      link: 'Link',
    },
    employer: 'Employer',
    role: 'Role',
    entry: 'Entry',
    paragraph: 'Paragraph',
    bullet: 'Bullet',
    header: 'Page header',
  },
})

export const cvLabelText = (lang: Lang) => pick(labels, lang)

/** Swedish section names. Also the default headings of newly created sections (CV content). */
export const sectionLabels: Record<CvSection['kind'], string> = labels.sv.sections
export const contactLabels: Record<CvContact['kind'], string> = labels.sv.contacts

export const sectionLabelsFor = (lang: Lang): Record<CvSection['kind'], string> => cvLabelText(lang).sections
export const contactLabelsFor = (lang: Lang): Record<CvContact['kind'], string> => cvLabelText(lang).contacts

export type CvLabelItem =
  | { type: 'section'; item: CvSection }
  | { type: 'employer'; item: CvEmployer }
  | { type: 'role'; item: CvRole }
  | { type: 'entry'; item: CvEntry }
  | { type: 'contact'; item: CvContact }
  | { type: 'paragraph'; item: CvParagraph }
  | { type: 'bullet'; item: CvBullet }

const plain = (runs: CvRichText) => runs.map((run) => run.text).join('')

/** Display label for any CV item, with a fallback in `lang` when it is empty. */
export function cvItemLabel(row: CvLabelItem, lang: Lang = 'sv'): string {
  const t = cvLabelText(lang)
  switch (row.type) {
    case 'section': return row.item.heading || t.sections[row.item.kind]
    case 'employer': return row.item.name || t.employer
    case 'role': return row.item.title || t.role
    case 'entry': return row.item.heading || plain(row.item.text) || t.entry
    case 'contact': return row.item.text || t.contacts[row.item.kind]
    case 'paragraph': return plain(row.item.text) || t.paragraph
    case 'bullet': return plain(row.item.text) || t.bullet
  }
}
