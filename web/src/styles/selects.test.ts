import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// `background: …` on a dropdown removes the arrow that selects.css draws, and
// leaves a box that doesn't look like something to open.
const FILES = [
  ...readdirSync(resolve('src/styles')).filter((name) => name.endsWith('.css')).map((name) => `src/styles/${name}`),
  'src/routes/cv-editor/cv-editor.css',
]
const DROPDOWN = /(^|[\s(,])select\b|\.(select|seg-select|hh-invite-input)\b/

describe('dropdown styles', () => {
  it.each(FILES)('%s keeps the arrow on dropdowns', (file) => {
    const css = readFileSync(resolve(file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const bad = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector, body]) => DROPDOWN.test(selector) && !/picker|option/.test(selector) && /(^|[;\s])background:/.test(body))
      .map(([, selector]) => selector.trim())
      // Draws an arrow of its own beside the dropdown.
      .filter((selector) => selector !== '.vp-sel select')
    expect(bad).toEqual([])
  })
})
