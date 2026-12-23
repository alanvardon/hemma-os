// node extract.mjs <plan.json> <out.json> [moves.json]
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const [plan, out, moves] = process.argv.slice(2)
const read = (f) => JSON.parse(readFileSync(f, 'utf8'))
const server = await createServer({
  root: fileURLToPath(new URL('../../../', import.meta.url)), configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
})
try {
  const { resolvePlan } = await server.ssrLoadModule('/src/lib/husplanen/resolve.ts')
  const r = resolvePlan(read(plan), moves ? read(moves) : {})
  writeFileSync(out, JSON.stringify(r, null, 1) + '\n')
  r.moved.forEach((m) => console.log('moved', m))
  r.furniture.forEach((f) => f.warnings.length && console.log('WARNING', f.id, f.type, f.warnings.join()))
  r.clashes.forEach((c) => console.log('OVERLAP', c))
  r.partitions.forEach((p) => p.door && p.ceilingAtCorner < p.doorH && console.log(`NOTE door ${p.id}: ${p.doorH} m high, finished ceiling at its corners ${p.ceilingAtCorner.toFixed(3)} m`))
  Object.entries(r.suns).forEach(([k, s]) => console.log('sun', k, s.when, `alt ${(s.altitude * 57.2958).toFixed(1)} az ${(s.azimuth * 57.2958).toFixed(1)}`, s.direction.map((v) => v.toFixed(2)).join(' ')))
} finally {
  await server.close()
}
