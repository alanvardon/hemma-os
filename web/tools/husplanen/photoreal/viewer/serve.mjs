// node viewer/serve.mjs <private-dir>   Local only: serves the prototype with private renders.
import { createReadStream, existsSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const dir = process.argv[2]
const files = { '/attic.json': 'build/attic.json', '/points.json': 'renders/panorama/points.json' }
const server = await createServer({
  root: fileURLToPath(new URL('.', import.meta.url)), configFile: false,
  server: { host: '127.0.0.1', port: 5198, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../../../', import.meta.url))] } },
  plugins: [{
    name: 'private-renders',
    configureServer: (s) => { s.middlewares.use('/private', (req, res, next) => {
      const url = normalize(decodeURIComponent((req.url ?? '').split('?')[0]))
      const f = files[url] ?? (/^\/[\w-]+\.(png|jpg)$/.test(url) ? join('renders/panorama', url) : '')
      if (!f || !existsSync(join(dir, f))) return next()
      createReadStream(join(dir, f)).pipe(res)
    }) },
  }],
})
await server.listen()
server.printUrls()
