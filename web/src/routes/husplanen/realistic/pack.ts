// One private file holding a baked room: "HEMROOM1", a uint32 header length, a
// JSON directory, then the files. It is data only. Nothing in it can name a
// URL, so opening one never makes a request.

const MAGIC = 'HEMROOM1'
export const MAX_PACK = 640 * 1024 * 1024
const NAME = /^(?:(?:landing|hallway)\/)?(?:tex\/|(?:overcast|midday|golden|night)\/)?[\w-]+\.(?:json|bin|jpg)$/

export interface RoomFiles {
  names: string[]
  bytes: (name: string) => Promise<ArrayBuffer>
  json: <T>(name: string) => Promise<T>
}

type Entry = [offset: number, length: number, gzip: 0 | 1]

export function openPack(pack: ArrayBuffer): RoomFiles | null {
  if (!(pack instanceof ArrayBuffer) || pack.byteLength < 12 || pack.byteLength > MAX_PACK) return null
  if (new TextDecoder().decode(new Uint8Array(pack, 0, 8)) !== MAGIC) return null
  const size = new DataView(pack).getUint32(8, true)
  if (size > 1 << 20 || 12 + size > pack.byteLength) return null
  let dir: Record<string, Entry>
  try {
    dir = JSON.parse(new TextDecoder().decode(new Uint8Array(pack, 12, size)))
  } catch {
    return null
  }
  if (!dir || typeof dir !== 'object' || Array.isArray(dir)) return null
  const start = 12 + size, room = pack.byteLength - start
  for (const [name, e] of Object.entries(dir)) {
    if (!NAME.test(name) || !Array.isArray(e) || !e.every((n) => Number.isInteger(n) && n >= 0) || e[0] + e[1] > room) return null
  }
  const names = Object.keys(dir)
  if (!['room.json', 'scene.json', 'scene.bin'].every((n) => Object.hasOwn(dir, n)) || !names.some((n) => n.endsWith('/light.json'))) return null
  const bytes = async (name: string) => {
    if (!Object.hasOwn(dir, name)) throw new Error(`Missing ${name}`)
    const [at, length, gzip] = dir[name]
    const part = pack.slice(start + at, start + at + length)
    if (!gzip) return part
    const stream = new Response(part).body!.pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).arrayBuffer()
  }
  return { names, bytes, json: async (name) => JSON.parse(new TextDecoder().decode(await bytes(name))) }
}
