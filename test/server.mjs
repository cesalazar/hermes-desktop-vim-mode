// Serves the test page: Hermes's real composer, from its source, with this plugin loaded.
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { app, root } from './hermes.mjs'

const { createServer, loadConfigFromFile } = await import(
  pathToFileURL(path.join(app, 'node_modules/vite/dist/node/index.js')).href
)

export async function serve() {
  const env = { command: 'serve', mode: 'development' }
  const { config } = await loadConfigFromFile(
    env,
    path.join(app, 'vite.config.ts'),
    undefined,
    'silent',
    undefined,
    'runner'
  )
  const appPlugins = (await Promise.all(config.plugins)).flat(9)
  const libraries = /^(react|react-dom|react-router|@assistant-ui\/react)(\/.*)?$/

  const server = await createServer({
    ...config,
    configFile: false,
    logLevel: 'error',
    root: path.join(root, 'test/harness'),
    // Must be inside a node_modules folder, or Hermes's plugins process every bundled library.
    cacheDir: path.join(root, 'node_modules/.vite'),
    publicDir: false,
    plugins: [
      {
        name: 'libraries-from-hermes',
        enforce: 'pre',
        resolveId(id, importer) {
          if (importer?.startsWith(root) && libraries.test(id)) {
            return this.resolve(id, path.join(app, 'src/main.tsx'), { skipSelf: true })
          }
        }
      },
      {
        name: 'hermes-styles',
        enforce: 'pre',
        resolveId: id => (id === 'virtual:hermes.css' ? path.join(root, 'test/harness/hermes.css') : undefined),
        load: id =>
          id === path.join(root, 'test/harness/hermes.css')
            ? `@import "${app}/src/styles.css";\n@source "${app}/src/app/chat/composer";`
            : undefined
      },
      // The React compiler only affects speed, and is slow to run.
      ...appPlugins.filter(plugin => plugin && !/babel|compiler/i.test(plugin.name))
    ],
    server: { host: '127.0.0.1', port: 0, fs: { strict: false }, hmr: false, watch: null }
  })

  await server.listen()

  return { url: `http://127.0.0.1:${server.httpServer.address().port}/`, close: () => server.close() }
}
