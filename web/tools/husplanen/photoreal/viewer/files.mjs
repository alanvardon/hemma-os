// Where each file of a baked room lives in the private folder.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const PRESETS = ['overcast', 'midday', 'golden', 'night']

/** name in the pack -> absolute path */
export function roomFiles(dir) {
  const web = join(dir, 'web'), out = { 'room.json': join(dir, 'build/attic.json') }
  for (const f of ['scene.json', 'scene.bin']) out[f] = join(web, f)
  for (const f of readdirSync(join(web, 'tex'))) out['tex/' + f] = join(web, 'tex', f)
  for (const p of PRESETS) {
    const at = join(web, p)
    if (!existsSync(join(at, 'light.json')) || !existsSync(join(at, 'outside.jpg'))) continue
    for (const f of readdirSync(at)) out[`${p}/${f}`] = join(at, f)
  }
  // The landing and the hallway, once they have been baked for the first time of day
  const plan = join(dir, 'build/house.json')
  for (const zone of ['landing', 'hallway']) {
    const beyond = join(web, zone)
    const lit = PRESETS.filter((p) => existsSync(join(beyond, p, 'light.json')))
    if (!lit.length || !existsSync(plan)) continue
    out[`${zone}/room.json`] = plan
    for (const f of ['scene.json', 'scene.bin']) out[`${zone}/${f}`] = join(beyond, f)
    for (const p of lit) for (const f of readdirSync(join(beyond, p))) out[`${zone}/${p}/${f}`] = join(beyond, p, f)
  }
  return out
}
