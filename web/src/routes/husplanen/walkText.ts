// HUD text for walk mode (v41 FP_WHERE and the headroom line, 1815–1826). The
// words live in ./textMessages.ts (sv + en).

import { mustStoop, type Where } from '../../lib/husplanen/walk'
import type { TextMessages } from './textMessages'

export const whereText = (where: Where, t: TextMessages): string => t.walk.where[where]

/** The headroom line: with the stoop warning, and the B9 hint on the old stairs while B9 is a guess. */
export function headText(head: number, where: Where | '', b9Measured: boolean, t: TextMessages): string {
  const stoop = mustStoop(head)
  return (
    t.walk.headroom(Math.round(head * 100)) +
    (stoop ? t.walk.stoop : '') +
    (where === 'old' && stoop && !b9Measured ? t.walk.b9 : '')
  )
}
