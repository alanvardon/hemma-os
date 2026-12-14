// Only the reviewed, self-contained export may reach GLTFLoader. Arbitrary
// glTF files can reference remote buffers and images, even in binary form.
// Keep the actual models out of the site, synced plan and public repository.
const BEDROOM_SHA256 = 'f9f5c8d4d96c3327af4f8a2eeac3870ed2239b09cccf81cf125d4f67421b9841'

export async function isBedroomPack(bytes: ArrayBuffer): Promise<boolean> {
  if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength > 32 * 1024 * 1024) return false
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') === BEDROOM_SHA256
}
