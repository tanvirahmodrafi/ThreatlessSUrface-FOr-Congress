import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { mockApi } from './mock/plugin.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // `pnpm dev` proxies API calls to a local `tango serve`, so the browser sees
  // one origin and no CORS setup is needed. Override with TANGO_SERVER.
  const tangoServer = env.TANGO_SERVER || 'http://localhost:8002'
  // `pnpm dev:mock`: the dev server answers the API itself with dummy data.
  // `pnpm dev:login` is the same with the sign-in page switched on.
  const withLogin = mode === 'mock-login'
  const mock = mode === 'mock' || withLogin
  if (mock) Object.assign(process.env, { VITE_DISABLE_LOGIN: String(!withLogin), VITE_API_URL: '' })
  const proxy = { target: tangoServer, changeOrigin: true }

  return {
    plugins: [react(), tailwindcss(), mock && mockApi(withLogin)],
    // Both can run at once, so they do not share a cache.
    cacheDir: withLogin ? 'node_modules/.vite-login' : undefined,
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, './src') },
    },
    build: {
      // `tango serve` embeds this build from public/ui/. The default "assets"
      // directory would shadow the /assets/* client routes there.
      assetsDir: 'static',
    },
    server: mock
      ? { port: withLogin ? 3001 : 3000, strictPort: true }
      : {
          proxy: {
            '/tango': proxy,
            '/server-info': proxy,
            '/health': proxy,
          },
        },
  }
})
