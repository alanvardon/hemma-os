// node viewer/serve.mjs <private-dir>   Local only: the realistic room with private bakes.
import { createReadStream } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { roomFiles } from './files.mjs'

const dir = process.argv[2]
const server = await createServer({
  root: fileURLToPath(new URL('.', import.meta.url)), configFile: false,
  server: { host: '127.0.0.1', port: 5198, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../../../', import.meta.url))] } },
  plugins: [{
    name: 'private-bakes',
    configureServer: (s) => { s.middlewares.use('/private', (req, res, next) => {
      const files = roomFiles(dir), name = decodeURIComponent((req.url ?? '').split('?')[0]).slice(1)
      res.setHeader('Cache-Control', 'no-store')
      if (name === 'names.json') return res.end(JSON.stringify(Object.keys(files)))
      if (!Object.hasOwn(files, name)) return next()
      createReadStream(files[name]).pipe(res)
    }) },
  }],
})
await server.listen()
server.printUrls()
