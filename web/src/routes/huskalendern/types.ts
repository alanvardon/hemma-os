import type { HouseItem } from '../../lib/huskalendern'

export interface House {
  /** The saved rows. */
  items: readonly HouseItem[]
  today: string
  /** Something is being saved. */
  busy: boolean
}
export type Kind = 'job' | 'contract' | 'done'
