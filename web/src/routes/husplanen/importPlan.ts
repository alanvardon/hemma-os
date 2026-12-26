// Parsing pasted plan text: a v41 artifact "Copy plan" export (through
// legacy.ts) or this tool's own export (a PlanV2, `v: 2`). Pure;
// ImportBox.tsx shows the message for a failure.

import { importV1Text } from '../../lib/husplanen/legacy'
import { sanitizePlan, type PlanV2 } from '../../lib/husplanen/plan'

/** The failure messages (messages.ts `save.import*`, sv + en). */
export interface ImportText {
  importEmpty: string
  importNotObject: string
  importTooOld: string
  importInvalid: string
}
const messageFor = (t: ImportText) => ({
  empty: t.importEmpty,
  'not-object': t.importNotObject,
  'too-old': t.importTooOld,
  invalid: t.importInvalid,
})

export type ParsedPlan = { ok: true; plan: PlanV2 } | { ok: false; message: string }

export function parsePlanText(text: string, words: ImportText): ParsedPlan {
  const IMPORT_MESSAGE = messageFor(words)
  const t = text.trim()
  if (!t) return { ok: false, message: IMPORT_MESSAGE.empty }
  try {
    const raw: unknown = JSON.parse(t)
    if (raw && typeof raw === 'object' && (raw as { v?: unknown }).v === 2) {
      const plan = sanitizePlan(raw)
      return plan ? { ok: true, plan } : { ok: false, message: IMPORT_MESSAGE.invalid }
    }
  } catch {
    return { ok: false, message: IMPORT_MESSAGE['not-object'] }
  }
  const r = importV1Text(t)
  return r.ok ? { ok: true, plan: r.plan } : { ok: false, message: IMPORT_MESSAGE[r.reason] }
}

/** Offer `data` as a downloaded .json file. */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
