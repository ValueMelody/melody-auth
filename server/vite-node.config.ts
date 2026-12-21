import devServer from '@hono/vite-dev-server'
import { defineConfig } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import build from '@hono/vite-build/node'
import { nodeAdapter } from '@hono/vite-dev-server/node'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(async () => {
  return {
    server: {
      host: 'localhost',
      allowedHosts: [],
      fs: {
        strict: true,
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key,p8}',
          '**/.git/**',
          '.dev.vars',
          '.dev.vars.*',
          'node_session_secret',
          '**/.wrangler/**',
        ],
      },
    },
    plugins: [
      tsconfigPaths({ root: './' }),
      tailwindcss(),
      build({ entry: 'src/index.tsx' }),
      devServer({
        adapter: nodeAdapter,
        entry: 'src/node.tsx',
      }),
    ],
  }
})
