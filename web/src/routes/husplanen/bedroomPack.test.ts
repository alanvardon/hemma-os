import { expect, it, vi } from 'vitest'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { isBedroomPack } from './bedroomPack'
import { decodeBedroom } from './scene/bedroom'

it('rejects unapproved binary models before parsing or resolving any URLs', async () => {
  const parse = vi.spyOn(GLTFLoader.prototype, 'parseAsync')
  vi.stubGlobal('createImageBitmap', vi.fn())
  try {
    const data = new TextEncoder().encode('glTF{"buffers":[{"uri":"https://example.invalid/a.bin"}]}').buffer
    expect(await isBedroomPack(data)).toBe(false)
    expect(await isBedroomPack(new ArrayBuffer(0))).toBe(false)
    await expect(decodeBedroom(data, 4)).rejects.toThrow('Unsupported bedroom pack')
    expect(parse).not.toHaveBeenCalled()
  } finally {
    parse.mockRestore()
    vi.unstubAllGlobals()
  }
})
