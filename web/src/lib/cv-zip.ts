// DOCX is a ZIP of Open Packaging Convention parts. Stored entries keep this
// independent of compression APIs and the files here are small text and PNGs.
const encoder = new TextEncoder()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function record(length: number) {
  const bytes = new Uint8Array(length)
  const view = new DataView(bytes.buffer)
  return {
    bytes,
    word: (offset: number, value: number) => view.setUint16(offset, value, true),
    long: (offset: number, value: number) => view.setUint32(offset, value, true),
  }
}

export function cvZip(parts: ReadonlyMap<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const entries: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  let directorySize = 0
  for (const [filename, content] of parts) {
    const name = encoder.encode(filename)
    const data = typeof content === 'string' ? encoder.encode(content) : content
    const checksum = crc32(data)

    const entry = record(30 + name.length)
    entry.long(0, 0x04034b50)
    entry.word(4, 20)
    entry.word(6, 0x0800) // UTF-8 entry names
    entry.word(12, 0x0021) // 1980-01-01, the earliest ZIP date
    entry.long(14, checksum)
    entry.long(18, data.length)
    entry.long(22, data.length)
    entry.word(26, name.length)
    entry.bytes.set(name, 30)
    entries.push(entry.bytes, data)

    const index = record(46 + name.length)
    index.long(0, 0x02014b50)
    index.word(4, 20)
    index.word(6, 20)
    index.word(8, 0x0800)
    index.word(14, 0x0021)
    index.long(16, checksum)
    index.long(20, data.length)
    index.long(24, data.length)
    index.word(28, name.length)
    index.long(42, offset)
    index.bytes.set(name, 46)
    directory.push(index.bytes)
    offset += entry.bytes.length + data.length
    directorySize += index.bytes.length
  }

  const end = record(22)
  end.long(0, 0x06054b50)
  end.word(8, parts.size)
  end.word(10, parts.size)
  end.long(12, directorySize)
  end.long(16, offset)

  const archive = new Uint8Array(offset + directorySize + end.bytes.length)
  let cursor = 0
  for (const bytes of [...entries, ...directory, end.bytes]) {
    archive.set(bytes, cursor)
    cursor += bytes.length
  }
  return archive
}
