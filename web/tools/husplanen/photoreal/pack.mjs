// node pack.mjs <private-dir> <out.hemroom>   One file to import in Hemma OS (see realistic/pack.ts).
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { roomFiles } from './viewer/files.mjs'

const [dir, out] = process.argv.slice(2)
const files = roomFiles(dir), scene = JSON.parse(readFileSync(files['scene.json'], 'utf8'))
const used = new Set(scene.materials.flatMap((m) => [m.map, m.normal]))
const index = {}, parts = []
let at = 0
for (const [name, path] of Object.entries(files)) {
  if (name.startsWith('tex/') && !used.has(name)) continue
  let b = readFileSync(path)
  if (name === 'room.json') { // only what walking and the layout check need
    const { geo, ceiling, partitions, furniture, windows, materials } = JSON.parse(b)
    b = Buffer.from(JSON.stringify({ geo: { KZ: geo.KZ }, ceiling, partitions: partitions.map(({ x, t }) => ({ x, t })), furniture: furniture.map(({ type, corners }) => ({ type, corners })), windows: windows.map(({ slope, x0, x1, s0, s1 }) => ({ slope, x0, x1, s0, s1 })), materials }))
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
