import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { openPack } from './pack'

function make(files: Record<string, { body: string; gzip?: boolean }>, edit: (dir: Record<string, unknown>) => void = () => {}, magic = 'HEMROOM1'): ArrayBuffer {
  const dir: Record<string, unknown> = {}
  const parts: Buffer[] = []
  let at = 0
  for (const [name, f] of Object.entries(files)) {
    const b = f.gzip ? gzipSync(f.body) : Buffer.from(f.body)
    dir[name] = [at, b.length, f.gzip ? 1 : 0]
    parts.push(b)
    at += b.length
  }
  edit(dir)
  const head = Buffer.from(JSON.stringify(dir)), size = Buffer.alloc(4)
  size.writeUInt32LE(head.length)
  return new Uint8Array(Buffer.concat([Buffer.from(magic), size, head, ...parts])).buffer
}
const files = { 'room.json': { body: '{"a":1}' }, 'scene.json': { body: '{}' }, 'scene.bin': { body: 'xyz' }, 'midday/light.json': { body: '{"b":2}', gzip: true } }

describe('openPack', () => {
  it('reads plain and compressed files', async () => {
    const p = openPack(make(files))!
    expect(await p.json('room.json')).toEqual({ a: 1 })
    expect(await p.json('midday/light.json')).toEqual({ b: 2 })
    expect(new TextDecoder().decode(await p.bytes('scene.bin'))).toBe('xyz')
    await expect(p.bytes('toString')).rejects.toThrow()
  })
  it.each([
    ['another kind of file', make(files, undefined, 'glTF\0\0\0\0')],
    ['an empty file', new ArrayBuffer(0)],
    ['a missing room', make({ 'scene.json': { body: '{}' } })],
    ['a file past the end', make(files, (d) => { d['scene.bin'] = [0, 1e9, 0] })],
    ['a negative offset', make(files, (d) => { d['scene.bin'] = [-4, 2, 0] })],
    ['a path that climbs', make(files, (d) => { d['../x.bin'] = [0, 1, 0] })],
    ['a web address', make(files, (d) => { d['https://example.com/x.jpg'] = [0, 1, 0] })],
  ])('refuses %s', (_, pack) => expect(openPack(pack)).toBeNull())
  it('takes a landing and a hallway beside the bedroom, but no other folders', () => {
    expect(openPack(make({ ...files, 'hallway/room.json': { body: '{}' }, 'hallway/golden/light-steps.bin': { body: 'x' } }))?.names).toContain('hallway/golden/light-steps.bin')
    expect(openPack(make({ ...files, 'landing/room.json': { body: '{}' }, 'landing/night/probe.bin': { body: 'x' } }))?.names).toContain('landing/night/probe.bin')
    expect(openPack(make({ ...files, 'attic/room.json': { body: '{}' } }))).toBeNull()
  })
  it('refuses a cut-off download', () => {
    const whole = make(files)
    expect(openPack(whole.slice(0, whole.byteLength - 5))).toBeNull()
  })
})
