import { money, type SalarySubmission } from '../../lib/hushallsbudget'
import { transferSentence, type TransferCopy } from '../loner-labels'

const NBSP = '\u00a0'
/** Whole kronor, kept on one line. */
export const kr = (amount: number) => money(amount).replace('-', '−').replace(/ /g, NBSP)

/** "Robin betalar Kim 2 700 kr", or that they are even. */
export const sentence = (row: SalarySubmission, copy: TransferCopy) => (
  transferSentence(row, { ...copy, pays: (from, to, amount) => copy.pays(from, to, amount.replace(/ /g, NBSP)) }))
