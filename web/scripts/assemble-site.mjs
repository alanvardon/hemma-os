// Run from the repository root after the Vite build. CI and deploy must
// exercise the same packaging path, including Vite's unbundled public assets.
import assert from 'node:assert/strict'
import { cpSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BED_MODELS, MODEL_VARIANTS } from '../src/lib/husplanen/modelFit.ts'
import { SETS } from '../src/routes/husplanen/scene/textures.ts'

// To check an existing package without copying files, pass --verify-only [directory].
const verifyOnly = process.argv[2] === '--verify-only'
const site = process.argv[verifyOnly ? 3 : 2] ?? '_site'
const dist = 'web/dist'

// Keep the deployment allowlist narrow. Only runtime artwork goes to the
// public site, never source artwork, documentation or unrelated public files.
if (!verifyOnly) {
  for (const file of ['index.html', '_headers', 'bk-assets', 'vindsplanen/models', 'vindsplanen/tex']) {
    cpSync(join(dist, file), join(site, file), { recursive: true })
  }
  for (const file of ['icon.svg', 'manifest.webmanifest']) cpSync(file, join(site, file))
}

// Check against the scene's registries, independently of what made it into
// dist. A missing asset otherwise silently leaves the procedural fallback.
const models = [...MODEL_VARIANTS, ...BED_MODELS].map(({ file }) => `models/${file}`)
const textures = ['tex/meadow.jpg', 'tex/meadow-3k.jpg']
for (const set of Object.keys(SETS)) {
  for (const res of ['1k', '2k']) {
    for (const layer of ['color', 'normal', 'orm']) textures.push(`tex/${set}/${res}/${layer}.jpg`)
  }
}

for (const file of [...models, ...textures]) {
  const path = join('vindsplanen', file)
  const source = readFileSync(join('web/public', path))
  const packaged = readFileSync(join(site, path))
  assert(source.length > 12, `Empty or truncated artwork: ${path}`)
  if (file.endsWith('.glb')) {
    assert(source.toString('ascii', 0, 4) === 'glTF' && source.readUInt32LE(8) === source.length, `Invalid GLB: ${path}`)
  } else {
    assert(source[0] === 0xff && source[1] === 0xd8 && source.at(-2) === 0xff && source.at(-1) === 0xd9, `Invalid JPEG: ${path}`)
  }
  assert(packaged.equals(source), `Packaged asset differs from source: ${path}`)
}
console.log(`Verified ${models.length} House Plan models and ${textures.length} texture images in ${site}.`)
