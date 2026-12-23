// node pack.mjs <private-dir> <out.hemroom>   One file to import in Hemma OS (see realistic/pack.ts).
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { roomFiles } from './viewer/files.mjs'

const [dir, out] = process.argv.slice(2)
const files = roomFiles(dir), scenes = Object.keys(files).filter((n) => n.endsWith('scene.json')).map((n) => JSON.parse(readFileSync(files[n], 'utf8')))
const used = new Set(scenes.flatMap((s) => s.materials.flatMap((m) => [m.map, m.normal])))
const keep = (keys) => (o) => Object.fromEntries(keys.map((k) => [k, o[k]]))
const index = {}, parts = []
let at = 0
for (const [name, path] of Object.entries(files)) {
  if (name.startsWith('tex/') && !used.has(name)) continue
  let b = readFileSync(path)
  if (name.endsWith('room.json')) { // only what walking and the layout check need
    const { geo, ceiling, partitions, furniture, windows, materials, storage, closets, stairHoles, lower, below } = JSON.parse(b)
    const hallway = name.startsWith('hallway/'), beyond = hallway || name.startsWith('landing/')
    b = Buffer.from(JSON.stringify({
      geo: keep(beyond ? ['KZ', 'L'] : ['KZ'])(geo), ceiling, partitions: partitions.map(keep(beyond ? ['x', 't', 'doorZ', 'doorW', 'hinge', 'swingTo'] : ['x', 't'])),
      furniture: furniture.map(keep(['type', 'corners'])), windows: windows.map(keep(['slope', 'x0', 'x1', 's0', 's1'])), materials,
      ...(beyond && { storage: storage.map(keep(['x0', 'xe', 'zf', 'zb', 'sg', 'door'])), closets: closets.map(keep(['x0', 'x1', 'zd', 'zb', 'sg', 'E'])), stairHoles }),
      ...(hallway && { lower, below: { ...keep(['y0', 'slab', 'px', 'inner', 'hall', 'window'])(below), parts: below.parts.filter((p) => p.kind === 'door') } }),
    }))
  }
  const gzip = !name.endsWith('.jpg')
  if (gzip) b = gzipSync(b, { level: 6 })
  index[name] = [at, b.length, +gzip]
  parts.push(b)
  at += b.length
}
const head = Buffer.from(JSON.stringify(index)), size = Buffer.alloc(4)
size.writeUInt32LE(head.length)
writeFileSync(out, Buffer.concat([Buffer.from('HEMROOM1'), size, head, ...parts]))
console.log(`${Object.keys(index).length} files, ${(at / 1048576).toFixed(1)} MB`)
